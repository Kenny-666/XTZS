const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createAdapter } = require('../taptap-cloud-save.js');

const name = 'xtzs_profile_v2';
const entry = { uuid: 'archive-id', fileId: 'file-id' };

function host() {
  const cloud = {
    getArchiveList: ({ success }) => success({ saves: [] }),
    getArchiveData: ({ targetFilePath, success }) => success({ filePath: targetFilePath }),
    createArchive: ({ success }) => success(),
    updateArchive: ({ success }) => success()
  };
  const fs = {
    readFile: ({ success }) => success({ data: '' }),
    writeFile: ({ success }) => success()
  };
  const tap = {
    env: { USER_DATA_PATH: 'tapfile://user' },
    getCloudSaveManager: () => cloud,
    getFileSystemManager: () => fs
  };
  return { tap, cloud, fs };
}

function args({ success, fail, ...options }) {
  assert.equal(typeof success, 'function');
  assert.equal(typeof fail, 'function');
  return options;
}

test('exposes the factory in classic scripts and returns null for unsupported hosts', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(require.resolve('../taptap-cloud-save.js'), 'utf8'), context);
  assert.equal(vm.runInContext('typeof XTZSTapArchive.createAdapter', context), 'function');
  assert.equal(createAdapter(), null);
  let getters = 0;
  const inactiveHost = { getCloudSaveManager: () => { getters++; } };
  assert.equal(createAdapter(inactiveHost, { isActive: () => false }), null);
  assert.equal(getters, 0);
  const { tap, cloud } = host();
  assert.ok(createAdapter(tap)); // unlink is optional
  delete cloud.updateArchive;
  assert.equal(createAdapter(tap), null);
  tap.getCloudSaveManager = () => { throw new Error('unsupported'); };
  assert.equal(createAdapter(tap), null);
});

test('lists matching saves only, preserving duplicates and opaque IDs', async () => {
  const { tap, cloud } = host();
  const adapter = createAdapter(tap);
  assert.deepEqual(await adapter.list(), []);
  cloud.getArchiveList = function (options) {
    assert.equal(this, cloud);
    assert.deepEqual(args(options), {});
    options.success({ saves: [
      { name, ...entry, summary: 'ignored' },
      { name: 'xtzs_profile_v1', uuid: 'other', fileId: 'other-file' },
      { name, ...entry }
    ] });
  };
  assert.deepEqual(await adapter.list(), [entry, entry]);
});

test('rejects ambiguous or malformed lists rather than reporting no saves', async () => {
  const { tap, cloud } = host();
  const adapter = createAdapter(tap);
  for (const response of [undefined, {}, { saves: {} }, { saves: [null] },
    { saves: [{}] }, { saves: [{ name, uuid: 'u' }] },
    { saves: [{ name, uuid: ' ', fileId: 'f' }] }, { saves: [], hasMore: true }]) {
    cloud.getArchiveList = ({ success }) => success(response);
    await assert.rejects(adapter.list(), { code: 'INVALID_RESPONSE' });
  }
});

test('downloads by UUID and file ID then reads the returned path as raw UTF-8', async () => {
  const { tap, cloud, fs } = host();
  const raw = '{"name":"仙途"}\n';
  let target;
  cloud.getArchiveData = (options) => {
    const { archiveUUID, archiveFileId, targetFilePath } = args(options);
    assert.equal(archiveUUID, entry.uuid);
    assert.equal(archiveFileId, entry.fileId);
    assert.match(targetFilePath, /^tapfile:\/\/user\//);
    target = targetFilePath;
    options.success({ filePath: 'tapfile://host/actual' });
  };
  fs.readFile = (options) => {
    assert.deepEqual(args(options), { filePath: 'tapfile://host/actual', encoding: 'utf8' });
    options.success({ data: raw });
  };
  const unlinked = [];
  fs.unlink = ({ filePath }) => unlinked.push(filePath);
  assert.equal(await createAdapter(tap).download(entry), raw);
  assert.deepEqual(unlinked, [target]);
});

test('rejects malformed download responses without reading an unspecified path', async () => {
  const { tap, cloud, fs } = host();
  const adapter = createAdapter(tap);
  const readFile = fs.readFile;
  cloud.getArchiveData = ({ success }) => success({});
  fs.readFile = () => assert.fail('unexpected read');
  await assert.rejects(adapter.download(entry), { code: 'INVALID_RESPONSE' });
  cloud.getArchiveData = ({ targetFilePath, success }) => success({ filePath: targetFilePath });
  fs.readFile = ({ success }) => success({ data: new ArrayBuffer(0) });
  await assert.rejects(adapter.download(entry), { code: 'INVALID_RESPONSE' });
  fs.readFile = readFile;
  assert.equal(await adapter.download(entry), '');
});

test('uploads immutable UTF-8 files at distinct paths and waits for create/update callbacks', async () => {
  const { tap, cloud, fs } = host();
  const staged = new Map();
  const pending = [];
  fs.writeFile = (options) => {
    const { filePath, encoding, data } = args(options);
    assert.match(filePath, /^tapfile:\/\/user\//);
    assert.equal(encoding, 'utf8');
    assert.equal(staged.has(filePath), false);
    staged.set(filePath, data);
    options.success();
  };
  fs.unlink = ({ filePath }) => {
    staged.delete(filePath);
    throw new Error('best effort');
  };
  cloud.createArchive = (options) => pending.push(options);
  cloud.updateArchive = (options) => pending.push(options);
  const adapter = createAdapter(tap);
  const create = adapter.upload(null, '第一份');
  const mutable = { ...entry };
  const update = adapter.upload(mutable, '第二份', 'Second save');
  mutable.uuid = 'changed';
  await Promise.resolve();
  assert.equal(pending.length, 2);
  const [first, second] = pending;
  assert.deepEqual(args(first), {
    archiveMetaData: { name, summary: name }, archiveFilePath: first.archiveFilePath
  });
  assert.deepEqual(args(second), {
    archiveUUID: entry.uuid, archiveMetaData: { name, summary: 'Second save' },
    archiveFilePath: second.archiveFilePath
  });
  assert.equal(staged.get(first.archiveFilePath), '第一份');
  assert.equal(staged.get(second.archiveFilePath), '第二份');
  second.success({ uuid: 'unused', fileId: 'unused' });
  assert.equal(await update, undefined);
  assert.equal(staged.has(first.archiveFilePath), true);
  first.success();
  assert.equal(await create, undefined);
  assert.equal(staged.size, 0);
});

test('normalizes numeric and string SDK error codes and handles synchronous throws', async () => {
  const { tap, cloud, fs } = host();
  const adapter = createAdapter(tap);
  let unlinks = 0;
  fs.unlink = () => { unlinks++; };
  for (const failure of [{ errno: 400001, errMsg: 'limited' }, { errCode: '400001' }, '400001']) {
    cloud.createArchive = ({ fail }) => fail(failure);
    await assert.rejects(adapter.upload(null, '{}'), { code: '400001', operation: 'createArchive' });
  }
  assert.equal(unlinks, 3);
  cloud.getArchiveList = () => { throw new Error('bridge unavailable'); };
  await assert.rejects(adapter.list(), /bridge unavailable/);
});

test('does not unlink a timed-out upload until its late callback', async () => {
  const { tap, cloud, fs } = host();
  let pending;
  const unlinked = [];
  fs.unlink = ({ filePath }) => unlinked.push(filePath);
  cloud.createArchive = (options) => { pending = options; };
  await assert.rejects(createAdapter(tap, { timeoutMs: 5 }).upload(null, '{}'), {
    code: 'TIMEOUT', operation: 'createArchive'
  });
  assert.deepEqual(unlinked, []);
  pending.success();
  pending.fail('late duplicate');
  assert.deepEqual(unlinked, [pending.archiveFilePath]);
});

test('an account change during staging prevents update and list dispatch', async () => {
  const { tap, cloud, fs } = host();
  let active = true;
  let staged;
  const calls = [];
  fs.writeFile = (options) => { staged = options; };
  fs.unlink = () => calls.push('unlink');
  cloud.updateArchive = () => calls.push('update');
  cloud.getArchiveList = () => calls.push('list');
  const adapter = createAdapter(tap, { isActive: () => active, timeoutMs: 20 });
  const upload = adapter.upload(entry, '{}');
  active = false;
  staged.success();
  await assert.rejects(upload, { code: 'INACTIVE', operation: 'updateArchive' });
  await assert.rejects(adapter.list(), { code: 'INACTIVE', operation: 'getArchiveList' });
  assert.deepEqual(calls, []);
});

test('an upload callback after an account change does not dispatch unlink', async () => {
  const { tap, cloud, fs } = host();
  let active = true;
  let pending;
  const unlinked = [];
  cloud.createArchive = (options) => { pending = options; };
  fs.unlink = ({ filePath }) => unlinked.push(filePath);
  const upload = createAdapter(tap, { isActive: () => active }).upload(null, '{}');
  await Promise.resolve();
  active = false;
  pending.success();
  await upload;
  assert.deepEqual(unlinked, []);
});

test('an account change during download prevents the subsequent native read', async () => {
  const { tap, cloud, fs } = host();
  let active = true;
  let pending;
  const calls = [];
  cloud.getArchiveData = (options) => { pending = options; };
  fs.readFile = () => calls.push('read');
  const adapter = createAdapter(tap, { isActive: () => active, timeoutMs: 20 });
  const download = adapter.download(entry);
  active = false;
  pending.success({ filePath: pending.targetFilePath });
  await assert.rejects(download, { code: 'INACTIVE', operation: 'readFile' });
  assert.deepEqual(calls, []);
});

test('a late write callback cannot start an upload after timing out', async () => {
  const { tap, cloud, fs } = host();
  let pending;
  const unlinked = [];
  fs.writeFile = (options) => { pending = options; };
  fs.unlink = ({ filePath }) => unlinked.push(filePath);
  cloud.createArchive = () => assert.fail('unexpected upload');
  await assert.rejects(createAdapter(tap, { timeoutMs: 5 }).upload(null, '{}'), {
    code: 'TIMEOUT', operation: 'writeFile'
  });
  assert.deepEqual(unlinked, []);
  pending.success();
  assert.deepEqual(unlinked, [pending.filePath]);
});
