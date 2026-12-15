'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const filename = join(__dirname, '..', '仙途追杀.html');
const html = readFileSync(filename, 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
assert.ok(scripts.length, 'Expected inline scripts in the game HTML');
const markup = html.slice(0, scripts[0].index);
const inlineScripts = scripts.filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs)).map((script) =>
  new vm.Script(script[2], { filename, lineOffset: html.slice(0, script.index).split('\n').length - 1 }));

const noop = () => {};

function element(className = '') {
  const listeners = new Map();
  const classes = new Set(className.split(/\s+/).filter(Boolean));
  const children = [];
  const gradient = { addColorStop: noop };
  const canvas = new Proxy({}, {
    get(target, key) {
      if (key === 'createRadialGradient' || key === 'createLinearGradient') return () => gradient;
      return target[key] ?? noop;
    },
  });
  return {
    children,
    style: {},
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle(name, force = !classes.has(name)) {
        if (force) classes.add(name);
        else classes.delete(name);
        return force;
      },
    },
    set innerHTML(value) { if (value === '') children.length = 0; },
    appendChild(child) { children.push(child); },
    setAttribute: noop,
    focus: noop,
    querySelector: (selector) => children.find((child) => child.tagName === selector.toUpperCase()) ?? null,
    getContext: () => canvas,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    fire(type) {
      assert.ok(listeners.has(type), `Expected a ${type} handler`);
      for (const listener of listeners.get(type)) {
        listener.call(this, { preventDefault: noop, stopPropagation: noop });
      }
    },
  };
}

function loadGame(seed = 12345, search = '') {
  const nodes = new Map();
  for (const [tag] of markup.matchAll(/<[a-z][^<>]*\bid="[^"]+"[^<>]*>/gi)) {
    const [, id] = tag.match(/\sid="([^"]+)"/);
    const classes = tag.match(/\sclass="([^"]*)"/)?.[1];
    nodes.set(id, Object.assign(element(classes), { id }));
  }
  const get = (id) => nodes.get(id) ?? null;
  const deferred = [];
  const math = Object.create(Math);
  math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const context = vm.createContext({
    Math: math,
    URLSearchParams,
    performance,
    location: { search },
    document: {
      getElementById: get,
      createElement: (tag) => Object.assign(element(), { tagName: tag.toUpperCase() }),
      querySelectorAll(selector) {
        assert.equal(selector, '.overlay:not(.hidden)');
        return [...nodes.values()].filter(({ classList }) =>
          classList.contains('overlay') && !classList.contains('hidden'));
      },
      body: { appendChild: (child) => nodes.set(child.id, child) },
      addEventListener: noop,
    },
    innerWidth: 1280,
    innerHeight: 720,
    getComputedStyle: () => ({}),
    addEventListener: noop,
    requestAnimationFrame: noop,
    setInterval: noop,
    setTimeout(fn, ms) { if (!ms) deferred.push(fn); },
  });
  context.window = context;
  for (const script of inlineScripts) script.runInContext(context);

  const dev = context.__dev;
  dev.startRun(seed);
  return {
    ...dev,
    evalGame: (code) => vm.runInContext(code, context),
    stageClear: () => vm.runInContext('stageClear()', context),
    click: (id) => get(id).fire('click'),
    visible(id) {
      const node = get(id);
      return !node.hidden && !node.classList.contains('hidden') && node.style.display !== 'none';
    },
    chooseSkill() {
      const index = dev.cards().findIndex(({ kind }) => kind === 'up' || kind === 'new');
      assert.notEqual(index, -1, 'Expected a skill card');
      const { ref } = dev.cards()[index];
      const before = dev.G.player.weapons[ref] || 0;
      const card = get('cards').children[index];
      card.fire('click');
      assert.equal(dev.G.player.weapons[ref], before + 1);
      return () => {
        card.fire('click');
        assert.equal(dev.G.player.weapons[ref], before + 1, 'A stale card click must not grant a second upgrade');
      };
    },
    flushDeferred() {
      for (const fn of deferred.splice(0)) fn();
    },
  };
}

test('stageClear only settles while playing and heals once per stage', () => {
  const game = loadGame();
  const { G, CFG } = game;
  G.player.hp = 1;
  G.state = 'paused';
  game.stageClear();
  assert.equal(G.state, 'paused');
  assert.equal(G.player.hp, 1);
  assert.equal(game.visible('clearOv'), false);

  G.state = 'playing';
  game.stageClear();
  const healed = Math.min(G.player.maxHp, 1 + G.player.maxHp * CFG.healOnClear);
  assert.equal(G.player.hp, healed);
  assert.equal(G.state, 'clear');
  assert.equal(game.visible('clearOv'), true);

  game.stageClear();
  assert.equal(G.player.hp, healed);
  // Even a stale return to playing must not settle the same stage again.
  G.state = 'playing';
  game.stageClear();
  assert.equal(G.player.hp, healed);
});

test('stage reward can be claimed once, returns to clear, and preserves queued upgrades', () => {
  const game = loadGame();
  const { G } = game;
  game.addXp(G.player.xpNeed + game.xpNeedOf(G.player.level + 1));
  assert.equal(G.pendingLevels, 2);
  G.player.hp = 1;
  game.stageClear();
  const healed = G.player.hp;

  game.click('btnStageAd');
  assert.equal(G.state, 'levelup');
  assert.equal(G.pendingLevels, 2);
  assert.equal(game.visible('levelOv'), true);
  assert.equal(game.visible('clearOv'), false);
  const offer = game.cards();
  game.click('btnStageAd');
  assert.equal(game.cards(), offer, 'A duplicate click must not replace the offer');

  game.chooseSkill();
  game.flushDeferred();
  assert.equal(G.state, 'clear');
  assert.equal(G.pendingLevels, 2);
  assert.equal(G.player.hp, healed);
  assert.equal(game.visible('levelOv'), false);
  assert.equal(game.visible('clearOv'), true);
  assert.equal(game.visible('btnStageAd'), false);
  game.click('btnStageAd');
  assert.equal(G.state, 'clear');
  assert.equal(G.pendingLevels, 2);

  game.click('btnNextStage');
  assert.equal(G.stage, 2);
  assert.equal(G.state, 'playing');
  G.player.hp = 1;
  game.stageClear();
  assert.equal(G.player.hp, healed);
  assert.equal(game.visible('btnStageAd'), true);
  game.click('btnStageAd');
  assert.equal(G.state, 'levelup');
  assert.equal(G.pendingLevels, 2);
});

test('next on the final stage wins without advancing the stage counter', () => {
  const game = loadGame();
  const { G, CFG } = game;
  G.stage = CFG.stageCount;
  game.startStage();
  game.stageClear();

  game.click('btnNextStage');
  assert.equal(G.stage, CFG.stageCount);
  assert.equal(G.state, 'win');
  assert.equal(game.visible('winOv'), true);
});

test('a normal XP upgrade consumes one queued level and returns to play', () => {
  const game = loadGame();
  const { G } = game;
  game.addXp(G.player.xpNeed);
  assert.equal(G.pendingLevels, 1);

  game.click('upBtn');
  assert.equal(G.state, 'levelup');
  assert.equal(G.pendingLevels, 0);
  game.chooseSkill();
  game.flushDeferred();
  assert.equal(G.state, 'playing');
  assert.equal(G.pendingLevels, 0);
  assert.equal(game.visible('levelOv'), false);
  assert.equal(game.visible('clearOv'), false);
});

test('the same seeded run produces the same XP upgrade offer', () => {
  function offer(seed) {
    const game = loadGame(seed);
    game.addXp(game.G.player.xpNeed);
    game.click('upBtn');
    return Array.from(game.cards(), ({ id }) => id);
  }
  const first = offer(42);
  assert.ok(first.length > 0);
  assert.deepEqual(offer(42), first);
  assert.notDeepEqual(offer(43), first);
});


test('breakthrough selected as a stage reward returns to clear without adding XP upgrades', () => {
  const game = loadGame();
  game.G.player.weapons.sword = 5;
  game.stageClear();
  game.click('btnStageAd');
  const index = game.cards().findIndex(card => card.kind === 'break');
  assert.notEqual(index, -1);
  game.pickCard(index);
  assert.ok(game.G.player.br.small.sword);
  assert.equal(game.G.pendingLevels, 0);
  assert.equal(game.G.state, 'clear');
});

test('pause freezes stage time and director, and resuming advances both', () => {
  const game = loadGame();
  game.click('btnPause');
  const director = game.G.dir.sec;
  const clock = game.G.stageTime;
  game.update(0.5);
  assert.equal(game.G.dir.sec, director);
  assert.equal(game.G.stageTime, clock);
  game.click('btnResume');
  game.update(0.25);
  assert.equal(game.G.state, 'playing');
  assert.ok(game.G.dir.sec > director);
  assert.ok(game.G.stageTime > clock);
});

test('first-stage trial is opt-in and does not shorten the next stage', () => {
  const normal = loadGame();
  const trial = loadGame(12345, '?trial=short');
  assert.equal(normal.evalGame('stageSeconds()'), 180);
  assert.equal(trial.evalGame('stageSeconds()'), 105);
  trial.stageClear();
  trial.click('btnNextStage');
  assert.equal(trial.evalGame('stageSeconds()'), 180);
});

test('rounding out a thunder build does not increase sword damage or global cooldown', () => {
  const game = loadGame();
  game.G.player.weapons.thunder = 11;
  game.G.player.br.small.thunder = 'th_fall';
  game.G.player.br.big.thunder = 'th_king';
  game.openLevelUp();
  game.pickCard(game.cards().findIndex(card => card.kind === 'break'));
  assert.equal(game.evalGame("schoolDamage('thunder')"), 1.3);
  assert.equal(game.evalGame("schoolDamage('sword')"), 1);
  assert.equal(game.G.mods.cd, 1);
  assert.equal(game.G.mods.schools.thunder.cd, 0.85);
});

test('the same seed produces the same maps and early encounters even when effects draw random values', () => {
  const a = loadGame(83);
  const b = loadGame(83);
  for (let stage = 1; stage <= a.CFG.stageCount; stage++) {
    a.G.stage = b.G.stage = stage;
    a.startStage();
    for (let i = 0; i < 50; i++) b.evalGame('visualRandom()');
    b.startStage();
    assert.deepEqual(Array.from(a.grid()), Array.from(b.grid()));
    assert.equal(JSON.stringify(a.G.hazards), JSON.stringify(b.G.hazards));
    for (let i = 0; i < 120; i++) {
      a.update(1 / 60);
      b.evalGame('visualRandom()');
      b.update(1 / 60);
    }
    const actors = game => JSON.stringify(game.G.zombies.map(({ id, type, x, y, hp }) => [id, type, x, y, hp]));
    assert.ok(a.G.zombies.length > 0);
    assert.equal(actors(a), actors(b));
  }
});


test('seeded layouts keep the spawn and central altar connected', () => {
  const game = loadGame();
  const { COLS, ROWS, TILE, G } = game;
  for (let seed = 0; seed < 200; seed++) {
    game.startRun(seed);
    const grid = game.grid();
    const tile = (x, y) => Math.floor(y / TILE) * COLS + Math.floor(x / TILE);
    const start = tile(G.player.x, G.player.y), goal = tile(G.altarX, G.altarY);
    assert.equal(grid[start], 1, 'blocked spawn for seed ' + seed);
    const seen = new Uint8Array(COLS * ROWS), queue = [start];
    seen[start] = 1;
    for (let i = 0; i < queue.length && !seen[goal]; i++) {
      const k = queue[i];
      for (const next of [k - COLS, k + COLS, k - 1, k + 1]) {
        if (grid[next] && !seen[next]) { seen[next] = 1; queue.push(next); }
      }
    }
    assert.equal(seen[goal], 1, 'unreachable altar for seed ' + seed);
  }
});


test('guided first-stage sample reaches the altar and awards only once using fixed-step input', () => {
  const game = loadGame(42, '?trial=guided');
  const g = game.G;
  for (let i = 0; i < 60 * 240 && g.state === 'playing'; i++) {
    const p = g.player;
    const x = g.altarX - p.x, y = g.altarY - p.y;
    let dx = x, dy = y;
    if (!g.exitOn) {
      const radius = Math.hypot(x, y) || 1;
      dx = x / 300 - y / radius;
      dy = y / 300 + x / radius;
      for (const z of g.zombies) {
        const ex = p.x - z.x, ey = p.y - z.y;
        const distance = Math.hypot(ex, ey) || 1;
        if (distance >= 200) continue;
        const weight = (200 - distance) / 75;
        dx += ex / distance * weight;
        dy += ey / distance * weight;
      }
    }
    const length = Math.hypot(dx, dy) || 1;
    Object.assign(game.joy, { on:true, dx:dx / length, dy:dy / length });
    game.update(1 / 60);
    if (g.state === 'playing' && g.pendingLevels) {
      game.openUpgrade();
      const cards = game.cards();
      const preferred = cards.findIndex(card => card.ref === 'sword');
      if (cards.length) game.pickCard(preferred < 0 ? 0 : preferred);
    }
  }
  assert.equal(g.state, 'clear');
  assert.equal(g.bossSpawned, true);
  assert.equal(g.exitOn, true);
  game.click('btnStageAd');
  game.pickCard(0);
  assert.equal(g.state, 'clear');
  assert.equal(game.visible('btnStageAd'), false);
});
