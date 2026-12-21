'use strict';

const { createHash } = require('node:crypto');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { gzipSync } = require('node:zlib');

function syncCoopScripts(source) {
  const start = '/* TAPTAP_COOP_START */';
  const end = '/* TAPTAP_COOP_END */';
  if (source.split(start).length !== 2 || source.split(end).length !== 2) throw new Error('Expected one multiplayer script block');
  const from = source.indexOf(start), to = source.indexOf(end, from);
  const scripts = ['taptap-multiplayer.js', 'taptap-coop-arena.js', 'taptap-coop-ui.js']
    .map(file => readFileSync(join(__dirname, file), 'utf8').replace(/^\uFEFF/, '').trim()).join('\n');
  return source.slice(0, from + start.length) + '\n' + scripts + '\n' + source.slice(to);
}

function makeEmbeddedHtml(source, verifiedCloudConfig, { coop = false, startupLogin = false } = {}) {
  source = syncCoopScripts(source);
  const marker = 'const embeddedH5 = false; // EMBEDDED_H5_BUILD';
  if (source.split(marker).length !== 2) throw new Error('Expected one embedded H5 build marker');
  let html = source.replace(marker, 'const embeddedH5 = true; // EMBEDDED_H5_BUILD')
    .replace('<link rel="prefetch" href="./dist/preview3d.js" as="script">', '');
  if (startupLogin) {
    const gate = 'const release = false; // TAPTAP_STARTUP_LOGIN';
    if (html.split(gate).length !== 2) throw new Error('Expected one TapTap startup login build marker');
    html = html.replace(gate, 'const release = true; // TAPTAP_STARTUP_LOGIN');
  }
  if (coop) {
    const gate = 'const coopRelease = false; // TAPTAP_COOP_RELEASE';
    if (html.split(gate).length !== 2) throw new Error('Expected one multiplayer release marker');
    html = html.replace(gate, 'const coopRelease = true; // TAPTAP_COOP_RELEASE');
  }
  if (verifiedCloudConfig != null) {
    const gate = 'const cloudSaveRelease = null; // TAPTAP_CLOUD_RELEASE';
    if (html.split(gate).length !== 2 || typeof verifiedCloudConfig !== 'string' || !verifiedCloudConfig.trim() || /<\/?script\b/i.test(verifiedCloudConfig)) {
      throw new Error('Expected a verified cloud configuration expression without script tags');
    }
    html = html.replace(gate, () => `const cloudSaveRelease = (\n${verifiedCloudConfig}\n); // TAPTAP_CLOUD_RELEASE`);
  }
  return html;
}

if (require.main === module) {
  const output = join(__dirname, 'dist', 'h5-qa');
  const source = readFileSync(join(__dirname, '仙途追杀.html'));
  const configPath = process.env.XTZS_VERIFIED_TAPTAP_CLOUD_CONFIG;
  const identityUrl = process.env.XTZS_TAPTAP_IDENTITY_URL;
  if(configPath && identityUrl) throw new Error('Choose one TapTap cloud configuration');
  let cloudConfig = configPath ? readFileSync(configPath, 'utf8') : undefined;
  if(identityUrl){
    const url = new URL(identityUrl);
    const environment = process.env.XTZS_TAPTAP_ENVIRONMENT;
    const mode = process.env.XTZS_TAPTAP_CLOUD_MODE;
    if(url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/taptap/session' ||
        !environment || !/^[a-z0-9-]{1,32}$/.test(environment) || !['read','read-write'].includes(mode)) {
      throw new Error('Expected an HTTPS /taptap/session endpoint, environment, and explicit cloud mode');
    }
    cloudConfig = JSON.stringify({ identityUrl:url.href, environment, read:true, write:mode === 'read-write' });
  }
  const coopMode = process.env.XTZS_TAPTAP_COOP_MODE;
  if(coopMode && !['off','test'].includes(coopMode)) throw new Error('Expected TapTap co-op mode off or test');
  const html = Buffer.from(makeEmbeddedHtml(source.toString('utf8'), cloudConfig, { coop:coopMode === 'test', startupLogin:true }));
  const hash = data => createHash('sha256').update(data).digest('hex');
  const bgmTable = source.toString('utf8').match(/const BGM_TABLE = \{([\s\S]*?)\n\};/);
  const tracks = [...(bgmTable?.[1] ?? '').matchAll(/\bf:'([a-z0-9_]+)'/g)].map(m => m[1]);
  if (!tracks.length) throw new Error('No BGM tracks found in the game audio table');
  const dist = join(__dirname, 'dist');
  mkdirSync(dist, { recursive: true });
  const staging = mkdtempSync(join(dist, '.h5-qa-'));
  try {
    writeFileSync(join(staging, 'index.html'), html);
    const startupAssets = 'taptap-startup';
    mkdirSync(join(staging, startupAssets));
    for (const asset of ['cover.jpg', 'login.svg']) {
      copyFileSync(join(__dirname, startupAssets, asset), join(staging, startupAssets, asset));
    }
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

module.exports = { makeEmbeddedHtml, syncCoopScripts };
