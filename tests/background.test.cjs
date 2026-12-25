// Run with: node --test tests/background.test.cjs
// These tests use a fake fetch, downloads API and storage. They never contact the school.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
const RECORDS_KEY = 'xmuDownloadRecords';
const PREVIEW_URL = 'https://c-media.xmu.edu.cn/download/processed/key.pdf?token=test';
const ORIGINAL_URL = 'https://lnt.xmu.edu.cn/api/uploads/123/blob';

function loadWorker(options = {}) {
  const {
    handshake = 'redirect',
    preview = 'ready',
    downloadError,
    downloadId = 41,
    searchError,
    storage = {},
    downloads = [],
    safari = false,
    tabsCreateError,
    tabId = 501,
  } = options;

  let listener;
  let changedListener;
  const calls = { fetch: [], download: [], search: [], tabsCreate: [] };
  const state = {
    storage: JSON.parse(JSON.stringify(storage)),
    downloads: downloads.map((item) => ({ ...item })),
    nextId: downloadId,
    tabs: [],
    nextTabId: tabId,
  };

  function notify(change) {
    if (!change || !change.state) {
      changedListener?.(change);
      return;
    }
    const item = state.downloads.find((entry) => entry.id === change.id);
    if (item) {
      item.state = change.state.current;
      if (change.error) item.error = change.error.current;
    }
    changedListener?.(change);
  }

  const chrome = {
    runtime: {
      onMessage: {
        addListener: (fn) => {
          listener = fn;
        },
      },
    },
    storage: {
      local: {
        get: async (key) => JSON.parse(JSON.stringify({ [key]: state.storage[key] })),
        set: async (values) => {
          Object.assign(state.storage, JSON.parse(JSON.stringify(values)));
        },
      },
    },
    tabs: {
      create: async (request) => {
        calls.tabsCreate.push(request);
        if (tabsCreateError) throw new Error(tabsCreateError);
        const created = {
          id: state.nextTabId,
          url: request.url,
          active: request.active === true,
        };
        state.nextTabId += 1;
        state.tabs.push(created);
        return { ...created };
      },
    },
  };

  if (!safari) {
    chrome.downloads = {
      download: async (request) => {
        calls.download.push(request);
        if (downloadError) throw new Error(downloadError);
        if (downloadId == null) return undefined;
        const id = state.nextId;
        state.nextId += 1;
        state.downloads.push({
          id,
          url: request.url,
          finalUrl: request.url.replace(
            '/api/uploads/',
            'https://c-media.xmu.edu.cn/download/file/',
          ),
          filename: request.filename,
          state: 'in_progress',
          bytesReceived: 0,
          totalBytes: 1024,
          mime: 'application/octet-stream',
        });
        return id;
      },
      search: async (query) => {
        calls.search.push(query);
        if (searchError) throw new Error(searchError);
        return JSON.parse(JSON.stringify(state.downloads));
      },
      onChanged: {
        addListener: (fn) => {
          changedListener = fn;
        },
      },
    };
  }

  async function fakeFetch(url, fetchOptions) {
    calls.fetch.push({ url, options: fetchOptions });
    if (url.endsWith('/blob')) {
      if (handshake === 'redirect') return { status: 0, type: 'opaqueredirect', body: null };
      if (handshake === 'direct')
        return { status: 200, type: 'basic', body: { cancel: async () => {} } };
      if (handshake === 'error') throw new TypeError('Failed to fetch');
      return { status: 403, type: 'basic', body: { cancel: async () => {} } };
    }
    if (url.includes('/api/uploads/reference/document/')) {
      if (preview === 'ready') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ready', url: PREVIEW_URL }),
        };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    }
    throw new Error(`Unexpected URL: ${url}`);
  }

  const context = vm.createContext({
    chrome,
    fetch: fakeFetch,
    console: { log() {}, warn() {}, error() {}, debug() {} },
    encodeURIComponent,
    URL,
  });
  vm.runInContext(source, context, { filename: 'background.js' });

  function send(request) {
    return new Promise((resolve) => {
      const keepOpen = listener(request, {}, resolve);
      if (!keepOpen) throw new Error('background did not keep the channel open');
    });
  }

  function complete(id = downloadId) {
    notify({ id, state: { previous: 'in_progress', current: 'complete' } });
  }

  function interrupt(id = downloadId, error = 'NETWORK_FAILED') {
    notify({
      id,
      state: { previous: 'in_progress', current: 'interrupted' },
      error: { current: error },
    });
  }

  function markCompleteWithoutEvent(id = downloadId) {
    const item = state.downloads.find((entry) => entry.id === id);
    if (!item) throw new Error(`missing fake download ${id}`);
    item.state = 'complete';
    item.bytesReceived = item.totalBytes;
  }

  return {
    calls,
    send,
    state,
    complete,
    interrupt,
    markCompleteWithoutEvent,
    notify,
  };
}

function documentRequest(overrides = {}) {
  return {
    type: 'DOWNLOAD_FILE',
    referenceId: 91,
    uploadId: 123,
    uploadType: 'document',
    uploadKey: 'abc',
    fileName: 'a.docx',
    ...overrides,
  };
}

function statusRequest(
  files = [{ uploadId: 123, referenceId: 91, uploadKey: 'abc', fileName: 'a.docx' }],
) {
  return { type: 'GET_DOWNLOAD_STATUS', files };
}

for (const [label, uploadType, uploadId, name] of [
  ['DOCX', 'document', 1898032, '计划表.docx'],
  ['PPTX', 'document', 14926272, '绪论.pptx'],
  ['XLSX', 'document', 17710572, '期中成绩.xlsx'],
  ['PDF', 'document', 5462232, '静电场1.pdf'],
  ['PPT', 'document', 5471679, '几何光学.ppt'],
]) {
  test(`${label}: generic original route is preferred`, async () => {
    const worker = loadWorker();
    const result = await worker.send(
      documentRequest({
        referenceId: 1,
        uploadId,
        uploadType,
        fileName: name,
        allowDownload: true,
      }),
    );
    assert.equal(result.success, true);
    assert.equal(result.source, 'original');
    assert.equal(result.downloadId, 41);
    assert.equal(worker.calls.fetch.length, 1);
    assert.equal(worker.calls.fetch[0].url, `https://lnt.xmu.edu.cn/api/uploads/${uploadId}/blob`);
    assert.equal(worker.calls.fetch[0].options.redirect, 'manual');
    assert.equal(worker.calls.download.length, 1);
    assert.equal(worker.calls.download[0].url, worker.calls.fetch[0].url);
    assert.equal(worker.calls.download[0].filename, name);
    assert.equal(worker.calls.download[0].saveAs, true);
  });
}

test('allow_download=false still tries the original first', async () => {
  for (const flag of [false, undefined, null]) {
    const worker = loadWorker();
    const result = await worker.send(documentRequest({ allowDownload: flag }));
    assert.equal(result.success, true);
    assert.equal(result.source, 'original');
    assert.equal(worker.calls.fetch.length, 1);
    assert.match(worker.calls.fetch[0].url, /\/blob$/);
    assert.equal(worker.calls.download.length, 1);
  }
});

test('allow_download=false document falls back to PDF when original is unavailable', async () => {
  const worker = loadWorker({ handshake: 'forbidden' });
  const result = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(result.success, true);
  assert.equal(result.source, 'preview');
  assert.equal(worker.calls.fetch.length, 2);
  assert.match(worker.calls.fetch[0].url, /\/blob$/);
  assert.match(
    worker.calls.fetch[1].url,
    /\/api\/uploads\/reference\/document\/91\/url\?preview=true$/,
  );
  assert.equal(worker.calls.download.length, 1);
  assert.equal(worker.calls.download[0].url, PREVIEW_URL);
  assert.equal(worker.calls.download[0].filename, 'a.pdf');
});

test('a200 original response without a redirect is accepted', async () => {
  const worker = loadWorker({ handshake: 'direct' });
  const result = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(result.success, true);
  assert.equal(result.source, 'original');
});

for (const [label, handshake] of [
  ['HTTP error', 'forbidden'],
  ['network error', 'error'],
]) {
  test(`document: ${label} may fall back to PDF preview`, async () => {
    const worker = loadWorker({ handshake });
    const result = await worker.send(documentRequest({ allowDownload: true }));
    assert.equal(result.success, true);
    assert.equal(result.source, 'preview');
    assert.equal(worker.calls.fetch.length, 2);
    assert.match(worker.calls.fetch[0].url, /\/blob$/);
    assert.match(
      worker.calls.fetch[1].url,
      /\/api\/uploads\/reference\/document\/91\/url\?preview=true$/,
    );
    assert.equal(worker.calls.download.length, 1);
    assert.equal(worker.calls.download[0].url, PREVIEW_URL);
    assert.equal(worker.calls.download[0].filename, 'a.pdf');
  });
}

test('a missing upload id with a document reference uses the PDF fallback', async () => {
  const worker = loadWorker();
  const result = await worker.send(documentRequest({ uploadId: null, allowDownload: false }));
  assert.equal(result.success, true);
  assert.equal(result.source, 'preview');
  assert.equal(worker.calls.fetch.length, 1);
  assert.match(worker.calls.fetch[0].url, /\/url\?preview=true$/);
});

test('non-document original failure never calls the document preview API', async () => {
  const worker = loadWorker({ handshake: 'forbidden' });
  const result = await worker.send(
    documentRequest({
      uploadType: 'image',
      uploadId: 24610,
      fileName: 'logo.png',
      allowDownload: false,
    }),
  );
  assert.equal(result.success, false);
  assert.equal(worker.calls.fetch.length, 1);
  assert.equal(worker.calls.download.length, 0);
});

test('downloads API rejection is reported and does not fall back to a PDF', async () => {
  const worker = loadWorker({ downloadError: 'simulated downloads error' });
  const result = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(result.success, false);
  assert.equal(result.error, 'simulated downloads error');
  assert.equal(worker.calls.fetch.length, 1);
  assert.equal(worker.calls.download.length, 1);
});

test('a canceled save dialog is reported and not recorded as downloaded', async () => {
  const worker = loadWorker({ downloadId: null });
  const result = await worker.send(documentRequest());
  assert.equal(result.success, false);
  assert.match(result.error, /下载未开始/);
  assert.equal(worker.state.storage[RECORDS_KEY], undefined);
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].inProgress, false);
});

test('stale content script without uploadType retains legacy document fallback', async () => {
  const worker = loadWorker({ handshake: 'forbidden' });
  const result = await worker.send({
    type: 'DOWNLOAD_FILE',
    fileId: 123,
    fileName: 'a.doc',
    allowDownload: true,
  });
  assert.equal(result.success, true);
  assert.equal(result.source, 'preview');
});

test('no download record means an ordinary download button', async () => {
  const worker = loadWorker();
  const result = await worker.send(statusRequest());
  assert.deepEqual(
    { ...result.statuses['upload:123'] },
    {
      downloaded: false,
      inProgress: false,
      browserInitiated: false,
      source: null,
      tabId: null,
      downloadId: null,
      lastError: null,
    },
  );
});

test('a completed download is persisted and survives a worker restart', async () => {
  const first = loadWorker({ downloadId: 41 });
  const started = await first.send(documentRequest());
  assert.equal(started.success, true);

  let status = await first.send(statusRequest());
  assert.equal(status.statuses['upload:123'].inProgress, true);
  assert.equal(status.statuses['upload:123'].downloaded, false);

  first.complete(41);
  await new Promise((resolve) => setImmediate(resolve));
  status = await first.send(statusRequest());
  assert.equal(status.statuses['upload:123'].inProgress, false);
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].source, 'original');

  const second = loadWorker({ storage: first.state.storage, downloads: [] });
  status = await second.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].source, 'original');
});

test('redownloading keeps the previous success and marks the new attempt in progress', async () => {
  const worker = loadWorker({ downloadId: 41 });
  await worker.send(documentRequest());
  worker.complete(41);
  await new Promise((resolve) => setImmediate(resolve));

  const again = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(again.success, true);
  assert.equal(again.source, 'original');
  let status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].inProgress, true);

  worker.complete(42);
  await new Promise((resolve) => setImmediate(resolve));
  status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].inProgress, false);
});

test('an interrupted first download is not marked as downloaded', async () => {
  const worker = loadWorker({ downloadId: 77 });
  await worker.send(documentRequest());
  worker.interrupt(77, 'NETWORK_FAILED');
  await new Promise((resolve) => setImmediate(resolve));
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].inProgress, false);
  assert.equal(status.statuses['upload:123'].lastError, 'NETWORK_FAILED');
});

test('a missed complete event is reconciled from downloads.search', async () => {
  const worker = loadWorker({ downloadId: 88 });
  await worker.send(documentRequest());
  worker.markCompleteWithoutEvent(88);
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].inProgress, false);
  assert.equal(status.statuses['upload:123'].source, 'original');
});

test('a tracked download missing from browser history is not stuck in progress', async () => {
  const worker = loadWorker({ downloadId: 89 });
  await worker.send(documentRequest());
  worker.state.downloads = [];
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].inProgress, false);
  assert.match(status.statuses['upload:123'].lastError, /下载记录已不存在/);
});

test('legacy successful browser downloads are recognized without extension storage', async () => {
  const worker = loadWorker({
    downloads: [
      {
        id: 219,
        state: 'complete',
        url: ORIGINAL_URL,
        finalUrl: 'https://c-media.xmu.edu.cn/download/file/key?token=expired',
      },
    ],
  });
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].source, 'original');
  assert.equal(status.statuses['upload:123'].downloadId, 219);
});

test('legacy processed PDF previews are recognized by the upload key', async () => {
  const worker = loadWorker({
    downloads: [{ id: 218, state: 'complete', url: PREVIEW_URL, finalUrl: PREVIEW_URL }],
  });
  const status = await worker.send(
    statusRequest([{ uploadId: 123, referenceId: 91, uploadKey: 'key', fileName: 'a.docx' }]),
  );
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].source, 'preview');
});

test('browser history matches the file id, not just another file with the same name', async () => {
  const worker = loadWorker({
    downloads: [
      {
        id: 42,
        state: 'complete',
        url: 'https://lnt.xmu.edu.cn/api/uploads/999/blob',
        finalUrl: 'https://c-media.xmu.edu.cn/download/file/other',
      },
      {
        id: 43,
        state: 'complete',
        url: 'https://example.com/a.docx',
        finalUrl: 'https://example.com/a.docx',
      },
      {
        id: 44,
        state: 'interrupted',
        url: ORIGINAL_URL,
        finalUrl: ORIGINAL_URL,
      },
    ],
  });
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, false);
});

test('PDF preview fallback is tracked and reported as preview, not original', async () => {
  const worker = loadWorker({ handshake: 'forbidden', downloadId: 61 });
  const result = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(result.source, 'preview');
  worker.complete(61);
  await new Promise((resolve) => setImmediate(resolve));
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, true);
  assert.equal(status.statuses['upload:123'].source, 'preview');
  assert.equal(worker.state.storage[RECORDS_KEY]['upload:123'].fileName, 'a.docx');
});

test('download status falls back to stored progress when browser history cannot be searched', async () => {
  const worker = loadWorker({ searchError: 'simulated search error', downloadId: 91 });
  const started = await worker.send(documentRequest());
  assert.equal(started.success, true);
  const result = await worker.send(statusRequest());
  assert.equal(result.success, true);
  assert.equal(result.statuses['upload:123'].downloaded, false);
  assert.equal(result.statuses['upload:123'].inProgress, true);
  assert.equal(result.statuses['upload:123'].lastError, null);
});

//Safari Web Extensions do not implement the downloads API. These tests simulate that
//environment using the same messaging and Safari tabs API surface.
test('Safari: without downloads API, original download is handed to a background tab', async () => {
  const worker = loadWorker({ safari: true });
  const result = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(result.success, true);
  assert.equal(result.source, 'original');
  assert.equal(result.delivery, 'browser-tab');
  assert.equal(result.downloadId, null);
  assert.equal(result.tabId, 501);
  assert.equal(worker.calls.fetch.length, 1);
  assert.equal(worker.calls.fetch[0].url, ORIGINAL_URL);
  assert.equal(worker.calls.download.length, 0);
  assert.equal(worker.calls.tabsCreate.length, 1);
  assert.deepEqual({ ...worker.calls.tabsCreate[0] }, { url: ORIGINAL_URL, active: false });
});

test('Safari: handoff is reported as initiated, never as a confirmed download', async () => {
  const worker = loadWorker({ safari: true });
  const result = await worker.send(documentRequest());
  assert.equal(result.success, true);
  const status = await worker.send(statusRequest());
  assert.equal(status.success, true);
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].inProgress, false);
  assert.equal(status.statuses['upload:123'].browserInitiated, true);
  assert.equal(status.statuses['upload:123'].source, 'original');
  assert.equal(status.statuses['upload:123'].tabId, 501);
  assert.equal(status.statuses['upload:123'].lastError, null);
  const record = worker.state.storage[RECORDS_KEY]['upload:123'];
  assert.equal(record.completed.length, 0);
  assert.equal(record.last.state, 'browser');
  assert.equal(record.last.via, 'browser-tab');
});

test('Safari: initiated state persists across worker restart and repeated handoff', async () => {
  const first = loadWorker({ safari: true, tabId: 610 });
  await first.send(documentRequest());
  const second = loadWorker({ safari: true, tabId: 777, storage: first.state.storage });
  let status = await second.send(statusRequest());
  assert.equal(status.statuses['upload:123'].browserInitiated, true);
  assert.equal(status.statuses['upload:123'].tabId, 610);
  assert.equal(status.statuses['upload:123'].downloaded, false);

  const again = await second.send(documentRequest({ allowDownload: false }));
  assert.equal(again.success, true);
  assert.equal(again.delivery, 'browser-tab');
  assert.equal(again.tabId, 777);
  status = await second.send(statusRequest());
  assert.equal(status.statuses['upload:123'].browserInitiated, true);
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].tabId, 777);
});

test('Safari: a document may fall back to the PDF preview in the browser tab', async () => {
  const worker = loadWorker({ safari: true, handshake: 'forbidden' });
  const result = await worker.send(documentRequest({ allowDownload: false }));
  assert.equal(result.success, true);
  assert.equal(result.source, 'preview');
  assert.equal(result.delivery, 'browser-tab');
  assert.equal(result.downloadId, null);
  assert.equal(worker.calls.fetch.length, 2);
  assert.equal(worker.calls.tabsCreate.length, 1);
  assert.deepEqual({ ...worker.calls.tabsCreate[0] }, { url: PREVIEW_URL, active: false });
  assert.equal(worker.calls.download.length, 0);
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].browserInitiated, true);
  assert.equal(status.statuses['upload:123'].source, 'preview');
});

test('Safari: non-document original failure never opens the document preview', async () => {
  const worker = loadWorker({ safari: true, handshake: 'forbidden' });
  const result = await worker.send(
    documentRequest({
      uploadType: 'image',
      uploadId: 24610,
      fileName: 'logo.png',
      allowDownload: false,
    }),
  );
  assert.equal(result.success, false);
  assert.equal(worker.calls.fetch.length, 1);
  assert.equal(worker.calls.tabsCreate.length, 0);
  assert.equal(worker.state.storage[RECORDS_KEY], undefined);
});

test('Safari: failure to open the download tab is reported and not recorded', async () => {
  const worker = loadWorker({ safari: true, tabsCreateError: 'simulated tab error' });
  const result = await worker.send(documentRequest());
  assert.equal(result.success, false);
  assert.match(result.error, /无法发起浏览器下载: simulated tab error/);
  assert.equal(worker.calls.tabsCreate.length, 1);
  const status = await worker.send(statusRequest());
  assert.equal(status.statuses['upload:123'].downloaded, false);
  assert.equal(status.statuses['upload:123'].browserInitiated, false);
  assert.equal(worker.state.storage[RECORDS_KEY], undefined);
});

test('Chrome/Edge downloads API path remains separate from the Safari tab fallback', async () => {
  const worker = loadWorker();
  const result = await worker.send(documentRequest());
  assert.equal(result.delivery, 'downloads-api');
  assert.equal(result.downloadId, 41);
  assert.equal(typeof result.tabId, 'undefined');
  assert.equal(worker.calls.download.length, 1);
  assert.equal(worker.calls.tabsCreate.length, 0);
});
