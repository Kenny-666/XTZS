const assert = require('node:assert/strict');
const { createServer, request } = require('node:http');
const { test } = require('node:test');
const { createIdentityHandler } = require('../server/taptap-identity.cjs');

const origin = 'https://game.example.test';
const env = {
  XTZS_TAPTAP_ORIGIN: origin,
  XTZS_TAPTAP_MINIAPP_ID: 'synthetic-app',
  XTZS_TAPTAP_MINIAPP_SECRET: 'synthetic-app-secret',
  XTZS_TAPTAP_ACCOUNT_KEY: 'synthetic-independent-account-key'
};
const code = 'synthetic-+/=&?code';
const openid = 'synthetic-openid';
const sessionKey = 'synthetic-session-key';
const preventNetwork = () => assert.fail('Unexpected TapTap exchange');

async function serve(t, options = {}) {
  const server = createServer(createIdentityHandler({ env, fetchImpl: preventNetwork, ...options }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  return ({ method = 'POST', path = '/taptap/session', headers, body = JSON.stringify({ code }) } = {}) =>
    new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, agent: false,
        headers: { Origin: origin, 'Content-Type': 'application/json', ...headers } }, res => {
        res.setEncoding('utf8');
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text,
          json: text ? JSON.parse(text) : undefined }));
      });
      req.setTimeout(3000, () => req.destroy(new Error('Local test request timed out')));
      req.on('error', reject);
      if (Array.isArray(body)) {
        for (const chunk of body) req.write(chunk);
        req.end();
      } else {
        req.end(body);
      }
    });
}

function assertPrivate({ text }) {
  for (const value of [code, openid, sessionKey, env.XTZS_TAPTAP_MINIAPP_SECRET, env.XTZS_TAPTAP_ACCOUNT_KEY]) {
    assert.ok(!text.includes(value));
  }
}

function upstreamSuccess(id = openid) {
  return Response.json({ errcode: 0, openid: id, session_key: sessionKey });
}

test('exchanges with the CN endpoint and returns stable app-scoped pseudonyms and fresh markers', async t => {
  const calls = [];
  const send = await serve(t, { fetchImpl(url, options) {
    calls.push({ url, options });
    return upstreamSuccess(url.searchParams.get('js_code') === code ? openid : 'other-openid');
  } });
  const start = Date.now();
  const first = await send();
  const end = Date.now();
  assert.equal(first.status, 200);
  assert.equal(first.headers['access-control-allow-origin'], origin);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal(first.headers.vary, 'Origin');
  assert.equal(first.headers['set-cookie'], undefined);
  assert.deepEqual(Object.keys(first.json).sort(), ['accountId', 'expiresAt', 'sessionId']);
  assert.match(first.json.accountId, /^[A-Za-z0-9_-]{43}$/);
  assert.match(first.json.sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(Number.isInteger(first.json.expiresAt) && first.json.expiresAt > start && first.json.expiresAt <= end + 300000);
  assertPrivate(first);
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(`${url.origin}${url.pathname}`, 'https://cloud-miniapp.tapapis.cn/auth/v1/jscode2session');
  assert.deepEqual([...url.searchParams], [
    ['appid', env.XTZS_TAPTAP_MINIAPP_ID], ['secret', env.XTZS_TAPTAP_MINIAPP_SECRET],
    ['js_code', code], ['grant_type', 'authorization_code']
  ]);
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store');
  assert.match(new Headers(options.headers).get('cache-control'), /\bno-store\b/);

  const [again, otherUser, otherApp, rotatedMiniAppSecret] = await Promise.all([
    send(), send({ body: JSON.stringify({ code: 'different-code' }) }),
    serve(t, { env: { ...env, XTZS_TAPTAP_MINIAPP_ID: 'other-app' }, fetchImpl: () => upstreamSuccess() }).then(send => send()),
    serve(t, { env: { ...env, XTZS_TAPTAP_MINIAPP_SECRET: 'rotated-secret' }, fetchImpl: () => upstreamSuccess() }).then(send => send())
  ]);
  for (const result of [again, otherUser, otherApp, rotatedMiniAppSecret]) assert.equal(result.status, 200);
  assert.equal(again.json.accountId, first.json.accountId);
  assert.notEqual(again.json.sessionId, first.json.sessionId);
  assert.notEqual(otherUser.json.accountId, first.json.accountId);
  assert.notEqual(otherApp.json.accountId, first.json.accountId);
  assert.equal(rotatedMiniAppSecret.json.accountId, first.json.accountId);
});

test('rejects invalid configuration without reporting configuration values', () => {
  const sharedSecret = 'synthetic-reused-secret-at-least-32-bytes';
  for (const overrides of [
    { XTZS_TAPTAP_MINIAPP_ID: '' }, { XTZS_TAPTAP_MINIAPP_SECRET: undefined },
    { XTZS_TAPTAP_ACCOUNT_KEY: 'short' },
    { XTZS_TAPTAP_MINIAPP_SECRET: sharedSecret, XTZS_TAPTAP_ACCOUNT_KEY: sharedSecret },
    ...['http://game.example.test', `${origin}/`, `${origin}/path`, '*', 'not an origin',
      'https://user@game.example.test'].map(XTZS_TAPTAP_ORIGIN => ({ XTZS_TAPTAP_ORIGIN }))
  ]) {
    assert.throws(() => createIdentityHandler({ env: { ...env, ...overrides } }),
      { message: 'Invalid TapTap identity configuration' });
  }
});

test('restricts routing and preflight to the exact configured HTTPS origin', async t => {
  const send = await serve(t);
  for (const headers of [{ Origin: 'null' }, { Origin: `${origin}.other.test` }, { Origin: '' }]) {
    const result = await send({ headers });
    assert.equal(result.status, 403);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
  }
  const preflight = await send({ method: 'OPTIONS', body: null, headers: {
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type'
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], origin);
  assert.equal(preflight.headers['access-control-allow-methods'], 'POST');
  assert.equal(preflight.headers['access-control-allow-headers'], 'Content-Type');
  assert.equal(preflight.headers['access-control-allow-credentials'], undefined);
  assert.equal((await send({ method: 'OPTIONS', body: null, headers: {
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization'
  } })).status, 403);
  assert.equal((await send({ path: '/taptap/session?code=synthetic', body: null })).status, 404);
  const get = await send({ method: 'GET', body: null });
  assert.equal(get.status, 405);
  assert.equal(get.headers.allow, 'POST, OPTIONS');
});

test('rejects malformed, unsupported, and oversized request bodies before exchange', async t => {
  let exchanges = 0;
  const send = await serve(t, { fetchImpl() { exchanges++; return upstreamSuccess(); } });
  for (const body of [null, '{', '[]', '{"unrelated":1}', '{"code":123}', '{"code":""}',
    '{"code":"spaces not accepted"}', '{"code":"trailing\\n"}', '{"code":"ok","extra":true}',
    JSON.stringify({ code: 'a'.repeat(513) }), Buffer.from([0x22, 0xff, 0x22])]) {
    const result = await send({ body });
    assert.equal(result.status, 400);
    assert.deepEqual(result.json, { error: 'invalid_body' });
  }
  for (const headers of [{ 'Content-Type': 'text/plain' }, { 'Content-Encoding': 'gzip' }]) {
    assert.equal((await send({ headers })).status, 415);
  }
  const body = ' '.repeat(5000);
  assert.equal((await send({ headers: { 'Content-Length': body.length }, body })).status, 413);
  assert.equal((await send({ body: [body.slice(0, 3000), body.slice(3000)] })).status, 413);
  assert.equal(exchanges, 0);
});

test('does not echo upstream errors, malformed responses, or redirects', async t => {
  const results = [() => { throw Error(`sensitive ${code} ${env.XTZS_TAPTAP_MINIAPP_SECRET}`); },
    () => new Response(sessionKey, { status: 302, headers: { Location: 'https://example.test' } }),
    () => Response.json({ errcode: 1, openid, errmsg: code }),
    () => Response.json({ errcode: 0, session_key: sessionKey }),
    () => new Response(`{broken ${sessionKey}`),
    () => new Response(' '.repeat(17 * 1024))];
  const send = await serve(t, { fetchImpl: () => results.shift()() });
  while (results.length) {
    const result = await send();
    assert.equal(result.status, 502);
    assert.deepEqual(result.json, { error: 'exchange_failed' });
    assertPrivate(result);
  }
});

test('times out and aborts a stalled upstream response body', async t => {
  let signal;
  const send = await serve(t, { timeoutMs: 25, fetchImpl(_url, options) {
    signal = options.signal;
    return new Response(new ReadableStream({ start(controller) {
      signal.addEventListener('abort', () => controller.error(new Error(sessionKey)), { once: true });
    } }));
  } });
  const result = await send();
  assert.equal(result.status, 504);
  assert.deepEqual(result.json, { error: 'exchange_timeout' });
  assert.equal(signal.aborted, true);
  assertPrivate(result);
});

test('bounds exchange attempts globally rather than trusting forwarded IPs', async t => {
  let exchanges = 0;
  const send = await serve(t, { fetchImpl() { exchanges++; return upstreamSuccess(); } });
  assert.equal((await send({ body: '{}' })).status, 400);
  assert.equal((await send({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  for (let i = 1; i <= 60; i++) {
    assert.equal((await send({ headers: { 'X-Forwarded-For': `192.0.2.${i}` } })).status, 200);
  }
  const throttled = await send({ headers: { 'X-Forwarded-For': '198.51.100.1' } });
  assert.equal(throttled.status, 429);
  assert.ok(Number(throttled.headers['retry-after']) > 0);
  assert.equal(exchanges, 60);
});
