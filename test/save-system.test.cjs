const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createStore, encode, decode, makeProfile, newId } = require('../save-system.js');

const key = 'xtzs-test';
function validateCheckpoint(checkpoint) {
  return Number.isInteger(checkpoint.stage) && checkpoint.stage >= 1 && checkpoint.stage <= 20
    ? { stage: checkpoint.stage, cycle: checkpoint.cycle ?? 1 } : null;
}

function record(stage, local = {}) {
  return { profile: makeProfile({ checkpoint: { stage, cycle: 1 }, cleared: 1, now: 42 }),
    base: null, dirty: true, ...local };
}

function fixture() {
  const data = new Map();
  const storage = {
    getItem: name => data.get(name) ?? null,
    setItem: (name, value) => { data.set(name, value); },
  };
  const reopen = () => createStore({ storage, key, validateCheckpoint });
  return { data, storage, reopen, store: reopen() };
}

test('classic scripts expose a lexical XTZSSave without CommonJS or WebCrypto', () => {
  const source = fs.readFileSync(require.resolve('../save-system.js'), 'utf8');
  const makeInFreshContext = () => {
    const context = vm.createContext({});
    vm.runInContext('const random = Math.random; Math.random = () => { throw Error("unexpected random draw"); };', context);
    vm.runInContext(source, context);
    return vm.runInContext('Math.random = random; XTZSSave.makeProfile({ now: 42 })', context);
  };
  const first = makeInFreshContext();
  const second = makeInFreshContext();
  assert.equal(first.gameId, 'xtzs');
  assert.notEqual(first.revisionId, second.revisionId);
  assert.notEqual(first.campaign.runId, second.campaign.runId);
});

test('codec canonicalizes key order, verifies integrity before normalization, and reseals normalized profiles', () => {
  const profile = makeProfile({ checkpoint: { stage: 2, oldField: '舊' }, now: () => 42 });
  const raw = encode(profile);
  assert.equal(raw, encode({ ...profile, campaign: { ...profile.campaign, checkpoint: { oldField: '舊', stage: 2 } } }));
  assert.throws(() => decode(raw.replace('舊', '新'), () => assert.fail('validated corrupted input')), /checksum/);
  const normalized = decode(raw, validateCheckpoint);
  assert.deepEqual(normalized.campaign.checkpoint, { stage: 2, cycle: 1 });
  assert.deepEqual(decode(encode(normalized), validateCheckpoint), normalized);
  assert.throws(() => decode(encode(makeProfile({ checkpoint: { stage: 0 } })), validateCheckpoint), /Invalid checkpoint/);
});

test('profile transitions preserve run identity until reset and preserve meta progress by default', () => {
  const runId = newId();
  const first = makeProfile({ checkpoint: { stage: 1 }, cleared: 2, runId, now: 4 });
  const completed = makeProfile({ previous: first, status: 'completed', now: 4 });
  assert.equal(completed.campaign.runId, runId);
  assert.notEqual(completed.revisionId, first.revisionId);
  assert.deepEqual(decode(encode(completed)), completed);
  const reset = makeProfile({ previous: completed });
  assert.notEqual(reset.campaign.runId, runId);
  assert.equal(reset.meta.cleared, 2);
  assert.throws(() => makeProfile({ checkpoint: { stage: 2 }, status: 'reset' }), /campaign/);
});

test('codec rejects invalid shape, nonfinite input, oversized text and newer schemas', () => {
  assert.throws(() => makeProfile({ cleared: -1 }), /Invalid save profile/);
  assert.throws(() => makeProfile({ checkpoint: { stage: Infinity } }), /unsupported data/);
  assert.throws(() => makeProfile({ checkpoint: { seed: 'x'.repeat(65000), history: 'y'.repeat(2000) } }), /size limit/);
  assert.throws(() => decode(' '.repeat(65537)), /size limit/);
  assert.throws(() => decode('{"schemaVersion":3}'), { code: 'NEWER_SAVE' });
});

test('commits detached records and recovers from a corrupt head or record, but only returns null on absence', () => {
  const { data, reopen, store } = fixture();
  assert.equal(store.load(), null);
  const first = record(2);
  const second = record(3, { base: { uuid: 'cloud-slot', fileId: 'file-2' }, dirty: false, attemptedAt: 0, owner: 'player' });
  store.commit(first);
  store.commit(second);
  assert.deepEqual(reopen().load(), second);
  const head = data.get(`${key}:head`);
  data.set(`${key}:head`, 'broken');
  assert.deepEqual(reopen().load(), second);
  data.set(`${key}:head`, head);
  data.set(`${key}:1`, data.get(`${key}:1`).replace('file-2', 'file-3'));
  assert.deepEqual(reopen().load(), first);
  data.delete(`${key}:0`);
  assert.throws(() => reopen().load(), { code: 'INVALID_SAVE' });
  assert.throws(() => store.commit(first), { code: 'INVALID_SAVE' });
});

test('an unresolved cloud create survives local revisions and a reopened store', () => {
  const { reopen, store } = fixture();
  const pending = record(2, { owner: 'player', attemptedAt: 42, createUnconfirmed: true });
  store.commit(pending, { markUnconfirmedCreate: true });
  assert.deepEqual(reopen().load(), pending);
  const revised = record(3, { owner: 'player' });
  reopen().commit(revised);
  assert.deepEqual(reopen().load(), { ...revised, createUnconfirmed: true });
  assert.throws(() => store.commit({ ...revised, createUnconfirmed: 'true' }), { code: 'INVALID_SAVE' });
  const stale = reopen().load();
  store.commit(revised, { clearUnconfirmedCreate: true });
  store.commit(stale);
  assert.deepEqual(reopen().load(), revised);
});

test('unverified slot or head writes do not publish over an existing valid head', () => {
  const { data, reopen, storage, store } = fixture();
  const first = record(2);
  const second = record(3);
  store.commit(first);
  const head = data.get(`${key}:head`);
  storage.setItem = (name, value) => data.set(name, name.endsWith(':1') ? 'truncated' : value);
  assert.throws(() => store.commit(second), { code: 'SAVE_WRITE_FAILED' });
  assert.equal(data.get(`${key}:head`), head);
  storage.setItem = (name, value) => { if (!name.endsWith(':head')) data.set(name, value); };
  assert.throws(() => store.commit(second), { code: 'SAVE_WRITE_FAILED' });
  assert.deepEqual(reopen().load(), first);
});

test('newer local data blocks both fallback and writes, even in the inactive slot', () => {
  const { data, store } = fixture();
  const first = record(2);
  store.commit(first);
  for (const newer of ['{"schemaVersion":3}', '{"record":{"profile":{"schemaVersion":3}}}']) {
    data.set(`${key}:1`, newer);
    const before = new Map(data);
    assert.throws(() => store.load(), { code: 'NEWER_SAVE' });
    assert.throws(() => store.commit(record(3)), { code: 'NEWER_SAVE' });
    assert.throws(() => store.backup(first), { code: 'NEWER_SAVE' });
    assert.deepEqual(data, before);
  }
});

test('conflict backup is verified and independent of campaign recovery', () => {
  const { data, store } = fixture();
  const first = record(2);
  const conflict = record(8);
  store.backup(conflict);
  assert.equal(store.load(), null);
  store.commit(first);
  assert.deepEqual(store.load(), first);
  assert.deepEqual(JSON.parse(data.get(`${key}:backup`)).record, conflict);
  data.set(`${key}:backup`, '{"schemaVersion":3}');
  assert.throws(() => store.backup(first), { code: 'NEWER_SAVE' });
  assert.deepEqual(store.load(), first);
});
