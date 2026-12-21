const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createSync } = require('../save-sync.js');

const profile = (revisionId, checkpoint = { stage: 2 }) => ({
  revisionId, savedAt: 10, meta: { cleared: 0 },
  campaign: { runId: 'run', status: checkpoint ? 'checkpoint' : 'reset', checkpoint },
});
const record = (profile, base = null, extra = {}) => ({ profile, base, dirty: true, ...extra });
const entry = fileId => ({ uuid: 'slot', fileId });
const cloud = (fileId, profile) => ({ entry: entry(fileId), raw: JSON.stringify(profile) });
const deferred = () => {
  let complete;
  const promise = new Promise(resolve => { complete = resolve; });
  return { promise, complete };
};

function fixture({ local = null, remote = null, ...options } = {}) {
  let owner = 'owner';
  let safe = true;
  let time = 100_000;
  const backups = [];
  const commits = [];
  const events = [];
  const logs = [];
  const timers = new Map();
  const adapter = {
    async list() { logs.push('list'); return remote ? [remote.entry] : []; },
    async download(entry) { logs.push(['download', entry]); return remote.raw; },
    async upload(target, raw, summary) {
      logs.push(['upload', target, summary]);
      assert.equal(commits.at(-1).attemptedAt, time, 'attempt is persistent before network write');
      remote = { entry: entry('uploaded'), raw };
    },
  };
  const store = {
    load: () => structuredClone(local),
    commit(value) { commits.push(value); local = structuredClone(value); },
    backup(value) { backups.push(structuredClone(value)); },
  };
  const settings = {
    adapter, store, getOwner: () => owner, owner, allowRead: true, allowWrite: true,
    codec: { encode: JSON.stringify, decode: (raw, validate) => validate(JSON.parse(raw)) },
    validateCheckpoint(value) {
      if (value.schemaVersion > 2) throw Object.assign(new Error('upgrade'), { code: 'NEWER_SAVE' });
      return value;
    },
    canApply: () => safe,
    onChange: value => events.push(value),
    now: () => time,
    schedule(fn, delay) { const key = Symbol(); timers.set(key, { fn, at: time + delay }); return key; },
    cancel: key => timers.delete(key),
    ...options,
  };
  return { adapter, store, backups, commits, events, logs, timers, settings,
    sync: createSync(settings),
    set owner(value) { owner = value; },
    set safe(value) { safe = value; },
    get time() { return time; },
    get local() { return local; },
    set local(value) { local = value; },
    set remote(value) { remote = value; },
    advance(ms) { time += ms; },
    fire() {
      for (const [key, timer] of timers) {
        if (timer.at <= time) { timers.delete(key); timer.fn(); }
      }
    },
  };
}

const uploads = f => f.logs.filter(event => event[0] === 'upload');

test('classic scripts see the lexical API; CommonJS exports the same interface', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(require.resolve('../save-sync.js'), 'utf8'), context);
  assert.equal(vm.runInContext('typeof XTZSSaveSync.createSync', context), 'function');
  assert.equal(context.XTZSSaveSync, undefined);
});

test('unknown, duplicate, unreadable and newer cloud never allow an upload', async () => {
  const f = fixture({ local: record(profile('local')) });
  f.adapter.list = async () => { throw new Error('offline'); };
  assert.equal((await f.sync.sync()).status, 'retrying');
  assert.equal(f.sync.getState().remote, undefined);
  assert.equal(f.local.dirty, true);
  f.adapter.list = async () => [entry('a'), entry('b')];
  assert.equal((await f.sync.sync()).status, 'duplicates');
  assert.equal(f.logs.length, 0);
  f.adapter.list = async () => [entry('a')];
  f.remote = { raw: '{' };
  assert.equal((await f.sync.sync()).status, 'unreadable-cloud');
  f.remote = cloud('a', { ...profile('remote'), schemaVersion: 99 });
  assert.equal((await f.sync.sync()).status, 'newer-cloud');
  assert.equal(uploads(f).length, 0);
});

test('only an authoritative empty cloud permits create, and it is confirmed by title-independent revision', async () => {
  const f = fixture({ local: record(profile('local', null)) });
  const state = await f.sync.sync();
  assert.equal(state.status, 'synced');
  assert.equal(state.remote.campaign.status, 'reset');
  assert.deepEqual(f.logs, ['list', ['upload', null, 'XTZS campaign save'],
    'list', ['download', entry('uploaded')]]);
  assert.deepEqual(f.local, record(profile('local', null), entry('uploaded'), {
    dirty: false, attemptedAt: f.time, owner: 'owner',
  }));
});

test('confirmation and identical payload do not replace a local revision or upload', async () => {
  for (const rev of ['local', 'elsewhere']) {
    const f = fixture({ local: record(profile('local')), remote: cloud('cloud', profile(rev)) });
    f.safe = false;
    assert.equal((await f.sync.sync()).status, 'synced');
    assert.equal(f.local.profile.revisionId, 'local');
    assert.equal(f.local.dirty, false);
    assert.deepEqual(f.local.base, entry('cloud'));
    assert.equal(uploads(f).length, 0);
  }
});

test('new cloud snapshots are only applied when safe, including tombstones', async () => {
  const f = fixture({ local: record(profile('local'), entry('old'), { dirty: false }),
    remote: cloud('new', profile('remote', null)) });
  f.safe = false;
  assert.equal((await f.sync.sync()).status, 'deferred');
  assert.equal(f.local.profile.revisionId, 'local');
  f.safe = true;
  assert.equal((await f.sync.changed()).status, 'synced');
  assert.deepEqual(f.local.profile, profile('remote', null));
  assert.deepEqual(f.local.base, entry('new'));
});

test('both conflict choices re-read and back up the entire unchosen branch', async () => {
  for (const choice of ['local', 'cloud']) {
    const local = profile('local', { stage: 3 });
    const remote = profile('remote', null);
    const f = fixture({ local: record(local, entry('old')), remote: cloud('other', remote) });
    assert.equal((await f.sync.sync()).status, 'conflict');
    if (choice === 'cloud') {
      f.safe = false;
      assert.equal((await f.sync.resolve(choice)).status, 'deferred');
      assert.deepEqual(f.backups, []);
      f.safe = true;
    }
    assert.equal((await f.sync.resolve(choice)).status, 'synced');
    assert.deepEqual(f.backups.map(value => value.profile), [choice === 'cloud' ? local : remote]);
    assert.deepEqual(f.local.profile, choice === 'cloud' ? remote : local);
    assert.equal(uploads(f).length, choice === 'cloud' ? 0 : 1);
  }
});

test('changed local or cloud snapshots invalidate even a cooled-down confirmation', async () => {
  const local = record(profile('local', { stage: 3 }), entry('old'), { attemptedAt: 100_000 });
  const f = fixture({ local, remote: cloud('other', profile('remote', null)) });
  assert.equal((await f.sync.sync()).status, 'conflict');
  assert.equal((await f.sync.resolve('local')).status, 'cooldown');
  f.remote = cloud('newer', profile('newer', null));
  f.advance(65_000);
  f.fire();
  let state = await f.sync.sync();
  assert.equal(state.status, 'conflict');
  assert.equal(state.remote.revisionId, 'newer');
  f.local = record(profile('new-local', { stage: 4 }), entry('old'));
  state = await f.sync.resolve('cloud');
  assert.equal(state.status, 'conflict');
  assert.equal(state.local.revisionId, 'new-local');
  assert.equal(uploads(f).length, 0);
  assert.equal(f.backups.length, 0);
});

test('upload in flight is single-flight and a newer save is safely rebased while fighting', async () => {
  const f = fixture({ local: record(profile('one', null), entry('old')),
    remote: cloud('old', profile('previous')) });
  f.safe = false;
  const started = deferred();
  const finish = deferred();
  const upload = f.adapter.upload;
  f.adapter.upload = async (...args) => { started.complete(); await finish.promise; return upload(...args); };
  const flight = f.sync.sync();
  await started.promise;
  assert.equal(f.sync.sync({ manual: true }), flight);
  finish.complete();
  // The newest save may have been constructed before the attempt stamp was recorded.
  f.local = record(profile('two', { stage: 4 }), entry('old'));
  assert.equal((await flight).status, 'cooldown');
  assert.equal(f.local.profile.revisionId, 'two');
  assert.equal(f.local.dirty, true);
  assert.deepEqual(f.local.base, entry('uploaded'));
  assert.equal(uploads(f).length, 1);
});

test('a save racing with the attempt commit is not uploaded using the stale record', async () => {
  const f = fixture({ local: record(profile('old')) });
  const commit = f.store.commit;
  f.store.commit = value => {
    commit({ ...value, profile: profile('new', { stage: 5 }) });
    f.store.commit = commit;
  };
  await f.sync.sync();
  await f.sync.sync();
  assert.equal(f.local.profile.revisionId, 'new');
  assert.equal(uploads(f).length, 0);
});

test('timed-out create is first reconciled on restart, never immediately recreated', async () => {
  const f = fixture({ local: record(profile('local')) });
  const upload = f.adapter.upload;
  f.adapter.upload = async (...args) => { await upload(...args); throw new Error('timeout'); };
  assert.equal((await f.sync.sync()).status, 'retrying');
  f.sync.dispose();
  const restarted = createSync(f.settings);
  assert.equal((await restarted.sync({ manual: true })).status, 'synced');
  assert.equal(uploads(f).length, 1);

  const g = fixture({ local: record(profile('local')) });
  let creates = 0;
  g.adapter.upload = async () => { creates++; throw new Error('timeout'); };
  await g.sync.sync();
  assert.equal(g.local.createUnconfirmed, true);
  g.sync.dispose();
  const empty = createSync(g.settings);
  assert.equal((await empty.sync({ manual: true })).nextAt, g.time + 65_000);
  g.advance(65_000);
  g.fire();
  assert.equal((await empty.sync()).status, 'retrying');
  assert.equal(creates, 1);
  assert.equal(g.local.dirty, true);
  g.remote = cloud('late', g.local.profile);
  assert.equal((await empty.sync({ manual: true })).status, 'synced');
  assert.equal(g.local.createUnconfirmed, undefined);
  assert.equal(creates, 1);
});

test('a cached gameplay commit cannot drop an in-flight create marker from the real store', async () => {
  const codec = require('../save-system.js');
  const data = new Map();
  const store = codec.createStore({ key: 'xtzs-cloud-test', validateCheckpoint: value => value,
    storage: { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) } });
  const cached = record(codec.makeProfile(), null, { owner: 'owner' });
  const attempted = deferred();
  const callback = deferred();
  store.commit(cached);
  let creates = 0;
  const settings = { codec, store, owner: 'owner', getOwner: () => 'owner', allowRead: true, allowWrite: true,
    now: () => now, schedule: () => {}, adapter: {
      list: async () => [],
      async upload() { creates++; attempted.complete(); await callback.promise; throw new Error('timeout'); },
    },
  };
  let now = 100_000;
  const sync = createSync(settings);
  const flight = sync.sync();
  await attempted.promise;
  const newest = codec.makeProfile({ previous: cached.profile });
  store.commit({ ...cached, profile: newest });
  callback.complete();
  assert.equal((await flight).status, 'retrying');
  sync.dispose();
  now += 120_000;
  assert.equal((await createSync(settings).sync()).status, 'retrying');
  assert.equal(store.load().profile.revisionId, newest.revisionId);
  assert.equal(creates, 1);
});

test('a create success callback with an empty listing requires reconciliation, not another create', async () => {
  const f = fixture({ local: record(profile('local')) });
  let creates = 0;
  f.adapter.upload = async () => { creates++; };
  assert.equal((await f.sync.sync()).status, 'retrying');
  assert.equal(f.local.createUnconfirmed, true);
  f.advance(120_000);
  f.fire();
  assert.equal((await f.sync.sync()).status, 'retrying');
  assert.equal(creates, 1);
  f.remote = cloud('existing', profile('other', null));
  assert.equal((await f.sync.sync({ manual: true })).status, 'conflict');
  assert.equal((await f.sync.resolve('cloud')).status, 'synced');
  assert.equal(f.local.createUnconfirmed, undefined);
  assert.equal(creates, 1);
});

test('a local staging failure does not permanently block the first create', async () => {
  const f = fixture({ local: record(profile('local')) });
  const upload = f.adapter.upload;
  f.adapter.upload = async () => { throw Object.assign(new Error('staging failed'), { operation: 'writeFile' }); };
  assert.equal((await f.sync.sync()).status, 'retrying');
  assert.equal(f.local.createUnconfirmed, undefined);
  f.adapter.upload = upload;
  f.advance(65_000);
  assert.equal((await f.sync.sync({ manual: true })).status, 'synced');
  assert.equal(uploads(f).length, 1);
});

test('400001 extends persisted cooling down and manual sync cannot bypass it', async () => {
  const f = fixture({ local: record(profile('local')) });
  f.adapter.upload = async () => {
    f.advance(4_000);
    throw Object.assign(new Error('rate limited'), { code: 400001 });
  };
  assert.equal((await f.sync.sync()).nextAt, 169_000);
  assert.equal(f.local.attemptedAt, 104_000);
  f.sync.dispose();
  f.advance(64_999);
  const restarted = createSync(f.settings);
  assert.equal((await restarted.sync({ manual: true })).nextAt, 169_000);
  f.advance(1);
  f.fire();
  assert.equal((await restarted.sync()).nextAt, 238_000);
});

test('retries are bounded and a mismatched account abandons downloads, timers and callbacks', async () => {
  const f = fixture({ local: record(profile('local')) });
  f.adapter.list = async () => { throw new Error('offline'); };
  for (const delay of [5_000, 15_000, 30_000, 60_000]) {
    assert.equal((await f.sync.sync()).nextAt, f.time + delay);
    f.advance(delay);
    f.fire();
  }
  assert.equal((await f.sync.sync()).status, 'error');
  assert.equal(f.timers.size, 0);

  const g = fixture({ remote: cloud('new', profile('remote')) });
  const started = deferred();
  const download = deferred();
  g.adapter.download = () => { started.complete(); return download.promise; };
  const flight = g.sync.changed();
  await started.promise;
  g.owner = 'other';
  const eventCount = g.events.length;
  download.complete(JSON.stringify(profile('remote')));
  assert.equal((await flight).status, 'disposed');
  assert.equal(g.events.length, eventCount);
  assert.deepEqual(g.commits, []);
  assert.equal(g.timers.size, 0);
});

test('cloud gates require explicit booleans; account mismatch cannot write', async () => {
  const local = record(profile('local'));
  for (const allowRead of [undefined, false, 'true']) {
    const disabled = fixture({ local, allowRead });
    assert.equal((await disabled.sync.sync()).status, 'read-disabled');
    assert.deepEqual(disabled.logs, []);
  }
  for (const allowWrite of [undefined, false, 'true']) {
    const readOnly = fixture({ local, allowWrite });
    assert.equal((await readOnly.sync.sync()).status, 'read-only');
    assert.deepEqual(readOnly.logs, ['list']);
  }
  const mismatch = fixture({ local: { ...local, owner: 'other' } });
  assert.equal((await mismatch.sync.sync()).error.code, 'OWNER_MISMATCH');
  assert.deepEqual(mismatch.logs, []);
});
