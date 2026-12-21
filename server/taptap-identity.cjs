const { createHmac, randomUUID } = require('node:crypto');
const { createServer } = require('node:http');

const ROUTE = '/taptap/session';
const EXCHANGE_URL = 'https://cloud-miniapp.tapapis.cn/auth/v1/jscode2session';
const BODY_LIMIT = 4096;
const UPSTREAM_LIMIT = 16 * 1024;
const UPSTREAM_TIMEOUT_MS = 5000;
const SESSION_TTL_MS = 5 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 60;
const TOO_LARGE = Symbol('too large');
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readConfig(env) {
  const {
    XTZS_TAPTAP_MINIAPP_ID: appId,
    XTZS_TAPTAP_MINIAPP_SECRET: appSecret,
    XTZS_TAPTAP_ACCOUNT_KEY: accountKey,
    XTZS_TAPTAP_ORIGIN: origin
  } = env;
  const isSetting = value => typeof value === 'string' && /^[\x21-\x7e]{1,1024}$/.test(value);
  const url = typeof origin === 'string' ? URL.parse(origin) : null;
  if (!isSetting(appId) || !isSetting(appSecret) || !isSetting(accountKey) ||
      accountKey.length < 32 || accountKey === appSecret ||
      url?.protocol !== 'https:' || url.origin !== origin) {
    throw new Error('Invalid TapTap identity configuration');
  }
  return { appId, appSecret, accountKey, origin };
}

async function readJson(chunks, limit) {
  let length = 0;
  const parts = [];
  for await (const chunk of chunks) {
    length += chunk.byteLength;
    if (length > limit) throw TOO_LARGE;
    parts.push(chunk);
  }
  return JSON.parse(decoder.decode(Buffer.concat(parts, length)));
}

async function exchangeCode({ appId, appSecret }, code, fetchImpl, timeoutMs) {
  const url = new URL(EXCHANGE_URL);
  url.search = new URLSearchParams({
    appid: appId, secret: appSecret, js_code: code, grant_type: 'authorization_code'
  });
  const controller = new AbortController();
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => {
      resolve({ status: 504, error: 'exchange_timeout' });
      controller.abort();
    }, timeoutMs);
  });
  const exchange = (async () => {
    try {
      const response = await fetchImpl(url, {
        method: 'GET', redirect: 'error', cache: 'no-store',
        headers: { 'Cache-Control': 'no-store, no-cache' }, signal: controller.signal
      });
      if (response.ok) {
        const { errcode, openid } = await readJson(response.body, UPSTREAM_LIMIT) ?? {};
        if (errcode === 0 && typeof openid === 'string' && openid.length <= 1024 && openid.trim()) {
          return { openid };
        }
      } else {
        controller.abort();
      }
    } catch {
      // Fetch and parse errors can contain credentials or raw upstream data.
    }
    return { status: 502, error: 'exchange_failed' };
  })();
  try {
    return await Promise.race([deadline, exchange]);
  } finally {
    clearTimeout(timer);
  }
}

function createIdentityHandler({ env = process.env, fetchImpl = globalThis.fetch, timeoutMs = UPSTREAM_TIMEOUT_MS } = {}) {
  const config = readConfig(env);
  if (typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > UPSTREAM_TIMEOUT_MS) {
    throw new Error('Invalid TapTap exchange configuration');
  }
  // Global per process: the proxy is the only peer, and forwarded IP headers are untrusted.
  let windowStart = performance.now();
  let requests = 0;

  return async function handleIdentity(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    function send(status, body) {
      if (res.destroyed) return;
      if (!req.readableEnded && (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0)) {
        res.setHeader('Connection', 'close');
      }
      res.statusCode = status;
      if (body === undefined) return res.end();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(body));
    }

    if (req.url !== ROUTE) return send(404, { error: 'not_found' });
    if (req.headers.origin !== config.origin) return send(403, { error: 'origin_denied' });
    res.setHeader('Access-Control-Allow-Origin', config.origin);

    if (req.method === 'OPTIONS') {
      const headers = req.headers['access-control-request-headers'];
      if (req.headers['access-control-request-method'] !== 'POST' ||
          (headers !== undefined && headers.trim().toLowerCase() !== 'content-type')) {
        return send(403, { error: 'preflight_denied' });
      }
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      return send(204);
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return send(405, { error: 'method_not_allowed' });
    }

    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(req.headers['content-type'] ?? '') ||
        req.headers['content-encoding'] !== undefined) {
      return send(415, { error: 'unsupported_body' });
    }
    if (Number(req.headers['content-length']) > BODY_LIMIT) {
      return send(413, { error: 'body_too_large' });
    }

    let payload;
    try {
      payload = await readJson(req.iterator({ destroyOnReturn: false }), BODY_LIMIT);
    } catch (error) {
      if (error === TOO_LARGE) return send(413, { error: 'body_too_large' });
      return send(400, { error: 'invalid_body' });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        Object.keys(payload).length !== 1 || typeof payload.code !== 'string' ||
        !/^[\x21-\x7e]{1,512}$/.test(payload.code)) {
      return send(400, { error: 'invalid_body' });
    }

    if (res.destroyed) return;
    const now = performance.now();
    if (now - windowStart >= RATE_WINDOW_MS) {
      windowStart = now;
      requests = 0;
    }
    if (requests >= RATE_LIMIT) {
      res.setHeader('Retry-After', String(Math.ceil((RATE_WINDOW_MS - (now - windowStart)) / 1000)));
      return send(429, { error: 'rate_limited' });
    }
    requests++;

    const result = await exchangeCode(config, payload.code, fetchImpl, timeoutMs);
    if (!result.openid) return send(result.status, { error: result.error });
    const accountId = createHmac('sha256', config.accountKey)
      .update('xtzs:taptap:account:v1:').update(JSON.stringify([config.appId, result.openid])).digest('base64url');
    // This marker is not a credential and is not stored or accepted by any endpoint.
    return send(200, { accountId, sessionId: randomUUID(), expiresAt: Date.now() + SESSION_TTL_MS });
  };
}

if (require.main === module) {
  // Start with `node server/taptap-identity.cjs` behind a same-host HTTPS reverse proxy.
  // Supply the four XTZS_TAPTAP_* settings above; use a stable, independently generated account key.
  // Rate-limit at the proxy per client as well, and never log request bodies or upstream URLs.
  try {
    const port = process.env.PORT ?? '3000';
    if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Invalid port');
    const server = createServer({ headersTimeout: 5000, requestTimeout: 10000, connectionsCheckingInterval: 1000 },
      createIdentityHandler());
    server.on('error', () => {
      console.error('TapTap identity server could not listen');
      process.exitCode = 1;
    });
    server.listen(Number(port), '127.0.0.1');
  } catch {
    console.error('Invalid TapTap identity server configuration');
    process.exitCode = 1;
  }
}

module.exports = { createIdentityHandler };
