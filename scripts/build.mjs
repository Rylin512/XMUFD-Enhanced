#!/usr/bin/env node
// Build loadable browser-extension folders and ZIPs without external dependencies.
// Usage: node scripts/build.mjs [--out <directory>]

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const runtimeFiles = [
  'background.js',
  'content.js',
  'styles.css',
  'LICENSE',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
];

// Safari没有 downloads API。不要把不支持的 downloads权限放进 Safari包，
//后台会自动使用 tabs.create把原件/预览链接交给 Safari自己的下载器。
export function safariManifest(manifest) {
  const safari = structuredClone(manifest);
  safari.permissions = (safari.permissions || []).filter(
    (permission) => permission !== 'downloads',
  );
  return safari;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Minimal deterministic ZIP writer (UTF-8 filenames, DEFLATE, no ZIP64).
// The archive contains files at its root, so manifest.json can be selected directly.
export function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of [...entries].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )) {
    const name = Buffer.from(entry.name.replaceAll('\\', '/'), 'utf8');
    const data = Buffer.from(entry.data);
    const compressed = deflateRawSync(data, { level: 9 });
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename
    local.writeUInt16LE(8, 8); // DEFLATE
    local.writeUInt16LE(0, 10); // DOS time00:00:00
    local.writeUInt16LE(0x0021, 12); // DOS date1980-01-01, deterministic archive
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, name, compressed);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function buildRelease({
  root = projectRoot,
  outDir = path.join(root, 'dist'),
  log = () => {},
} = {}) {
  const manifestBytes = await readFile(path.join(root, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error('Invalid manifest version');
  if (!manifest.permissions?.includes('downloads')) {
    throw new Error('Chrome/Edge manifest must retain the downloads permission');
  }

  await mkdir(outDir, { recursive: true });
  const safari = safariManifest(manifest);
  if (safari.permissions.includes('downloads')) {
    throw new Error('Safari package must not request the unsupported downloads permission');
  }
  const variants = {
    chrome: manifestBytes,
    safari: Buffer.from(`${JSON.stringify(safari, null, 2)}\n`, 'utf8'),
  };
  const results = [];

  for (const [target, targetManifest] of Object.entries(variants)) {
    const targetDir = path.join(outDir, target);
    await rm(targetDir, { recursive: true, force: true });
    await mkdir(targetDir, { recursive: true });

    const entries = [{ name: 'manifest.json', data: targetManifest }];
    await writeFile(path.join(targetDir, 'manifest.json'), targetManifest);
    for (const relative of runtimeFiles) {
      const from = path.join(root, ...relative.split('/'));
      const to = path.join(targetDir, ...relative.split('/'));
      const data = await readFile(from);
      await mkdir(path.dirname(to), { recursive: true });
      await copyFile(from, to);
      entries.push({ name: relative, data });
    }

    const zipName =
      target === 'safari'
        ? `XMUFD-Enhanced-v${manifest.version}-safari.zip`
        : `XMUFD-Enhanced-v${manifest.version}.zip`;
    const zip = makeZip(entries);
    const zipPath = path.join(outDir, zipName);
    await writeFile(zipPath, zip);
    const result = {
      target,
      folder: targetDir,
      zip: zipPath,
      bytes: zip.length,
      sha256: sha256(zip),
    };
    results.push(result);
    log(`${target}: ${targetDir}`);
    log(`${target}: ${zipName} (${zip.length} bytes, sha256 ${result.sha256})`);
  }

  log(`Safari manifest permissions: ${safari.permissions.join(', ') || '(none)'}`);
  return { version: manifest.version, results };
}

function parseArguments(argv) {
  let outDir = null;
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--out') {
      outDir = argv[++index];
      if (!outDir) throw new Error('--out requires a directory');
    } else if (argv[index] === '--help' || argv[index] === '-h') {
      console.log('Usage: node scripts/build.mjs [--out <directory>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return { outDir: outDir ? path.resolve(outDir) : undefined };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { outDir } = parseArguments(process.argv.slice(2));
    const built = await buildRelease({ outDir, log: console.log });
    console.log(`Built XMUFD Enhanced v${built.version}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
