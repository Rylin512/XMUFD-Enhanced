// Run with: node --test tests/background.test.cjs
// The tests use a fake fetch and downloads API; they do not contact the school.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

function loadWorker({ handshake = 'redirect', preview = 'ready', downloadError } = {}) {
 let listener;
 const calls = { fetch: [], download: [] };

 const chrome = {
 runtime: { onMessage: { addListener: fn => { listener = fn; } } },
 downloads: {
 download: async options => {
 calls.download.push(options);
 if (downloadError) throw new Error(downloadError);
 return 41;
 }
 }
 };

 async function fakeFetch(url, options) {
 calls.fetch.push({ url, options });
 if (url.includes('/api/activities/')) throw new Error('unexpected automatic scan');

 if (url.endsWith('/blob')) {
 if (handshake === 'redirect') {
 return { status: 0, type: 'opaqueredirect', body: null };
 }
 if (handshake === 'direct') {
 return { status: 200, type: 'basic', body: { cancel: async () => {} } };
 }
 if (handshake === 'error') throw new TypeError('Failed to fetch');
 return { status: 403, type: 'basic', body: { cancel: async () => {} } };
 }

 if (url.includes('/api/uploads/reference/document/')) {
 if (preview === 'ready') {
 return {
 ok: true,
 status: 200,
 json: async () => ({ status: 'ready', url: 'https://c-media.xmu.edu.cn/download/processed/key.pdf?token=test' })
 };
 }
 return { ok: false, status: 500, json: async () => ({}) };
 }
 throw new Error(`Unexpected URL: ${url}`);
 }

 const quiet = { log() {}, warn() {}, error() {}, debug() {} };
 const context = vm.createContext({ chrome, fetch: fakeFetch, console: quiet, encodeURIComponent });
 vm.runInContext(source, context, { filename: 'background.js' });

 function send(request) {
 return new Promise(resolve => {
 const async = listener(request, {}, resolve);
 if (!async) throw new Error('background did not keep the message channel open');
 });
 }

 return { calls, send };
}

for (const [label, uploadType, uploadId, name] of [
 ['DOCX', 'document',1898032, '厦门大学思想政治理论课实践教学计划表.docx'],
 ['PPTX', 'document',14926272, '绪论.pptx'],
 ['XLSX', 'document',17710572, '软件-期中成绩.xlsx'],
 ['PDF', 'document',5462232, '静电场1.pdf'],
 ['PPT', 'document',5471679, '第11章-几何光学.ppt']
]) {
 test(`${label}: generic original route is preferred`, async () => {
 const worker = loadWorker();
 const result = await worker.send({
 type: 'DOWNLOAD_FILE', fileId:1, referenceId:1, uploadId, uploadType, fileName: name, allowDownload: true
 });
 assert.deepEqual({ ...result }, { success: true, downloadId:41, source: 'original' });
 assert.equal(worker.calls.fetch.length,1);
 assert.match(worker.calls.fetch[0].url, new RegExp(`/api/uploads/${uploadId}/blob$`));
 assert.equal(worker.calls.fetch[0].options.redirect, 'manual');
 assert.equal(worker.calls.download.length,1);
 assert.equal(worker.calls.download[0].url, worker.calls.fetch[0].url);
 assert.equal(worker.calls.download[0].filename, name);
 assert.equal(worker.calls.download[0].saveAs, true);
 });
}

test('a200 original response without a redirect is accepted', async () => {
 const worker = loadWorker({ handshake: 'direct' });
 const result = await worker.send({ type: 'DOWNLOAD_FILE', referenceId:1, uploadId:2, uploadType: 'document', fileName: 'a.docx', allowDownload: true });
 assert.equal(result.success, true);
 assert.equal(result.source, 'original');
});

for (const [label, handshake] of [['HTTP error', 'forbidden'], ['network error', 'error']]) {
 test(`document: ${label} may fall back to PDF preview`, async () => {
 const worker = loadWorker({ handshake });
 const result = await worker.send({ type: 'DOWNLOAD_FILE', referenceId:123, uploadId:456, uploadType: 'document', fileName: 'a.docx', allowDownload: true });
 assert.deepEqual({ ...result }, { success: true, downloadId:41, source: 'preview' });
 assert.equal(worker.calls.fetch.length,2);
 assert.match(worker.calls.fetch[1].url, /\/api\/uploads\/reference\/document\/123\/url\?preview=true$/);
 assert.match(worker.calls.download[0].url, /\.pdf\?token=test$/);
 assert.equal(worker.calls.download[0].filename, 'a.pdf');
 });
}

test('non-document original failure never calls the document preview API', async () => {
 const worker = loadWorker({ handshake: 'forbidden' });
 const result = await worker.send({ type: 'DOWNLOAD_FILE', referenceId:8, uploadId:24610, uploadType: 'image', fileName: 'logo.png', allowDownload: true });
 assert.equal(result.success, false);
 assert.equal(worker.calls.fetch.length,1);
 assert.equal(worker.calls.download.length,0);
});

test('allow_download === false is not bypassed through the preview API', async () => {
 const worker = loadWorker();
 const result = await worker.send({ type: 'DOWNLOAD_FILE', referenceId:123, uploadId:456, uploadType: 'document', fileName: 'a.docx', allowDownload: false });
 assert.equal(result.success, false);
 assert.match(result.error, /未授权/);
 assert.equal(worker.calls.fetch.length,0);
 assert.equal(worker.calls.download.length,0);
});

test('downloads API rejection is reported and does not fall back to a PDF', async () => {
 const worker = loadWorker({ downloadError: 'simulated downloads error' });
 const result = await worker.send({ type: 'DOWNLOAD_FILE', referenceId:123, uploadId:456, uploadType: 'document', fileName: 'a.docx', allowDownload: true });
 assert.equal(result.success, false);
 assert.equal(result.error, 'simulated downloads error');
 assert.equal(worker.calls.fetch.length,1);
 assert.equal(worker.calls.download.length,1);
});

test('stale content script without uploadType retains legacy document fallback', async () => {
 const worker = loadWorker({ handshake: 'forbidden' });
 const result = await worker.send({ type: 'DOWNLOAD_FILE', fileId:123, fileName: 'a.doc', allowDownload: true });
 assert.equal(result.success, true);
 assert.equal(result.source, 'preview');
});
