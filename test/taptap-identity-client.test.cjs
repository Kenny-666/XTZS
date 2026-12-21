'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../taptap-identity-client.js');

const endpoint = 'https://example.invalid/taptap/session';
const result = { accountId:'acct-a', sessionId:'instance-a', expiresAt:1300 };

test('identity exchanges only the login code, coalesces login and forgets expired sessions', async () => {
  let time = 1000, logins = 0;
  const identity = create({ endpoint, now:() => time,
    tap:{ login:({success}) => { logins++; success({code:'disposable-code'}); } },
    fetchImpl:async (url, options) => {
      assert.equal(url, endpoint);
      assert.deepEqual(JSON.parse(options.body), { code:'disposable-code' });
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      return { ok:true, json:async () => result };
    },
  });
  const first = identity.refresh();
  assert.equal(first, identity.refresh());
  assert.deepEqual(await first, { accountId:'acct-a', sessionId:'instance-a' });
  assert.equal(logins, 1);
  time = 1300;
  assert.equal(identity.getVerifiedSession(), null);
});

test('background invalidation rejects late native callbacks and late exchanges', async () => {
  let finishLogin, finishFetch, fetches = 0;
  const identity = create({ endpoint, now:() => 1000,
    tap:{ login:({success}) => { finishLogin = success; } },
    fetchImpl:() => { fetches++; return new Promise(resolve => { finishFetch = resolve; }); },
  });
  const oldLogin = identity.refresh();
  identity.invalidate();
  finishLogin({ code:'old' });
  assert.equal(await oldLogin, null);
  assert.equal(fetches, 0);
  const live = identity.refresh();
  finishLogin({ code:'live' });
  await Promise.resolve();
  identity.invalidate();
  finishFetch({ ok:true, json:async () => result });
  assert.equal(await live, null);
  assert.equal(identity.getVerifiedSession(), null);
});

test('a stalled fetch or response body cannot pin refresh or replace a newer session', async () => {
  for (const stallBody of [false, true]) {
    let finish, signal, calls = 0;
    const identity = create({ endpoint, now:() => 1000, timeoutMs:10,
      tap:{login:({success}) => success({code:'mock'})},
      fetchImpl:(_url, options) => {
        calls++;
        if (calls > 1) return { ok:true, json:async () => result };
        signal = options.signal;
        const stalled = new Promise(resolve => { finish = resolve; });
        return stallBody ? { ok:true, json:() => stalled } : stalled;
      },
    });
    assert.equal(await identity.refresh(), null);
    assert.equal(signal.aborted, true);
    const verified = await identity.refresh();
    assert.deepEqual(verified, { accountId:'acct-a', sessionId:'instance-a' });
    const stale = { ...result, accountId:'acct-stale' };
    finish(stallBody ? stale : { ok:true, json:async () => stale });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(identity.getVerifiedSession(), verified);
  }
});

test('identity fails closed on invalid responses, unsafe URL and native timeout', async () => {
  assert.throws(() => create({ tap:{}, endpoint:'http://example.invalid/taptap/session' }));
  const base = { endpoint, now:() => 1000, timeoutMs:10 };
  const invalid = create({ ...base, tap:{login:({success}) => success({code:'mock'})},
    fetchImpl:async () => ({ok:true,json:async () => ({...result,expiresAt:1_000_000})}),
  });
  assert.equal(await invalid.refresh(), null);
  const timeout = create({ ...base, tap:{login(){}}, fetchImpl:() => assert.fail('unexpected exchange') });
  assert.equal(await timeout.refresh(), null);
});
