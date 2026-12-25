(function () {
  'use strict';

  console.log('[XMU Downloader Inline] Content script loaded!');
  console.log('[XMU Downloader Inline] Current URL:', window.location.href);

  let filesData = [];
  let panel = null;
  let downloadStatusTimer = null;
  let downloadStatusRequestId = 0;

  // 创建下载面板UI
  function createDownloadPanel() {
    if (panel) {
      return panel;
    }

    const panelHTML = `
      <div id="xmu-downloader-panel">
        <div id="xmu-downloader-header">
          <div id="xmu-downloader-title">
            <span>XMUFD</span>
          </div>
          <div id="xmu-downloader-controls">
            <button id="xmu-minimize-btn" title="最小化">−</button>
            <button id="xmu-close-btn" title="关闭">×</button>
          </div>
        </div>
        <div id="xmu-downloader-content">
          <div id="xmu-downloader-status">正在检测文件...</div>
          <div id="xmu-files-container"></div>
        </div>
      </div>
    `;

    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = panelHTML;
    panel = tempDiv.firstElementChild;

    document.body.appendChild(panel);

    // 添加拖拽功能
    makeDraggable(panel);

    // 添加控制按钮事件
    const minimizeBtn = panel.querySelector('#xmu-minimize-btn');
    const closeBtn = panel.querySelector('#xmu-close-btn');

    minimizeBtn.addEventListener('click', () => {
      panel.classList.toggle('minimized');
      minimizeBtn.textContent = panel.classList.contains('minimized') ? '+' : '−';
    });

    closeBtn.addEventListener('click', () => {
      panel.style.display = 'none';
    });

    console.log('[XMU Downloader Inline] Panel created');
    return panel;
  }

  // 使面板可拖拽
  function makeDraggable(element) {
    const header = element.querySelector('#xmu-downloader-header');
    let pos1 = 0,
      pos2 = 0,
      pos3 = 0,
      pos4 = 0;

    header.onmousedown = dragMouseDown;

    function dragMouseDown(e) {
      e.preventDefault();
      pos3 = e.clientX;
      pos4 = e.clientY;
      document.onmouseup = closeDragElement;
      document.onmousemove = elementDrag;
    }

    function elementDrag(e) {
      e.preventDefault();
      pos1 = pos3 - e.clientX;
      pos2 = pos4 - e.clientY;
      pos3 = e.clientX;
      pos4 = e.clientY;
      element.style.top = element.offsetTop - pos2 + 'px';
      element.style.left = element.offsetLeft - pos1 + 'px';
      element.style.right = 'auto';
    }

    function closeDragElement() {
      document.onmouseup = null;
      document.onmousemove = null;
    }
  }

  //更新文件列表显示
  function updateFilesList(files) {
    filesData = files;

    if (!panel) {
      createDownloadPanel();
    }

    panel.style.display = 'block';
    const statusDiv = panel.querySelector('#xmu-downloader-status');
    const container = panel.querySelector('#xmu-files-container');

    if (!files || files.length === 0) {
      statusDiv.textContent = '当前页面没有检测到文件';
      statusDiv.className = '';
      container.innerHTML = `
 <div class="xmu-empty-state">
 <div class="xmu-empty-icon">📭</div>
 <div class="xmu-empty-text">
请导航到包含文件的活动页面<br>
文件检测到后会自动显示
 </div>
 </div>
 `;
      return;
    }

    statusDiv.textContent = `检测到 ${files.length}个文件`;
    statusDiv.className = 'success';

    let html = '';
    files.forEach((file, index) => {
      html += `
 <div class="xmu-file-item" data-index="${index}">
 <div class="xmu-file-info">
 <div class="xmu-file-name" title="${escapeHtml(file.name)}">
 ${escapeHtml(file.name)}
 </div>
 <div class="xmu-file-id">ID: ${escapeHtml(file.id)}<span class="xmu-downloaded-badge" hidden>已下载</span></div>
 </div>
 <button class="xmu-download-btn">
下载
 </button>
 </div>
 `;
    });

    if (files.length > 1) {
      html += `
 <button class="xmu-download-all-btn" id="xmu-download-all">
下载全部 (${files.length}个文件)
 </button>
 `;
    }

    container.innerHTML = html;

    //添加下载按钮事件
    container.querySelectorAll('.xmu-download-btn').forEach((btn, index) => {
      btn.addEventListener('click', function () {
        downloadFile(files[index], this);
      });
    });

    //添加下载全部按钮事件
    const downloadAllBtn = container.querySelector('#xmu-download-all');
    if (downloadAllBtn) {
      downloadAllBtn.addEventListener('click', function () {
        downloadAllFiles(this);
      });
    }

    console.log('[XMU Downloader Inline] Files list updated:', files.length);
    refreshDownloadStatuses();
  }

  //和后台 storage记录共用同一套文件键。
  function downloadStatusKey(file) {
    if (file.uploadId != null) {
      return `upload:${file.uploadId}`;
    }
    if (file.id != null) {
      return `ref:${file.id}`;
    }
    return `name:${file.name || ''}`;
  }

  function scheduleStatusRefresh(delay) {
    if (downloadStatusTimer) {
      clearTimeout(downloadStatusTimer);
    }
    downloadStatusTimer = setTimeout(() => {
      downloadStatusTimer = null;
      refreshDownloadStatuses();
    }, delay);
  }

  function updateDownloadSummary() {
    if (!panel || filesData.length === 0) {
      return;
    }
    const statusDiv = panel.querySelector('#xmu-downloader-status');
    const downloadedCount = filesData.filter((file) => file.downloaded).length;
    const browserInitiatedCount = filesData.filter(
      (file) => file.browserInitiated && !file.downloaded,
    ).length;
    let summary = `检测到 ${filesData.length}个文件`;
    if (downloadedCount > 0) {
      summary += ` ·已下载 ${downloadedCount}个`;
    }
    if (browserInitiatedCount > 0) {
      summary += ` ·已发起 ${browserInitiatedCount}个（完成状态见浏览器下载列表）`;
    }
    statusDiv.textContent = summary;
    statusDiv.className = 'success';
  }

  function updateBatchButtonLabel() {
    if (!panel) {
      return;
    }
    const button = panel.querySelector('#xmu-download-all');
    if (!button || button.disabled) {
      return;
    }
    const total = filesData.length;
    const downloadedCount = filesData.filter((file) => file.downloaded).length;
    const browserInitiatedCount = filesData.filter(
      (file) => file.browserInitiated && !file.downloaded,
    ).length;
    if (downloadedCount === total) {
      button.textContent = `重新下载全部 (${total}个文件)`;
    } else if (downloadedCount > 0) {
      button.textContent = `下载全部 (${total}个文件，已下载 ${downloadedCount}个)`;
    } else if (browserInitiatedCount > 0) {
      button.textContent = `下载全部 (${total}个文件，已发起 ${browserInitiatedCount}个)`;
    } else {
      button.textContent = `下载全部 (${total}个文件)`;
    }
  }

  //按下载记录更新每个文件的按钮、徽标及总计数。
  function renderFileButton(file, button) {
    if (!button) {
      return;
    }
    const badge = button.closest('.xmu-file-item').querySelector('.xmu-downloaded-badge');
    if (badge) {
      badge.hidden = !(file.downloaded || file.browserInitiated);
      badge.textContent = file.downloaded ? '已下载' : '已发起';
      badge.classList.toggle('initiated', Boolean(file.browserInitiated && !file.downloaded));
    }
    if (file.actionPending || Date.now() < (file.feedbackUntil || 0)) {
      return;
    }

    button.classList.toggle('downloaded', Boolean(file.downloaded && !file.downloadInProgress));
    button.classList.toggle(
      'initiated',
      Boolean(file.browserInitiated && !file.downloaded && !file.downloadInProgress),
    );
    if (file.downloadInProgress) {
      button.textContent = '下载中...';
      button.disabled = true;
      button.title = '浏览器正在下载此文件';
    } else if (file.downloaded) {
      button.textContent = '重新下载';
      button.disabled = false;
      button.title = '此文件已有成功下载记录，点击可重新下载';
    } else if (file.browserInitiated) {
      button.textContent = '再次下载';
      button.disabled = false;
      button.title = '已交给浏览器下载；完成状态请在浏览器下载列表中确认，点击可再次发起';
    } else {
      button.textContent = '下载';
      button.disabled = false;
      button.title = file.lastError ? `上次下载未完成：${file.lastError}` : '';
    }
  }

  function refreshDownloadStatuses() {
    if (!panel || filesData.length === 0) {
      return;
    }
    if (downloadStatusTimer) {
      clearTimeout(downloadStatusTimer);
      downloadStatusTimer = null;
    }
    const requestId = ++downloadStatusRequestId;
    const files = filesData.map((file) => ({
      uploadId: file.uploadId,
      referenceId: file.id,
      fileName: file.name,
      uploadKey: file.uploadKey || null,
    }));
    chrome.runtime.sendMessage({ type: 'GET_DOWNLOAD_STATUS', files }, (response) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        console.debug('[XMU Downloader Inline] Download status unavailable:', runtimeError.message);
        return;
      }
      if (requestId !== downloadStatusRequestId || !response || !response.success) {
        return;
      }

      const statuses = response.statuses || {};
      const buttons = panel.querySelectorAll('.xmu-download-btn');
      filesData.forEach((file, index) => {
        const status = statuses[downloadStatusKey(file)] || {};
        file.downloaded = status.downloaded === true;
        file.downloadInProgress = status.inProgress === true;
        file.browserInitiated = status.browserInitiated === true;
        file.lastError = status.lastError || null;
        file.lastSource = status.source || file.lastSource || null;
        renderFileButton(file, buttons[index]);
      });
      updateDownloadSummary();
      updateBatchButtonLabel();
      const now = Date.now();
      const hasPending = filesData.some(
        (file) => file.actionPending || file.downloadInProgress || now < (file.feedbackUntil || 0),
      );
      if (hasPending) {
        scheduleStatusRefresh(800);
      }
    });
  }

  //把文件条目转换为发给后台的下载请求。
  function sendDownload(file, callback) {
    chrome.runtime.sendMessage(
      {
        type: 'DOWNLOAD_FILE',
        fileId: file.id,
        referenceId: file.id,
        uploadId: file.uploadId,
        uploadType: file.uploadType,
        uploadKey: file.uploadKey || null,
        fileName: file.name,
      },
      callback,
    );
  }

  function showTemporaryButtonState(file, button, text, title, duration) {
    file.feedbackUntil = Date.now() + duration;
    button.disabled = true;
    button.textContent = text;
    button.title = title || '';
    button.classList.remove('downloaded');
    button.classList.remove('initiated');
  }

  //下载单个文件
  function downloadFile(file, button) {
    console.log('[XMU Downloader Inline] Downloading:', file.name);
    file.actionPending = true;
    file.feedbackUntil = 0;
    button.disabled = true;
    button.textContent = '准备中...';
    button.title = '';
    button.classList.remove('downloaded');
    button.classList.remove('initiated');

    sendDownload(file, (response) => {
      const runtimeError = chrome.runtime.lastError;
      file.actionPending = false;
      if (runtimeError) {
        console.error('[XMU Downloader Inline] Download error:', runtimeError.message);
        showTemporaryButtonState(file, button, '失败', runtimeError.message, 2200);
        scheduleStatusRefresh(2300);
      } else if (response && response.success) {
        console.log(
          '[XMU Downloader Inline] Download initiated:',
          response.source,
          response.delivery || 'downloads-api',
        );
        const isOriginal = response.source === 'original';
        file.lastSource = response.source;
        if (response.delivery === 'browser-tab') {
          //Safari：已把下载入口交给浏览器，但不能从扩展里确认最终完成。
          file.downloadInProgress = false;
          file.browserInitiated = true;
          showTemporaryButtonState(
            file,
            button,
            isOriginal ? '已交给浏览器（原文件）' : '已交给浏览器（PDF预览）',
            '已在后台标签页发起浏览器下载；完成状态请在 Safari的下载列表中确认',
            3000,
          );
        } else {
          file.downloadInProgress = true;
          showTemporaryButtonState(
            file,
            button,
            isOriginal ? '已开始（原文件）' : '已开始（PDF预览）',
            isOriginal
              ? '正在下载平台提供的原始文件'
              : '原件未能取得，已回退为平台生成的 PDF预览文件',
            2500,
          );
        }
        scheduleStatusRefresh(700);
      } else {
        const message = (response && response.error) || '下载失败';
        console.error('[XMU Downloader Inline] Download failed:', message);
        file.lastError = message;
        showTemporaryButtonState(file, button, '失败', message, 2200);
        scheduleStatusRefresh(2300);
      }
    });
  }

  //下载全部文件
  function downloadAllFiles(button) {
    console.log('[XMU Downloader Inline] Downloading all files:', filesData.length);
    button.disabled = true;
    const originalText = button.textContent;

    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    let previewCount = 0;
    const total = filesData.length;

    filesData.forEach((file, index) => {
      setTimeout(() => {
        sendDownload(file, (response) => {
          completed++;
          if (response && response.success) {
            succeeded++;
            file.downloadInProgress = true;
            file.lastSource = response.source;
            if (response.source === 'preview') {
              previewCount++;
            }
          } else {
            failed++;
            file.lastError = (response && response.error) || '下载失败';
          }
          button.textContent = `处理中... (${completed}/${total})`;

          if (completed === total) {
            let summary = `已发起 ${succeeded}/${total}`;
            if (previewCount > 0) {
              summary += `（${previewCount}个为 PDF预览）`;
            }
            if (failed > 0) {
              summary += `，失败 ${failed}`;
            }
            button.textContent = summary;
            scheduleStatusRefresh(700);
            setTimeout(() => {
              button.textContent = originalText;
              button.disabled = false;
              refreshDownloadStatuses();
            }, 3000);
          }
        });
      }, index * 500);
    });
  }
  // HTML转义
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 拦截 fetch 请求
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = args[0];

    if (typeof url === 'string' && url.includes('/api/')) {
      console.log('[XMU Downloader Inline] Fetch API request:', url);
    }

    const response = await originalFetch.apply(this, args);

    if (typeof url === 'string') {
      const isUploadRef = url.includes('upload_reference') || url.includes('upload-reference');
      const isActivities = url.includes('/api/activities/');
      const hasReference = url.includes('reference');

      if ((isActivities && isUploadRef) || (isActivities && hasReference)) {
        console.log('[XMU Downloader Inline] ✓ MATCHED upload_references API!');
        console.log('[XMU Downloader Inline] Matched URL:', url);
        const clonedResponse = response.clone();

        clonedResponse
          .json()
          .then((data) => {
            console.log('[XMU Downloader Inline] API Response data:', data);
            processFilesData(data);
          })
          .catch((err) => {
            console.error('[XMU Downloader Inline] 解析响应失败:', err);
          });
      }
    }

    return response;
  };

  console.log('[XMU Downloader Inline] Fetch interceptor installed');

  // 拦截 XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._url = url;

    if (typeof url === 'string' && url.includes('/api/')) {
      console.log('[XMU Downloader Inline] XHR API request:', url);
    }

    return originalOpen.apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const self = this;

    this.addEventListener('load', function () {
      if (self._url && typeof self._url === 'string') {
        const isUploadRef =
          self._url.includes('upload_reference') || self._url.includes('upload-reference');
        const isActivities = self._url.includes('/api/activities/');
        const hasReference = self._url.includes('reference');

        if ((isActivities && isUploadRef) || (isActivities && hasReference)) {
          console.log('[XMU Downloader Inline] ✓ MATCHED upload_references API via XHR!');
          console.log('[XMU Downloader Inline] Matched URL:', self._url);
          try {
            const data = JSON.parse(this.responseText);
            console.log('[XMU Downloader Inline] XHR Response data:', data);
            processFilesData(data);
          } catch (err) {
            console.error('[XMU Downloader Inline] 解析响应失败:', err);
          }
        }
      }
    });

    return originalSend.apply(this, args);
  };

  console.log('[XMU Downloader Inline] XHR interceptor installed');

  // 处理文件数据
  function processFilesData(data) {
    console.log('[XMU Downloader Inline] Processing files data...');
    console.log('[XMU Downloader Inline] Data keys:', Object.keys(data));

    const references = data.referances || data.references || data.value || [];
    console.log('[XMU Downloader Inline] Found references:', references);

    if (references && references.length > 0) {
      const files = references.map((ref) => {
        console.log('[XMU Downloader Inline] Processing reference:', ref);
        const upload = ref.upload || {};
        return {
          // reference id用于旧的预览接口，upload id用于下载平台原件
          id: ref.id || ref.reference_id,
          uploadId: upload.id != null ? upload.id : ref.upload_id != null ? ref.upload_id : null,
          uploadType: upload.type || null,
          uploadKey: upload.key || null,
          name: upload.name || ref.name || ref.reference_name || ref.title || '未命名文件',
        };
      });

      console.log('[XMU Downloader Inline] Extracted files:', files);
      updateFilesList(files);
    } else {
      console.log('[XMU Downloader Inline] No files found in response');
      updateFilesList([]);
    }
  }

  // 页面加载完成后检查文件
  window.addEventListener('load', function () {
    console.log('[XMU Downloader Inline] Window load event fired');
    checkAndFetchFiles();
  });

  // hash变化时检查文件
  window.addEventListener('hashchange', function () {
    console.log('[XMU Downloader Inline] Hash changed, checking for activity ID...');
    checkAndFetchFiles();
  });

  // 检查并获取文件
  function checkAndFetchFiles() {
    const url = window.location.href;
    console.log('[XMU Downloader Inline] Analyzing URL:', url);

    let activityId = null;

    // 尝试从hash中提取activity ID
    const hashMatch = window.location.hash.match(/#\/(\d+)/);
    if (hashMatch) {
      activityId = hashMatch[1];
      console.log('[XMU Downloader Inline] ✓ Found activity ID in hash:', activityId);
    }

    // 尝试从路径中提取activity ID
    if (!activityId) {
      const pathMatch = url.match(/\/activities\/(\d+)/);
      if (pathMatch) {
        activityId = pathMatch[1];
        console.log('[XMU Downloader Inline] ✓ Found activity ID in path:', activityId);
      }
    }

    // 尝试从learning-activity中提取
    if (!activityId) {
      const learningMatch = url.match(/learning-activity\/[^#]*#\/(\d+)/);
      if (learningMatch) {
        activityId = learningMatch[1];
        console.log(
          '[XMU Downloader Inline] ✓ Found activity ID in learning-activity:',
          activityId,
        );
      }
    }

    if (activityId) {
      console.log('[XMU Downloader Inline] Activity ID confirmed:', activityId);
      fetchFilesForActivity(activityId);
    } else {
      console.log('[XMU Downloader Inline] ❌ No activity ID found in URL');
    }
  }

  // 获取活动的文件
  function fetchFilesForActivity(activityId) {
    const apiUrl = `https://lnt.xmu.edu.cn/api/activities/${activityId}/upload_references`;
    console.log('[XMU Downloader Inline] Attempting to fetch:', apiUrl);

    fetch(apiUrl, {
      credentials: 'include',
    })
      .then((response) => {
        console.log('[XMU Downloader Inline] Fetch response status:', response.status);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      })
      .then((data) => {
        console.log('[XMU Downloader Inline] ✓ Successfully fetched data:', data);
        processFilesData(data);
      })
      .catch((error) => {
        console.error('[XMU Downloader Inline] Fetch error:', error);
      });
  }

  console.log('[XMU Downloader Inline] All interceptors ready!');
  console.log('[XMU Downloader Inline] Waiting for API requests...');

  // 导出测试函数
  window.XMUDownloaderTest = function () {
    console.log('[XMU Downloader Inline] Manual test function called');
    checkAndFetchFiles();
  };

  console.log(
    '[XMU Downloader Inline] Type XMUDownloaderTest() to manually trigger file detection',
  );
})();
