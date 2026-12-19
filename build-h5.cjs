'use strict';

const { createHash } = require('node:crypto');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { gzipSync } = require('node:zlib');

function makeEmbeddedHtml(source) {
  const marker = 'const embeddedH5 = false; // EMBEDDED_H5_BUILD';
  if (source.split(marker).length !== 2) throw new Error('Expected one embedded H5 build marker');
  return source.replace(marker, 'const embeddedH5 = true; // EMBEDDED_H5_BUILD')
    .replace('<link rel="prefetch" href="./dist/preview3d.js" as="script">', '');
}

if (require.main === module) {
  const output = join(__dirname, 'dist', 'h5-qa');
  const source = readFileSync(join(__dirname, '仙途追杀.html'));
  const html = Buffer.from(makeEmbeddedHtml(source.toString('utf8')));
  const hash = data => createHash('sha256').update(data).digest('hex');
  const bgmTable = source.toString('utf8').match(/const BGM_TABLE = \{([\s\S]*?)\n\};/);
  const tracks = [...(bgmTable?.[1] ?? '').matchAll(/\bf:'([a-z0-9_]+)'/g)].map(m => m[1]);
  if (!tracks.length) throw new Error('No BGM tracks found in the game audio table');
  const dist = join(__dirname, 'dist');
  mkdirSync(dist, { recursive: true });
  const staging = mkdtempSync(join(dist, '.h5-qa-'));
  try {
    writeFileSync(join(staging, 'index.html'), html);
    mkdirSync(join(staging, 'game-audio', 'bgm'), { recursive: true });
    for (const asset of ['sfx-sprite.wav', ...tracks.map(track => join('bgm', track + '.m4a'))]) {
      copyFileSync(join(__dirname, 'game-audio', asset), join(staging, 'game-audio', asset));
    }
    rmSync(output, { recursive: true, force: true });
    renameSync(staging, output);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  console.log(JSON.stringify({
    entry: 'dist/h5-qa/index.html',
    sourceSha256: hash(source),
    sha256: hash(html),
    bytes: html.length,
    gzipBytes: gzipSync(html).length,
  }, null, 2));
}

module.exports = { makeEmbeddedHtml };
