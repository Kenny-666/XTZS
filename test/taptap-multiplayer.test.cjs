const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../taptap-multiplayer.js');
const { makeEmbeddedHtml } = require('../build-h5.cjs');
const fs = require('node:fs');
const path = require('node:path');

function harness(playerId = 'host') {
  const calls = [];
  let events, time = 0;
  const info = { id:'room_1', ownerId:'host', type:'xtzs-duo-v5', players:[{ id:'host' }] };
  const battle = {
    registerListener(listener) { calls.push('register'); events = listener; },
    unregisterListener(listener) { assert.equal(listener, events); calls.push('unregister'); },
    connect({ success }) { calls.push('connect'); success({ playerId }); },
    createRoom({ data, success }) { calls.push(['create', data]); success({ roomInfo:info }); },
    joinRoom({ data, success }) { calls.push(['join', data]); success({ roomInfo:{ ...info, players:[...info.players, { id:playerId }] } }); },
    sendCustomMessage({ data, success }) { calls.push(['send', data]); success(); },
    leaveRoom({ success }) { calls.push('leave'); success(); },
    disconnect({ success }) { calls.push('disconnect'); success(); },
  };
  const tap = { login({ success }) { calls.push('login'); success({ code:'fixture' }); }, getOnlineBattleManager:() => battle };
  const room = [], messages = [], closed = [];
  const client = create({ tap, now:() => time, onRoom:v => room.push(v), onMessage:v => messages.push(v), onClosed:v => closed.push(v) });
  return { client, tap, battle, info, room, messages, closed, calls, events:() => events, advance:ms => { time += ms; } };
}

test('registers before connecting, tracks player entering, filters messages and throttles broadcasts', async () => {
  const h = harness();
  await h.client.open();
  assert.deepEqual(h.calls.slice(0,3), ['login','register','connect']);
  assert.equal(h.calls[3][1].roomCfg.maxPlayerCount, 2);
  assert.equal(h.client.send('state', 1, {}), false);
  const listener = h.events();
  listener.onPlayerEntered({ roomId:'room_1', playerInfo:{ id:'guest' } });
  assert.deepEqual(h.room.at(-1).players, ['host','guest']);
  assert.equal(h.room.at(-1).host, true);
  const msg = { v:1, room:'room_1', kind:'input', seq:1, data:{ x:1 } };
  listener.onCustomMessageReceived({ playerId:'stranger', msg:JSON.stringify(msg) });
  listener.onCustomMessageReceived({ playerId:'host', message:msg });
  listener.onCustomMessageReceived({ playerId:'guest', message:{ ...msg, room:'old' } });
  listener.onCustomMessageReceived({ playerId:'guest', msg:'坏'.repeat(800) });
  listener.onCustomMessageReceived({ playerId:'guest', msg:JSON.stringify(msg) });
  listener.onCustomMessageReceived({ playerId:'guest', message:msg });
  assert.deepEqual(h.messages, [msg,msg]);
  assert.equal(h.client.canSend(), true);
  assert.equal(h.client.fits('state', 1, '坏'.repeat(800)), false);
  const packet = { text:'a'.repeat(700), motion:{ t:10, p:[[200,100,1],[240,100,-1]], e:[] }, combat:'' };
  const remaining = h.client.remaining('state', 1, packet);
  packet.combat = '战'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  assert.equal(h.client.fits('state', 1, packet), true);
  assert.equal(h.client.fits('state', 1, { ...packet, combat:packet.combat + 'x' }), false);
  assert.equal(h.client.send('state', 1, {}), true);
  assert.equal(h.client.canSend(), false);
  assert.equal(h.client.send('state', 2, {}), false);
  await new Promise(setImmediate);
  h.advance(150);
  assert.throws(() => h.client.send('state', 2, '坏'.repeat(800)), /2048/);
  assert.equal(h.client.send('state', 2, {}), true);
  listener.onPlayerOffline({ playerId:'guest' });
  await h.client.close();
  assert.equal(h.closed.length, 1);
  assert.deepEqual(h.calls.slice(-3), ['unregister','leave','disconnect']);
  listener.onDisconnected({ code:400 });
  assert.equal(h.closed.length, 1);
});

test('guest joins by room id; wrong-mode rooms are rejected and released', async () => {
  const h = harness('guest');
  await h.client.open('room_1');
  assert.deepEqual(h.calls[3], ['join', { roomId:'room_1' }]);
  assert.equal(h.room.at(-1).host, false);
  await h.client.close();
  h.info.type = 'xtzs-duo-v1';
  await assert.rejects(h.client.open('room_1'), /不是当前版本/);
  assert.deepEqual(h.calls.slice(-3), ['unregister','leave','disconnect']);
});

test('exit during login prevents a late native connection', async () => {
  const h = harness();
  let login;
  h.tap.login = options => { login = options; };
  const opening = h.client.open();
  const closing = h.client.close();
  login.success({ code:'late' });
  await assert.rejects(opening, /取消/);
  await closing;
  assert.deepEqual(h.calls, []);
});

test('default H5 keeps both features off; co-op and cloud release flags are independent', () => {
  const src = fs.readFileSync(path.join(__dirname,'..','仙途追杀.html'),'utf8');
  const defaults = makeEmbeddedHtml(src);
  assert.match(defaults, /const embeddedH5 = true;/);
  assert.match(defaults, /const coopRelease = false;/);
  assert.match(defaults, /const cloudSaveRelease = null;/);
  const coop = makeEmbeddedHtml(src, undefined, { coop:true });
  assert.match(coop, /const coopRelease = true;/);
  assert.match(coop, /const cloudSaveRelease = null;/);
  for (const write of [false, true]) {
    const cloud = makeEmbeddedHtml(src, JSON.stringify({ read:true, write }));
    assert.match(cloud, /const coopRelease = false;/);
    assert.ok(cloud.includes(`"write":${write}`));
  }
});
