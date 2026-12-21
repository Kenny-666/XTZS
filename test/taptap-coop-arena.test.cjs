'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const arena = require('../taptap-coop-arena.js');

const state = () => ({ init:{ seed:'同一张地图', paths:['sword','frost'] }, state:{ state:'playing',
  players:[{ hp:100, x:264, weapons:{ sword:1, frost:1 } }, { hp:100, x:264, weapons:{ frost:1, sword:1 } }],
  grid:Array.from({ length:4960 }, (_, i) => i % 7 ? 1 : 0),
  zombies:Array.from({ length:80 }, (_, id) => ({ id, x:1500 + id, y:1200, hp:100 })),
  swordTrial:{ nodes:[{ name:'回春', progress:0 }], chosen:null }, time:0,
} });

test('browser and Node use the same bounded full-trial codec', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(require.resolve('../taptap-coop-arena.js'), 'utf8'), context);
  const original = state();
  context.state = original;
  const encoded = vm.runInContext('XTZSTapCoopArena.pack(state)', context);
  assert.equal(encoded, arena.pack(original));
  assert.deepEqual(arena.unpack(encoded), original);
  assert.ok(encoded.length < JSON.stringify(original).length / 2);
  assert.equal(arena.unpack('@@@@'), null);
  assert.equal(arena.unpack('AAA='), null);
  assert.throws(() => arena.pack('x'.repeat(2 * 1024 * 1024)), /过大/);
});

test('movement is normalized and rejects malformed remote inputs', () => {
  assert.equal(arena.readInput({ x:'1', y:0 }), null);
  assert.equal(arena.readInput({ x:1, y:Infinity }), null);
  assert.equal(arena.readInput(null), null);
  assert.deepEqual(arena.readInput({ x:1, y:0, hp:1000 }), { x:1, y:0 });
  const diagonal = arena.readInput({ x:50, y:-50 });
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-10);
});

test('fragments tolerate loss, repeats and reordering, and apply only complete states', () => {
  const sender = arena.createSender(), applied = [];
  const receiver = arena.createReceiver(value => { applied.push(value); });
  const original = state(), fragments = [];
  let packet = sender.next(original);
  for (let i = 0; i < packet.total; i++) {
    packet = sender.next(original); fragments.push(packet); sender.sent();
    assert.ok(Buffer.byteLength(JSON.stringify({ v:1, room:'x'.repeat(128), kind:'state', seq:123, data:packet })) <= 2048);
  }
  assert.ok(fragments.length > 1);
  for (const fragment of fragments.slice(1).reverse()) assert.equal(receiver.receive(fragment), true);
  assert.equal(receiver.receive(fragments.at(-1)), true);
  assert.equal(applied.length, 0);
  assert.equal(receiver.receive(fragments[0]), true);
  assert.deepEqual(applied, [original]);
  assert.equal(receiver.acknowledged, packet.id);
  assert.equal(receiver.receive(fragments[0]), true);
  assert.equal(applied.length, 1);
  sender.acknowledge(receiver.acknowledged);
  const moved = state(); moved.state.players[1].x += 10; moved.state.time = 1;
  const delta = sender.next(moved, 3);
  assert.equal(delta.total, 1);
  assert.equal(delta.commandAck, 3);
  assert.equal(receiver.receive(delta), true);
  assert.deepEqual(applied.at(-1), moved);
  assert.equal(receiver.receive({ ...delta, id:delta.id + 1, base:0 }), false);

  sender.acknowledge(receiver.acknowledged);
  moved.state.zombies = Array.from({ length:120 }, (_, id) => ({ id, x:id * 17, y:id * 31, hp:137 - id }));
  let battle = sender.next(moved);
  assert.ok(battle.total > 1);
  const total = battle.total;
  assert.equal(receiver.receive({ ...battle, text:'a'.repeat(701) }), false, 'live fragments reserve room for combat');
  for (let i = 0; i < total; i++) {
    battle = sender.next(moved);
    assert.ok(battle.text.length <= 700);
    assert.equal(receiver.receive(battle), true);
    sender.sent();
  }
  assert.deepEqual(applied.at(-1), moved);
});

test('pending snapshots cannot change before acknowledgement; receiver rejects invalid complete states', () => {
  const sender = arena.createSender(), original = state();
  const first = sender.next(original);
  const changed = state(); changed.state.players[0].hp = 0;
  let captures = 0;
  const capture = () => { captures++; return changed; };
  assert.deepEqual(sender.next(capture), first);
  assert.equal(captures, 0, 'a pending fragmented snapshot should not recapture the world');
  sender.acknowledge(999);
  assert.deepEqual(sender.next(changed), first);
  const receiver = arena.createReceiver(() => false);
  const small = arena.createSender().next({ state:'playing' });
  assert.equal(receiver.receive(small), false);
  assert.equal(receiver.acknowledged, 0);
  assert.equal(receiver.receive({ ...small, total:99999 }), false);
  assert.equal(receiver.receive({ ...small, part:-1 }), false);
});

test('render snapshots round subpixel noise without mutating authoritative combat values', () => {
  const sender = arena.createSender(), applied = [];
  const receiver = arena.createReceiver(value => { applied.push(value); });
  const original = { players:[{ x:284.123456789, hp:199.987654321 }], tick:123 };
  const packet = sender.next(original);
  assert.equal(receiver.receive(packet), true);
  assert.deepEqual(applied[0], { players:[{ x:284.123, hp:199.988 }], tick:123 });
  assert.equal(original.players[0].hp, 199.987654321);
  sender.acknowledge(receiver.acknowledged);
  original.players[0].x += 0.000001;
  assert.equal(arena.unpack(sender.next(original).text).changes.length, 0);
});

test('delta patches preserve removals and refuse unsafe paths or missing parents', () => {
  const before = { players:[{ x:1, weapons:{ sword:1 } }], transient:{ x:2 } };
  const after = { players:[{ x:2, weapons:{ frost:1 } }] };
  assert.deepEqual(arena.patch(before, arena.diff(before, after)), after);
  assert.deepEqual(before.players[0].weapons, { sword:1 });
  assert.equal(arena.patch(before, [[['__proto__','polluted'], true]]), null);
  assert.equal(arena.patch(before, [[['missing','x'], 2]]), null);
  assert.equal(arena.patch(before, [[[], undefined]]), undefined);
  assert.equal({}.polluted, undefined);
});
