import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildRelease, makeZip, runtimeFiles, safariManifest } from '../scripts/build.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Safari manifest removes only the unsupported downloads permission', async () => {
  const original = JSON.parse(await readFile(path.join(projectRoot, 'manifest.json'), 'utf8'));
  const safari = safariManifest(original);
  assert.deepEqual(original.permissions, ['downloads', 'storage']);
  assert.deepEqual(safari.permissions, ['storage']);
  assert.equal('downloads' in safari.permissions, false);
  assert.equal(safari.manifest_version, 3);
  assert.equal(safari.background.service_worker, 'background.js');
  assert.equal(safari.version, original.version);
  assert.deepEqual(safari.content_scripts, original.content_scripts);
  assert.deepEqual(safari.host_permissions, original.host_permissions);
  // Input object is not mutated.
  assert.deepEqual(original.permissions, ['downloads', 'storage']);
});

test('build emits both extension folders, archives with root manifests and deterministic checksums', async () => {
  const firstOut = await mkdtemp(path.join(os.tmpdir(), 'xmufd-build-first-'));
  const secondOut = await mkdtemp(path.join(os.tmpdir(), 'xmufd-build-second-'));
  try {
    const first = await buildRelease({ root: projectRoot, outDir: firstOut });
    const second = await buildRelease({ root: projectRoot, outDir: secondOut });
    const rootManifest = JSON.parse(
      await readFile(path.join(projectRoot, 'manifest.json'), 'utf8'),
    );
    assert.equal(first.version, rootManifest.version);
    assert.deepEqual(
      first.results.map((x) => x.target),
      ['chrome', 'safari'],
    );
    assert.equal(first.results.length, 2);

    for (let index = 0; index < first.results.length; index++) {
      const result = first.results[index];
      const other = second.results[index];
      assert.equal(result.sha256, other.sha256, `${result.target} ZIP should be reproducible`);
      assert.equal(result.bytes, other.bytes);
      const zip = await readFile(result.zip);
      assert.deepEqual([...zip.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
      assert.deepEqual([...zip.subarray(-22, -18)], [0x50, 0x4b, 0x05, 0x06]);

      const folder = await readdir(result.folder);
      assert.ok(folder.includes('manifest.json'));
      assert.ok(folder.includes('background.js'));
      assert.ok(folder.includes('content.js'));
      assert.ok(folder.includes('styles.css'));
      assert.ok(folder.includes('icons'));
      assert.ok(!folder.includes('tests'));
      assert.ok(!folder.includes('docs'));

      const manifest = JSON.parse(
        await readFile(path.join(result.folder, 'manifest.json'), 'utf8'),
      );
      assert.equal(manifest.version, rootManifest.version);
      if (result.target === 'chrome') {
        assert.ok(manifest.permissions.includes('downloads'));
      } else {
        assert.ok(!manifest.permissions.includes('downloads'));
        assert.deepEqual(manifest.permissions, ['storage']);
        assert.ok(!('downloads' in manifest));
      }
      for (const relative of runtimeFiles) {
        const source = await readFile(path.join(projectRoot, ...relative.split('/')));
        const packaged = await readFile(path.join(result.folder, ...relative.split('/')));
        assert.ok(source.equals(packaged), `${result.target}: ${relative} should be unchanged`);
      }
    }
    assert.notEqual(first.results[0].sha256, first.results[1].sha256);
    assert.ok(first.results[1].zip.endsWith(`-v${rootManifest.version}-safari.zip`));
  } finally {
    await rm(firstOut, { recursive: true, force: true });
    await rm(secondOut, { recursive: true, force: true });
  }
});

test('minimal ZIP writer stores UTF-8 names and deflated content', () => {
  const text = '扩展 manifest & content';
  const zip = makeZip([{ name: 'manifest.json', data: Buffer.from(text, 'utf8') }]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt16LE(6) & 0x0800, 0x0800);
  assert.equal(zip.readUInt16LE(8), 8);
  assert.equal(zip.readUInt32LE(22), Buffer.byteLength(text, 'utf8'));
  assert.equal(
    zip.readUInt32LE(zip.length - 6),
    zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])),
  );
});
