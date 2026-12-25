// XMU Downloader Background Service Worker
console.log('[XMU Downloader Inline Background] Service worker started');

const DOWNLOAD_RECORDS_KEY = 'xmuDownloadRecords';
let recordMutation = Promise.resolve();

//监听来自 content script的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('[XMU Downloader Inline Background] Message received:', request.type);

  if (request.type === 'DOWNLOAD_FILE') {
    console.log('[XMU Downloader Inline Background] Download request:', request.fileName);
    downloadFile(request)
      .then((result) => {
        console.log('[XMU Downloader Inline Background] Download initiated:', result);
        sendResponse({ success: true, ...result });
      })
      .catch((error) => {
        console.error('[XMU Downloader Inline Background] Download error:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true; //保持消息通道开启，以发送异步响应
  }

  if (request.type === 'GET_DOWNLOAD_STATUS') {
    const files = Array.isArray(request.files) ? request.files : [];
    getDownloadStatuses(files)
      .then((statuses) => sendResponse({ success: true, statuses }))
      .catch((error) => {
        console.error('[XMU Downloader Inline Background] Could not read download status:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }
});

//下载文件：无论 allow_download标记是什么，都先尝试通用原件接口。
//只有文档类附件在原件的技术回退场景才允许尝试 PDF预览；平台若在服务端拒绝，同样由请求结果决定。
async function downloadFile(request) {
  const { uploadId, fileName, uploadType } = request;
  const referenceId = request.referenceId || request.fileId;

  console.log(
    '[XMU Downloader Inline Background] Starting download:',
    fileName,
    'uploadId:',
    uploadId,
    'referenceId:',
    referenceId,
    'type:',
    uploadType,
  );

  // /blob是通用的上传文件原件接口，会重定向到 /download/file/...。
  //它并不只适用于 PPT；Word、Excel、PDF、PPTX等都走同一条链路。
  if (uploadId != null) {
    const originalUrl = `https://lnt.xmu.edu.cn/api/uploads/${encodeURIComponent(uploadId)}/blob`;
    let canDownloadOriginal = false;

    try {
      //只探测是否有原件重定向，不在这里读取整个文件。
      const probe = await fetch(originalUrl, {
        credentials: 'include',
        redirect: 'manual',
      });
      const isRedirect =
        probe.type === 'opaqueredirect' || (probe.status >= 300 && probe.status < 400);

      if (probe.body) {
        try {
          await probe.body.cancel();
        } catch (error) {
          console.debug('[XMU Downloader Inline Background] Could not cancel probe body:', error);
        }
      }

      canDownloadOriginal = probe.status === 200 || isRedirect;
      if (!canDownloadOriginal) {
        console.warn(
          '[XMU Downloader Inline Background] Original file unavailable, HTTP',
          probe.status,
        );
      }
    } catch (error) {
      //探测失败时，文档类附件仍可尝试兼容用的 PDF预览链路。
      console.warn('[XMU Downloader Inline Background] Original file request failed:', error);
    }

    //下载 API自身的错误不能当成“原件不支持”，直接返回给页面显示。
    if (canDownloadOriginal) {
      return startTrackedDownload(
        {
          url: originalUrl,
          filename: fileName,
          saveAs: true,
        },
        request,
        'original',
      );
    }
  }

  //预览转换接口只返回文档的 PDF，不能用于图片、音视频等非文档上传。
  //uploadType缺省时兼容升级前已打开页面的旧版内容脚本。
  if (uploadType != null && uploadType !== 'document') {
    throw new Error('未能取得该文件的原件');
  }

  return downloadPreview(request);
}

//仅作为文档类附件的兼容回退：获取平台生成的 PDF预览文件。
async function downloadPreview(request) {
  const referenceId = request.referenceId || request.fileId;
  if (referenceId == null) {
    throw new Error('缺少文件标识');
  }

  const apiUrl = `https://lnt.xmu.edu.cn/api/uploads/reference/document/${encodeURIComponent(referenceId)}/url?preview=true`;
  console.log('[XMU Downloader Inline Background] Fetching preview download URL from:', apiUrl);

  const response = await fetch(apiUrl, {
    credentials: 'include',
  });
  if (!response.ok) {
    throw new Error(`获取预览文件地址失败 (HTTP ${response.status})`);
  }

  const data = await response.json();
  if (data.status !== 'ready' || !data.url) {
    throw new Error('无法获取下载链接');
  }

  console.log('[XMU Downloader Inline Background] Got preview download URL:', data.url);
  //这个接口返回的是 PDF转换件，不要把 PDF内容保存成 .docx/.pptx等原扩展名。
  const previewName = (request.fileName || '预览文件').replace(/\.[^.\\/]+$/, '') + '.pdf';
  return startTrackedDownload(
    {
      url: data.url,
      filename: previewName,
      saveAs: true,
    },
    request,
    'preview',
  );
}

//让每个文件有稳定的记录键。引用 ID与上传 ID不是同一个值。
function downloadRecordKey(file) {
  if (file.uploadId != null) {
    return `upload:${file.uploadId}`;
  }
  const referenceId = file.referenceId ?? file.fileId ?? file.id;
  if (referenceId != null) {
    return `ref:${referenceId}`;
  }
  return `name:${file.fileName ?? file.name ?? ''}`;
}

//串行化 storage.local的读改写，避免多个 onChanged事件同时覆盖记录。
function queueRecordMutation(mutator) {
  const operation = recordMutation
    .catch(() => {})
    .then(async () => {
      const stored = await chrome.storage.local.get(DOWNLOAD_RECORDS_KEY);
      const records = stored[DOWNLOAD_RECORDS_KEY] || {};
      const result = await mutator(records);
      await chrome.storage.local.set({ [DOWNLOAD_RECORDS_KEY]: records });
      return result;
    });
  recordMutation = operation.catch(() => {});
  return operation;
}

async function startTrackedDownload(options, request, source) {
  const downloadId = await chrome.downloads.download(options);
  if (downloadId == null) {
    throw new Error('下载未开始，可能取消了保存对话框');
  }
  try {
    await rememberDownloadStart(request, downloadId, source);
  } catch (error) {
    //记录失败不应撤销已经开始的浏览器下载；仍可按旧下载记录或再次尝试识别。
    console.warn('[XMU Downloader Inline Background] Could not remember download start:', error);
  }
  return { downloadId, source };
}

async function rememberDownloadStart(request, downloadId, source) {
  const key = downloadRecordKey(request);
  await queueRecordMutation((records) => {
    const existing = records[key] || {};
    const completed = Array.isArray(existing.completed) ? existing.completed : [];
    records[key] = {
      uploadId: request.uploadId != null ? request.uploadId : null,
      referenceId: request.referenceId ?? request.fileId ?? null,
      uploadKey: request.uploadKey || existing.uploadKey || null,
      fileName: request.fileName || existing.fileName || '',
      completed,
      last: {
        id: downloadId,
        source,
        state: 'in_progress',
        startedAt: new Date().toISOString(),
      },
    };
  });
}

async function updateTrackedDownload(downloadId, state, error) {
  if (!['in_progress', 'complete', 'interrupted'].includes(state)) {
    return;
  }
  await queueRecordMutation((records) => {
    for (const record of Object.values(records)) {
      const last = record.last;
      if (!last || last.id !== downloadId) {
        continue;
      }
      last.state = state;
      if (state === 'interrupted') {
        last.error = error || '下载未完成';
      } else {
        delete last.error;
      }
      if (state === 'complete') {
        if (!Array.isArray(record.completed)) {
          record.completed = [];
        }
        if (!record.completed.some((entry) => entry.id === downloadId)) {
          record.completed.push({
            id: downloadId,
            source: last.source,
            completedAt: new Date().toISOString(),
          });
        }
        record.completed = record.completed.slice(-20);
      }
    }
  });
}

chrome.downloads.onChanged.addListener((change) => {
  if (!change || !change.state) {
    return;
  }
  updateTrackedDownload(
    change.id,
    change.state.current,
    change.error && change.error.current,
  ).catch((error) => {
    console.warn('[XMU Downloader Inline Background] Could not update download status:', error);
  });
});

//service worker休眠期间若有完成事件没处理，用 downloads.search的当前状态补齐。
async function reconcileTrackedDownloads(itemsById) {
  return queueRecordMutation((records) => {
    for (const record of Object.values(records)) {
      const last = record.last;
      if (!last || last.state !== 'in_progress') {
        continue;
      }
      const item = itemsById.get(last.id);
      if (!item) {
        //下载历史已被清除：不让旧记录一直停在“下载中”。
        last.state = 'interrupted';
        last.error = '下载记录已不存在';
        continue;
      }
      if (item.state === 'in_progress') {
        continue;
      }
      last.state = item.state;
      if (item.state === 'complete') {
        delete last.error;
        if (!Array.isArray(record.completed)) {
          record.completed = [];
        }
        if (!record.completed.some((entry) => entry.id === last.id)) {
          record.completed.push({
            id: last.id,
            source: last.source,
            completedAt: new Date().toISOString(),
          });
        }
      } else if (item.state === 'interrupted') {
        last.error = item.error || '下载未完成';
      }
    }
    return records;
  });
}

function getCompletedDownloadFromHistory(file, downloads) {
  const uploadId = file.uploadId != null ? String(file.uploadId) : null;
  const uploadKey = file.uploadKey ? String(file.uploadKey) : null;

  for (const item of downloads) {
    if (!item || item.state !== 'complete') {
      continue;
    }
    for (const rawUrl of [item.finalUrl, item.url]) {
      if (!rawUrl) {
        continue;
      }
      let url;
      try {
        url = new URL(rawUrl);
      } catch (error) {
        continue;
      }

      //旧版/当前扩展请求过的原件入口。
      if (
        uploadId &&
        url.hostname === 'lnt.xmu.edu.cn' &&
        url.pathname === `/api/uploads/${uploadId}/blob`
      ) {
        return { source: 'original', downloadId: item.id };
      }

      //c-media上的签名地址：/download/file/{key}是原件，/processed/{key}.pdf是旧预览。
      if (uploadKey && url.hostname === 'c-media.xmu.edu.cn') {
        if (url.pathname === `/download/file/${uploadKey}`) {
          return { source: 'original', downloadId: item.id };
        }
        if (url.pathname === `/download/processed/${uploadKey}.pdf`) {
          return { source: 'preview', downloadId: item.id };
        }
      }
    }
  }
  return null;
}

async function getDownloadStatuses(files) {
  const statuses = {};
  await recordMutation.catch(() => {});
let stored = await chrome.storage.local.get(DOWNLOAD_RECORDS_KEY);
let records = stored[DOWNLOAD_RECORDS_KEY] || {};
let downloads = [];
 let canSearchDownloads = false;

try {
downloads = await chrome.downloads.search({});
 canSearchDownloads = true;
} catch (error) {
console.warn('[XMU Downloader Inline Background] Could not search browser downloads:', error);
}

const itemsById = new Map(downloads.map((item) => [item.id, item]));
 if (
 canSearchDownloads &&
 Object.values(records).some((record) => record.last && record.last.state === 'in_progress')
 ) {
records = await reconcileTrackedDownloads(itemsById);
}

  for (const file of files) {
    if (!file || typeof file !== 'object') {
      continue;
    }
    const key = downloadRecordKey(file);
    const record = records[key];
    const status = {
      downloaded: false,
      inProgress: false,
      source: null,
      downloadId: null,
      lastError: null,
    };

if (record) {
      const completed = Array.isArray(record.completed) ? record.completed : [];
      if (completed.length > 0) {
        const latestCompleted = completed[completed.length - 1];
        status.downloaded = true;
        status.source = latestCompleted.source || null;
        status.downloadId = latestCompleted.id;
      }

      const last = record.last;
if (last) {
const item = itemsById.get(last.id);
 const state = item
 ? item.state
 : last.state === 'interrupted'
 ? 'interrupted'
 : canSearchDownloads
 ? 'interrupted'
 : last.state;
 if (state === 'in_progress') {
status.inProgress = true;
}
        if (state === 'complete' || last.state === 'complete') {
          status.downloaded = true;
          status.source = last.source || status.source;
          if (status.downloadId == null) {
            status.downloadId = last.id;
          }
        }
        if (state === 'interrupted') {
          status.lastError = last.error || (item && item.error) || '下载未完成';
        }
      }
    }

    //识别2.3之前已经下载的课件的浏览器记录，不要求当时已经有 storage记录。
    if (!status.downloaded && !status.inProgress && downloads.length > 0) {
      const previous = getCompletedDownloadFromHistory(file, downloads);
      if (previous) {
        status.downloaded = true;
        status.source = previous.source;
        status.downloadId = previous.downloadId;
      }
    }

    statuses[key] = status;
  }

  return statuses;
}

console.log('[XMU Downloader Inline Background] Ready to handle download requests');
