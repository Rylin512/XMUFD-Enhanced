// XMU Downloader Background Service Worker
console.log('[XMU Downloader Inline Background] Service worker started');

//监听来自 content script的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('[XMU Downloader Inline Background] Message received:', request.type);

  if (request.type === 'DOWNLOAD_FILE') {
    console.log('[XMU Downloader Inline Background] Download request:', request.fileName);
    downloadFile(request)
    .then(result => {
      console.log('[XMU Downloader Inline Background] Download initiated:', result);
      sendResponse({ success: true, ...result });
    })
    .catch(error => {
      console.error('[XMU Downloader Inline Background] Download error:', error);
      sendResponse({ success: false, error: error.message });
    });
    return true; //保持消息通道开启，以发送异步响应
  }
});

//下载文件：通用原件接口优先，只有文档类附件在原件的技术回退场景才允许尝试 PDF预览。
async function downloadFile(request) {
  const { uploadId, fileName, uploadType } = request;
  const referenceId = request.referenceId || request.fileId;

  console.log('[XMU Downloader Inline Background] Starting download:', fileName,
  'uploadId:', uploadId, 'referenceId:', referenceId, 'type:', uploadType);

  //平台已明确不允许下载时，不再尝试其他下载接口。
  if (request.allowDownload === false) {
    throw new Error('平台未授权下载该文件');
  }

  // /blob是通用的上传文件原件接口，会重定向到 /download/file/...。
  //它并不只适用于 PPT；Word、Excel、PDF、PPTX等都走同一条链路。
  if (uploadId != null) {
    const originalUrl = `https://lnt.xmu.edu.cn/api/uploads/${encodeURIComponent(uploadId)}/blob`;
    let canDownloadOriginal = false;

    try {
      //只探测是否有原件重定向，不在这里读取整个文件。
      const probe = await fetch(originalUrl, {
        credentials: 'include',
        redirect: 'manual'
      });
      const isRedirect = probe.type === 'opaqueredirect' || (probe.status >=300 && probe.status <400);

      if (probe.body) {
        try {
          await probe.body.cancel();
        } catch (error) {
          console.debug('[XMU Downloader Inline Background] Could not cancel probe body:', error);
        }
      }

      canDownloadOriginal = probe.status ===200 || isRedirect;
      if (!canDownloadOriginal) {
        console.warn('[XMU Downloader Inline Background] Original file unavailable, HTTP', probe.status);
      }
    } catch (error) {
      //探测失败时，文档类附件仍可尝试兼容用的 PDF预览链路。
      console.warn('[XMU Downloader Inline Background] Original file request failed:', error);
    }

    //下载 API自身的错误不能当成“原件不支持”，直接返回给页面显示。
    if (canDownloadOriginal) {
      const downloadId = await chrome.downloads.download({
        url: originalUrl,
        filename: fileName,
        saveAs: true
      });
      console.log('[XMU Downloader Inline Background] Original file download initiated:', downloadId);
      return { downloadId, source: 'original' };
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
    credentials: 'include'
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
 const downloadId = await chrome.downloads.download({
 url: data.url,
 filename: previewName,
 saveAs: true
 });
  console.log('[XMU Downloader Inline Background] Preview file download initiated:', downloadId);
  return { downloadId, source: 'preview' };
}

console.log('[XMU Downloader Inline Background] Ready to handle download requests');
