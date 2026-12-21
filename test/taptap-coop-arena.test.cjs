'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { create, readInput, readSnapshot } = require('../taptap-coop-arena.js');

const tick = 1 / 30;
const attack = { x: 0, y: 0, attack: true };
const right = { x: 1, y: 0, attack: false };

test('exposes the same API to a classic browser script', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(require.resolve('../taptap-coop-arena.js'), 'utf8'), context);
  const browser = vm.runInContext('XTZSTapCoopArena.create().snapshot()', context);
  assert.deepEqual(readSnapshot(JSON.parse(JSON.stringify(browser))), create().snapshot());
});

test('bounds movement, rejects malformed controls and leaves the other slot independent', () => {
  assert.equal(readInput({ x: '1', y: 0, attack: true }), null);
  assert.equal(readInput({ x: 1, y: Infinity, attack: false }), null);
  assert.equal(readInput({ ...right, attack: 1 }), null);
  const diagonal = readInput({ x: 50, y: -50, attack: true, hp: 1000 });
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-10);
  assert.ok(diagonal.x > 0 && diagonal.y < 0 && diagonal.attack);
  assert.equal('hp' in diagonal, false);
  assert.deepEqual(readInput(readInput({ x: 1, y: 0.1, attack: false })), readInput({ x: 1, y: 0.1, attack: false }));

  const arena = create();
  const initial = arena.snapshot();
  arena.step(NaN, [right, right]);
  arena.step(-1, [right, right]);
  assert.deepEqual(arena.snapshot(), initial);
  arena.step(100000, [null, right]);
  assert.ok(arena.snapshot().tick > 0 && arena.snapshot().tick <= 8);
  assert.deepEqual(arena.snapshot().players[0], initial.players[0]);
  assert.ok(arena.snapshot().players[1].x > initial.players[1].x);
  for (let i = 0; i < 90; i++) arena.step(tick, [null, right]);
  const end = arena.snapshot();
  assert.ok(end.players[1].x > 900 && end.players[1].x <= end.width);
});

test('same controls produce the same simulation across timestep partitions', () => {
  const a = create();
  const b = create();
  const inputs = [{ ...right, y: -0.5 }, attack];
  for (let i = 0; i < 150; i++) {
    a.step(tick * 2, inputs);
    for (let j = 0; j < 4; j++) b.step(tick / 2, inputs);
  }
  assert.deepEqual(a.snapshot(), b.snapshot());
});

test('co-op attacks share enemy health and clear all waves for a shared win', () => {
  const arena = create();
  const solo = create();
  const second = create();
  let both = arena.snapshot();
  assert.ok(both.enemies.every(enemy => enemy.hp > 0));
  const waves = new Set([both.wave]);
  let clearedFirstWave = false;
  for (let i = 0; i < 3600 && both.status === 'playing'; i++) {
    arena.step(tick, [attack, attack]);
    solo.step(tick, [attack]);
    second.step(tick, [null, attack]);
    both = arena.snapshot();
    waves.add(both.wave);
    if (!clearedFirstWave && both.wave === 1 && both.enemies.length === 0) {
      assert.ok(both.nextWave > 0);
      assert.ok(solo.snapshot().enemies.length > 0);
      assert.ok(second.snapshot().enemies.length > 0);
      clearedFirstWave = true;
    }
    assert.ok(Buffer.byteLength(JSON.stringify(both)) < 1024);
    assert.deepEqual(readSnapshot(JSON.parse(JSON.stringify(both))), both);
  }
  assert.ok(clearedFirstWave);
  assert.equal(both.status, 'won');
  assert.equal(waves.size, both.waves);
  assert.deepEqual(both.enemies, []);
  arena.step(0.25, [right, right]);
  assert.deepEqual(arena.snapshot(), both);
  assert.notDeepEqual(solo.snapshot(), both);
});

test('downed player cannot move or attack, and both down ends the shared match', () => {
  const arena = create();
  let state = arena.snapshot();
  while (state.status === 'playing' && state.players.every(player => player.hp > 0) && state.tick < 3600) {
    arena.step(tick, []);
    state = arena.snapshot();
  }
  const index = state.players.findIndex(player => player.hp === 0);
  assert.notEqual(index, -1);
  assert.equal(state.status, 'playing');
  const inputs = [];
  inputs[index] = { ...right, attack: true };
  const down = state.players[index];
  for (let i = 0; i < 3600 && state.status === 'playing'; i++) {
    arena.step(tick, inputs);
    state = arena.snapshot();
    assert.deepEqual(state.players[index], down);
  }
  assert.equal(state.status, 'lost');
  assert.ok(state.players.every(player => player.hp === 0));
  arena.step(0.25, [attack, attack]);
  assert.deepEqual(arena.snapshot(), state);
});

test('snapshot reader rejects malformed versions, tuples, bounds and oversized rosters', () => {
  const arena = create();
  const original = arena.snapshot();
  const decoded = readSnapshot(original);
  decoded.players[0].x = -1;
  original.enemies[0].hp = 999;
  assert.notEqual(arena.snapshot().players[0].x, -1);
  assert.notEqual(arena.snapshot().enemies[0].hp, 999);
  assert.equal(readSnapshot(original), null);
  const snapshot = arena.snapshot();
  assert.equal(readSnapshot({ ...snapshot, v: 2 }), null);
  assert.equal(readSnapshot({ ...snapshot, players: [snapshot.players[0]] }), null);
  assert.equal(readSnapshot({ ...snapshot, enemies: Array(10000).fill(snapshot.enemies[0]) }), null);
  assert.equal(readSnapshot({ ...snapshot, enemies: [snapshot.enemies[0], snapshot.enemies[0]] }), null);
  assert.equal(readSnapshot({ ...snapshot, players: [{ ...snapshot.players[0], y: NaN }, snapshot.players[1]] }), null);
  assert.equal(readSnapshot({ ...snapshot, status: 'won' }), null);
});
