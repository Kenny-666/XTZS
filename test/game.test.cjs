'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeEmbeddedHtml } = require('../build-h5.cjs');

const filename = join(__dirname, '..', '仙途追杀.html');
const html = readFileSync(filename, 'utf8');
function compileHtml(source) {
  const scripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.ok(scripts.length, 'Expected inline scripts in the game HTML');
  return {
    markup: source.slice(0, scripts[0].index),
    inlineScripts: scripts.filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs)).map(script =>
      new vm.Script(script[2], { filename, lineOffset: source.slice(0, script.index).split('\n').length - 1 })),
  };
}
const desktop = compileHtml(html);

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
    set innerHTML(value) {
      if (value === '') children.length = 0;
      else if (value.includes('data-role="room-line"')) {
        for (const [, tag, role] of value.matchAll(/<(\w+)\b[^>]*?\bdata-role="([\w-]+)"[^>]*>/g)) {
          children.push(Object.assign(element(), { tagName:tag.toUpperCase(), role }));
        }
        if (/<canvas\b/i.test(value)) children.push(Object.assign(element(), { tagName:'CANVAS' }));
      }
    },
    appendChild(child) { children.push(child); },
    setAttribute: noop,
    focus: noop,
    querySelector: (selector) => children.find((child) => selector.startsWith('[data-role=')
      ? selector === `[data-role="${child.role}"]` : child.tagName === selector.toUpperCase()) ?? null,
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

function loadGame(seed = 12345, search = '?campaign=1', storage, start = true, {
  markup, inlineScripts, documentElement = element(), globals = {}, realTimers = false,
} = desktop) {
  if (!/[?&]talk=/.test(search)) search += (search.includes('?') ? '&' : '?') + 'talk=0';
  /* v0.70：无尽试炼默认放行，锁门用例自己传 locked=1 验证 */
  if (!/[?&]locked=/.test(search)) search += '&unlock=1';
  const nodes = new Map();
  for (const [tag] of markup.matchAll(/<[a-z][^<>]*\bid="[^"]+"[^<>]*>/gi)) {
    const [, id] = tag.match(/\sid="([^"]+)"/);
    const classes = tag.match(/\sclass="([^"]*)"/)?.[1];
    nodes.set(id, Object.assign(element(classes), { id }));
  }
  const get = (id) => nodes.get(id) ?? null;
  const deferred = [];
  let visibilityChange;
  const math = Object.create(Math);
  math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const context = vm.createContext({
    Math: math,
    localStorage: storage,
    URLSearchParams,
    performance,
    location: { search },
    document: {
      documentElement,
      getElementById: get,
      createElement: (tag) => Object.assign(element(), { tagName: tag.toUpperCase() }),
      querySelectorAll(selector) {
        assert.equal(selector, '.overlay:not(.hidden)');
        return [...nodes.values()].filter(({ classList }) =>
          classList.contains('overlay') && !classList.contains('hidden'));
      },
      head: element(),
      body: { appendChild: (child) => nodes.set(child.id, child) },
      addEventListener(type, fn) { if (type === 'visibilitychange') visibilityChange = fn; },
    },
    innerWidth: 1280,
    innerHeight: 720,
    getComputedStyle: () => ({}),
    addEventListener: noop,
    requestAnimationFrame: noop,
    setInterval: noop,
    setTimeout: realTimers ? setTimeout : (fn, ms) => { if (!ms) deferred.push(fn); },
    clearTimeout: realTimers ? clearTimeout : noop,
    crypto: globalThis.crypto,
    ...globals,
  });
  context.window = context;
  for (const script of inlineScripts) script.runInContext(context);

  const dev = context.__dev;
  if(start) dev.startRun(seed);
  /* v0.93：难度只影响修为，用例里的数值断言按困难档（×1.0）为准 */
  vm.runInContext("if(typeof G!=='undefined'&&G) G.diff='hard';", context);
  return {
    ...dev,
    setHidden(value) { context.document.hidden = value; visibilityChange(); },
    evalGame: (code) => vm.runInContext(code, context),
    stageClear: () => vm.runInContext('stageClear()', context),
    click(id, childIndex) {
      const node = get(id);
      (childIndex === undefined ? node : node.children[childIndex]).fire('click');
    },
    visible(id) {
      const node = get(id);
      return !node.hidden && !node.classList.contains('hidden') && !node.classList.contains('hide') && node.style.display !== 'none';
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

test('two embedded H5 clients relay guest controls, share an outcome and leave without writing saves', async () => {
  const rooms = new Map(), snapshots = [], inputs = [];
  let withholdWorld = false;
  const embedded = compileHtml(makeEmbeddedHtml(html, undefined, { coop:true, startupLogin:true }));
  const makeClient = id => {
    let listener, onShow, completeStartup, time = 1, writes = 0, logins = 0;
    const frames = new Map(), events = new Map();
    let nextFrame = 0;
    const joinRoom = () => ({ id:'r', type:'xtzs-duo-v6', ownerId:'host', players:[...rooms.keys()].map(id => ({ id })) });
    const battle = {
      registerListener(value) { listener = value; },
      unregisterListener() { listener = null; },
      connect({ success }) { success({ playerId:id }); },
      disconnect({ success }) { success(); },
      createRoom({ success }) { rooms.set(id, () => listener); success({ roomInfo:joinRoom() }); },
      joinRoom({ success }) {
        rooms.set(id, () => listener);
        success({ roomInfo:joinRoom() });
        rooms.get('host')()?.onPlayerEntered({ roomId:'r', playerInfo:{ id } });
      },
      sendCustomMessage({ data, success }) {
        const packet = JSON.parse(data.msg);
        if (id === 'host' && packet.kind === 'state') {
          assert.ok(Buffer.byteLength(data.msg) <= 2048);
          snapshots.push(packet.data);
          if (withholdWorld && !packet.data.control) delete packet.data.text;
        }
        if (id === 'guest' && packet.kind === 'input') inputs.push(packet.data);
        for (const [peer, target] of rooms) if (peer !== id) target()?.onCustomMessageReceived({ playerId:id, msg:JSON.stringify(packet) });
        success();
      },
      leaveRoom({ success }) {
        rooms.delete(id);
        for (const target of rooms.values()) target()?.onPlayerLeft({ roomId:'r', playerId:id });
        success();
      },
    };
    const game = loadGame(42, '', { getItem:() => null, setItem:() => writes++ }, false, { ...embedded, realTimers:true, globals:{
      tap:{ login({ success }) { logins++; success({ code:'fixture' }); }, getOnlineBattleManager:() => battle,
        onShow:callback => { onShow = callback; },
        getLaunchOptionsSync:() => id === 'guest' ? { query:{ roomId:'cold-room' } } : {} },
      performance:{ now:() => time },
      setTimeout:(fn, delay) => delay === 650 ? (completeStartup = fn, undefined) : setTimeout(fn, delay),
      addEventListener:(type, callback) => {
        if (!events.has(type)) events.set(type, []);
        events.get(type).push(callback);
      },
      removeEventListener:(type, callback) => events.set(type, (events.get(type) || []).filter(fn => fn !== callback)),
      requestAnimationFrame:fn => { frames.set(++nextFrame, fn); return nextFrame; },
      cancelAnimationFrame:id => frames.delete(id),
    } });
    // Rendering is covered separately; run both the original and networking animation loops.
    game.evalGame('draw = () => {}');
    const baseline = writes;
    const ui = expression => game.evalGame(`document.getElementById('stage').children.at(-1).${expression}`);
    const control = (role, action = `fire('click')`) => ui(`querySelector('[data-role="${role}"]').${action}`);
    const flush = () => new Promise(setImmediate);
    const step = () => {
      time += 33.3334;
      const pending = [...frames.values()]; frames.clear();
      for (const fn of pending) fn(time);
    };
    return { game, ui, control, flush, step, completeStartup:() => completeStartup(), countLogins:() => logins, show:options => onShow(options),
      unchanged:() => assert.equal(writes, baseline), key(type, key) {
      let stopped = false;
      const event = { key, preventDefault:noop, stopImmediatePropagation:() => { stopped = true; } };
      for (const callback of events.get(type)) { callback(event); if (stopped) break; }
    } };
  };
  const host = makeClient('host'), guest = makeClient('guest');
  for (const player of [host, guest]) {
    player.game.click('btnCoop');
    assert.equal(player.game.evalGame('coopUi.isOpen()'), false);
    player.game.click('btnTapStartupLogin');
    player.completeStartup();
    player.game.click('btnCoop');
  }
  host.control('create');
  await host.flush();
  assert.equal(guest.control('invite', 'value'), 'cold-room');
  assert.equal(guest.control('entry', 'hidden'), false);
  assert.equal(guest.control('join', 'disabled'), false);
  assert.equal(host.control('entry', 'hidden'), true);
  assert.equal(host.control('room-line', 'hidden'), false);
  assert.equal(host.control('room', 'value'), 'r');
  assert.equal(host.control('occupancy', 'textContent'), '1/2 人');
  assert.equal(host.control('start', 'disabled'), true);
  assert.equal(guest.control('join-form', 'hidden'), false);
  assert.equal(host.ui(`querySelector('[data-role="invite-friend"]')`), null);
  assert.match(host.control('status', 'textContent'), /等待好友加入/);
  assert.equal(rooms.size, 1);
  guest.control('invite', `value = 'r'`);
  guest.control('invite', `fire('input')`);
  guest.control('join');
  await guest.flush();
  guest.step(); host.step();
  assert.equal(host.control('start', 'hidden'), false);
  host.control('start');
  for (let i = 0; i < 240 && guest.control('match', 'hidden'); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.equal(guest.control('match', 'hidden'), false, 'guest enters the original trial only after a complete initial state');
  const initial = host.game.evalGame('trialCoopBridge.snapshot()');
  assert.equal(host.ui("querySelector('canvas')"), null, 'no separate multiplayer battlefield');
  const actor = (data, slot) => data.players[slot].player || data.players[slot];
  const ghost = guest.game.evalGame('trialCoopBridge.snapshot()');
  withholdWorld = true;
  const beforePrediction = guest.game.evalGame('coopVisual.players[1].x');
  guest.key('keydown', 'd');
  guest.step();
  assert.ok(guest.game.evalGame('coopVisual.players[1].x') > beforePrediction, 'guest moves on the next frame without a host response');
  assert.equal(actor(host.game.evalGame('trialCoopBridge.snapshot()'), 1).x, actor(initial, 1).x);
  for (let i = 0; i < 45; i++) { host.step(); guest.step(); await guest.flush(); }
  guest.key('keyup', 'd');
  assert.match(host.control('status', 'textContent'), /玄剑宗试炼/);
  assert.ok(inputs.some(data => data.input.x === 1));
  const moved = host.game.evalGame('trialCoopBridge.snapshot()');
  assert.ok(snapshots.at(-1).motion.p[1][0] > actor(initial, 1).x);
  assert.equal(guest.game.evalGame('trialCoopBridge.snapshot().world.time'), ghost.world.time, 'position traffic does not advance authoritative combat without a complete snapshot');
  assert.ok(actor(moved, 1).x > actor(initial, 1).x);
  assert.equal(actor(moved, 0).x, actor(initial, 0).x);
  assert.ok(snapshots.some(packet => packet.base > 0 && packet.combat), 'live packets carry an independent combat sample');
  host.game.evalGame(`{
    const z = makeZ('walker', G.player.x + 265, G.player.y, { force:true });
    if (!z) throw new Error('Expected an enemy on the entrance corridor');
    z.hp = z.maxHp = 10000;
    window.testCombatEnemy = z.id;
    fireBullets('sword', WDEF.sword.stats(1), z);
  }`);
  const enemyId = host.game.evalGame('window.testCombatEnemy');
  for (let i = 0; i < 12 && !guest.game.evalGame('coopVisual.combat.projectiles.size'); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.ok(guest.game.evalGame(`coopVisual.combat.enemies.has(${enemyId})`), 'new enemies render before the world snapshot arrives');
  assert.equal(guest.game.evalGame('trialCoopBridge.snapshot().world.zombies.length'), ghost.world.zombies.length, 'new combat presentation must not mutate authoritative enemies');
  const projectilePosition = 'JSON.stringify([...coopVisual.combat.projectiles.values()].map(({x,y}) => [x,y]))';
  const beforeFlight = guest.game.evalGame(projectilePosition);
  assert.notEqual(beforeFlight, '[]');
  guest.game.evalGame('trialCoopBridge.visualStep(1/120,{x:0,y:0})');
  assert.notEqual(guest.game.evalGame(projectilePosition), beforeFlight, 'projectiles animate between packets');
  host.game.evalGame(`{ const z = G.zombies.find(enemy => enemy.id === ${enemyId}); if (z) killZombie(z, G.zombies.indexOf(z)); }`);
  for (let i = 0; i < 12 && guest.game.evalGame(`coopVisual.combat.enemies.has(${enemyId})`); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.equal(guest.game.evalGame(`coopVisual.combat.enemies.has(${enemyId})`), false, 'death presentation does not wait for the world snapshot');
  const peerX = guest.game.evalGame('coopVisual.players[0].x');
  host.key('keydown', 'd');
  for (let i = 0; i < 18; i++) { host.step(); guest.step(); await guest.flush(); }
  host.key('keyup', 'd');
  assert.ok(guest.game.evalGame('coopVisual.players[0].x') > peerX, 'remote interpolation continues while all world fragments are missing');
  host.game.evalGame("trialCoopBridge.command(0, {kind:'pause', paused:true})");
  for (let i = 0; i < 12; i++) { host.step(); guest.step(); await guest.flush(); }
  const pausedX = guest.game.evalGame('coopVisual.players[1].x');
  guest.key('keydown', 'd'); guest.step(); guest.key('keyup', 'd');
  assert.equal(guest.game.evalGame('coopVisual.players[1].x'), pausedX, 'host pause stops prediction without waiting for world fragments');
  host.game.evalGame("trialCoopBridge.command(0, {kind:'pause', paused:false})");
  withholdWorld = false;

  host.game.evalGame('{ const restore = coopEnter(1); G.pendingLevels = 1; restore(); }');
  for (let i = 0; i < 240 && guest.game.evalGame('trialCoopBridge.status().pendingLevels') !== 1; i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.equal(guest.game.evalGame('trialCoopBridge.status().pendingLevels'), 1);
  withholdWorld = true;
  guest.game.click('upBtn');
  for (let i = 0; i < 36 && !guest.game.evalGame('trialCoopBridge.offer()'); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  const offer = guest.game.evalGame('trialCoopBridge.offer()');
  assert.ok(offer && offer.cards.length > 0, 'host issues the guest its own original upgrade offer');
  const choice = offer.cards.findIndex(card => card.kind === 'up' || card.kind === 'new');
  assert.ok(choice >= 0);
  const card = offer.cards[choice], level = actor(host.game.evalGame('trialCoopBridge.snapshot()'), 1).weapons[card.ref] || 0;
  guest.game.evalGame('window.upgradeCard = document.getElementById("cards").children[0]');
  for (let i = 0; i < 18; i++) { host.step(); guest.step(); await guest.flush(); }
  assert.equal(guest.game.evalGame('window.upgradeCard === document.getElementById("cards").children[0]'), true, 'card buttons survive frames and repeated packets');
  guest.game.click('cards', choice);
  for (let i = 0; i < 36 && guest.game.evalGame('trialCoopBridge.offer()'); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.equal(guest.game.evalGame('trialCoopBridge.offer()'), null);
  assert.equal(actor(host.game.evalGame('trialCoopBridge.snapshot()'), 1).weapons[card.ref], level + 1);
  assert.equal(host.game.evalGame('G.state'), 'playing');

  host.game.evalGame('G.pendingLevels = 1; syncUpBtn();');
  host.game.click('upBtn');
  host.game.evalGame('window.upgradeCard = document.getElementById("cards").children[0]');
  for (let i = 0; i < 18; i++) { host.step(); guest.step(); await guest.flush(); }
  assert.equal(host.game.evalGame('window.upgradeCard === document.getElementById("cards").children[0]'), true, 'host frames do not replace card buttons');
  assert.equal(guest.game.evalGame('G.state'), 'levelup');
  assert.equal(guest.game.evalGame('trialCoopBridge.offer()'), null, 'the other player waits without receiving the host cards');
  host.game.click('cards', 0);
  for (let i = 0; i < 36 && guest.game.evalGame('G.state') !== 'playing'; i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.equal(guest.game.evalGame('G.state'), 'playing');
  withholdWorld = false;

  // Exercise the original boss death and altar rule, not a replacement wave counter.
  host.game.evalGame('spawnBoss(); killBoss(G.boss); G.player.x = G.altarX; G.player.y = G.altarY;');
  for (let i = 0; i < 480 && !/试炼成功/.test(guest.control('status', 'textContent')); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.match(host.control('status', 'textContent'), /试炼成功/);
  assert.match(guest.control('status', 'textContent'), /试炼成功/);
  guest.control('exit');
  await guest.flush();
  host.control('exit');
  await host.flush();
  assert.equal(rooms.size, 0);
  for (const player of [host, guest]) {
    player.unchanged();
    assert.equal(player.countLogins(), 1);
    assert.equal(player.game.evalGame('G.state'), 'menu');
  }
  // Reopen both clients, then leave mid-match. The remaining host must be
  // able to create a fresh room without a second login or a campaign write.
  host.game.click('btnCoop'); guest.game.click('btnCoop');
  host.control('create'); await host.flush();
  guest.control('invite', `value = 'r'`); guest.control('invite', `fire('input')`);
  guest.control('join'); await guest.flush();
  guest.step(); host.step(); host.control('start');
  for (let i = 0; i < 240 && !guest.game.evalGame('trialCoopBridge.isActive()'); i++) {
    host.step(); guest.step(); await guest.flush();
  }
  assert.equal(guest.game.evalGame('trialCoopBridge.isActive()'), true);
  assert.equal(host.game.evalGame('trialCoopBridge.isActive()'), true);
  guest.control('exit'); await guest.flush(); await host.flush();
  assert.equal(host.game.evalGame('trialCoopBridge.isActive()'), false);
  host.control('create'); await host.flush();
  assert.equal(host.control('occupancy', 'textContent'), '1/2 人');
  host.control('exit'); await host.flush();
  assert.equal(rooms.size, 0);
  for(const player of [host, guest]) { player.unchanged(); assert.equal(player.countLogins(), 1); }
});

test('first campaign pickup and upgrade show once without pausing play', () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value), removeItem:key => cells.delete(key) };
  const game = loadGame(42, '?campaign=1', storage);
  assert.equal(game.visible('firstRunHint'), false);
  game.evalGame('G.prologue = false; G.gems.push({x:G.player.x,y:G.player.y,v:G.player.xpNeed + 1});');
  game.evalGame('update(1/30);');
  assert.equal(game.G.state, 'playing');
  assert.equal(game.visible('firstRunHint'), true);
  assert.match(game.evalGame("document.getElementById('firstRunHint').textContent"), /拾取灵晶/);
  game.evalGame('G.time += 4.1; syncHud();');
  assert.match(game.evalGame("document.getElementById('firstRunHint').textContent"), /强化已就绪/);
  assert.ok(game.G.pendingLevels > 0);
  game.click('upBtn');
  assert.equal(game.visible('firstRunHint'), false);
  game.chooseSkill();
  const again = loadGame(42, '?campaign=1', storage);
  again.evalGame('addXp(G.player.xpNeed + 1, true);');
  assert.equal(again.visible('firstRunHint'), false);
});

test('campaign defeat highlights stage, main arts and retry', () => {
  const game = loadGame();
  game.evalGame("G.prologue = false; G.stage = 3; G.player.weapons.sword = 4; die('玄剑宗长老');");
  assert.equal(game.visible('resultOv'), true);
  assert.equal(game.visible('btnAgain'), true);
  assert.match(game.evalGame("document.getElementById('resSub').textContent"), /止步第 3 关.*主修.*4 层/);
});

test('embedded H5 starts normally without fullscreen or debug URL overrides', () => {
  let fullscreenRequests = 0;
  const documentElement = { requestFullscreen() { fullscreenRequests++; } };
  const embedded = makeEmbeddedHtml(html);
  assert.doesNotMatch(embedded, /<link\b[^>]*preview3d\.js/i);
  const game = loadGame(42, '?auto=1&stage=20&god=1&unlock=1&renderer=3d&fps=1&talk=0', undefined, false,
    { ...compileHtml(embedded), documentElement });
  assert.equal(game.evalGame('G.state'), 'menu');
  assert.equal(game.evalGame('typeof window.__dev'), 'undefined');
  assert.equal(game.evalGame('typeof window.__god'), 'undefined');
  assert.equal(game.evalGame('endlessUnlocked()'), false);
  assert.equal(game.evalGame('FPS.on'), false);
  assert.equal(game.evalGame('STAGE_TALK_ON'), true);
  assert.equal(game.evalGame('document.head.children.length'), 0);
  game.evalGame('goFullscreen()');
  assert.equal(fullscreenRequests, 0);
});

test('viewport changes expand widescreen camera, preserve narrow coverage and keep quality independent', () => {
  const game = loadGame();
  const measure = () => Array.from(game.evalGame('[vw, vh, scale, cv.width, cv.height]'));
  game.evalGame('window.innerWidth=640; window.innerHeight=360; window.devicePixelRatio=3; resize()');
  const reference = measure();
  game.evalGame('window.innerWidth=800; resize()');
  const wide = measure();
  assert.equal(wide[2], reference[2]);
  assert.ok(wide[0]/wide[2] > reference[0]/reference[2]);
  game.evalGame('lowGraphics=true; resize()');
  assert.deepEqual(measure(), [800,360,wide[2],800,360]);
  game.evalGame('window.innerWidth=480; resize()');
  const narrow = measure();
  assert.ok(narrow[0]/narrow[2] >= 880);
});

test('combo sits alongside HP while staying clear of the objective and score', () => {
  const game = loadGame();
  for (const [width, height] of [[792,364],[834,384],[1668,768],[480,270],[390,844],[320,568]]) {
    assert.equal(game.evalGame(`(() => {
      window.innerWidth=${width}; window.innerHeight=${height};
      const insets = safeInsets, attrs = {};
      const elements = ['hpPlate','distG','distTrack','scoreG'];
      const setters = elements.map(id => hudEl(id).setAttribute);
      elements.forEach(id => { hudEl(id).setAttribute = (key,value) => { attrs[id + '.' + key] = value; }; });
      safeInsets = () => ({l:12,r:16,t:48,b:9});
      resize();
      safeInsets = insets;
      elements.forEach((id,i) => { hudEl(id).setAttribute = setters[i]; });
      G.combo=210; G.comboT=1; G.player.weapons={sword:14};
      const arcs=[], labels=[];
      const arc=ctx.arc, fill=ctx.fillText;
      ctx.arc=(x,y,r) => arcs.push([x,y,r]);
      ctx.fillText=(t,x,y) => labels.push([t,x,y]);
      try { drawComboBadge(); drawDpsPanel(); }
      finally { ctx.arc=arc; ctx.fillText=fill; }
      const parse = key => attrs[key].match(/-?[\\d.]+/g).map(Number);
      const safe=HUD.insets, [hx,hy,hpScale]=parse('hpPlate.transform');
      const [goalX,goalY,goalScale]=parse('distG.transform');
      const goalRight=goalX+Number(attrs['distTrack.width'])*goalScale;
      const [scoreX,scoreY]=parse('scoreG.transform');
      const hpRight=safe.l+(hx+170*hpScale)*HUD.s;
      const hpCenter=safe.t+(hy+48*hpScale)*HUD.s;
      const clockBottom=safe.t+(scoreY+64)*HUD.s;
      const dps=labels.filter(([t]) => t!=='210' && t!=='连斩');
      return arcs.length > 0 && arcs.every(([x,y,r]) =>
        x-r > hpRight && x+r < safe.l+scoreX*HUD.s && Math.abs(y-hpCenter)<.1 &&
        (x+r < goalX || x-r > goalRight || y-r > goalY+8*goalScale || y+r < goalY-24*goalScale)) &&
        dps.every(([,x,y]) => x <= vw-safe.r && y > clockBottom && y < HUD.dps.bottom) &&
        (${width} < 800 || dps.some(([t]) => t==='飞剑'));
    })()`), true, `${width}×${height}`);
  }
});

test('v0.96 portrait keeps the stage upright and visual viewport offsets stay shared', () => {
  const game = loadGame();
  const point = (x,y) => Array.from(game.evalGame(`Object.values(stagePoint(${x},${y}))`));
  game.evalGame('window.innerWidth=400; window.innerHeight=840; window.visualViewport={width:380,height:800,offsetLeft:9,offsetTop:12,scale:1}; resize()');
  /* 竖屏不再整体旋转 90°，画面按真实竖屏排布 */
  assert.deepEqual(Array.from(game.evalGame('[vw,vh,rotMode]')), [380,800,0]);
  assert.deepEqual(point(109,112), [100,100]);
  assert.equal(game.evalGame("document.getElementById('stage').classList.contains('rot')"), false);
  /* 竖屏 HUD 缩放走屏宽分支，不再被横屏公式压到 0.76 下限 */
  assert.ok(game.evalGame('HUD.portrait === true && HUD.s >= 0.7 && HUD.s <= 1.12'));
});

test('elder health takes the top lane without overlapping the corner HUD', () => {
  const game = loadGame();
  for (const width of [844, 480]) {
    assert.equal(game.evalGame(`(() => {
      window.innerWidth = ${width}; window.innerHeight = 390;
      safeInsets = () => ({l:20,r:8,t:12,b:8});
      const attrs = {};
      for(const id of ['bossWrap','hpPlate','scoreG']) hudEl(id).setAttribute = (_, value) => { attrs[id] = value; };
      resize();
      const position = id => attrs[id].match(/-?\\d+(?:\\.\\d+)?/g).map(Number);
      const idleY = position('hpPlate')[1];
      spawnBoss();
      G.boss.idle = false;
      syncHud();
      const [x,y,b] = position('bossWrap');
      const top = HUD.insets.t + (y - 34 * b) * HUD.s;
      const fits = x >= 31 * b && Math.abs(top - 20) < 0.01;
      const separated = ${width} > 500 ? position('hpPlate')[1] === idleY : position('hpPlate')[1] > y + 53*b;
      G.boss.dead = true;
      syncHud();
      return fits && separated && position('hpPlate')[1] === idleY;
    })()`), true, `${width}px`);
  }
});

test('objective HUD stays at the safe top and refits unchanged progress when resized', () => {
  const game = loadGame();
  const layouts = game.evalGame(`(() => {
    const attributes = {};
    for(const id of ['distG','distTrack','distFill','hpPlate']){
      hudEl(id).setAttribute = (name, value) => { attributes[id + '.' + name] = value; };
    }
    safeInsets = () => ({l:42,r:6,t:12,b:4});
    G.prologue = true;
    G.stageKills = 400;
    return [[792,364],[390,844],[1920,1080]].map(([width,height]) => {
      window.innerWidth = width;
      window.innerHeight = height;
      resize();
      const [x,y,zoom] = attributes['distG.transform'].match(/[\\d.]+/g).map(Number);
      const track = Number(attributes['distTrack.width']);
      const fill = Number(attributes['distFill.width']);
      const [,cornerY] = attributes['hpPlate.transform'].match(/[\\d.]+/g).map(Number);
      return { width,height,x,y,zoom,track,fill,cornerTop:HUD.insets.t + cornerY * HUD.s };
    });
  })()`);
  for (const {width,height,x,y,zoom,track,fill,cornerTop} of layouts) {
    assert.ok(y >= 12 && y <= 56, `${width}×${height} objective y=${y}`);
    assert.ok(Math.abs(x + track * zoom / 2 - (42 + (width - 48) / 2)) < 0.01);
    assert.ok(Math.abs(fill - (track - 4) * 0.4) < 0.01, 'fill follows the new track width');
    if (height > width) assert.ok(cornerTop >= y + 8 * zoom, 'portrait separates progress and corner HUD');
  }
});

test('battle attributes stay inside their panel with asymmetric insets and remain visible on narrow screens', () => {
  const game = loadGame();
  for (const [width,height] of [[792,364],[390,844],[320,600]]) {
    const bounds = game.evalGame(`(() => {
      window.innerWidth=${width}; window.innerHeight=${height};
      safeInsets = () => ({l:42,r:6,t:0,b:8});
      resize();
      let panel;
      const labels = [];
      roundRectPath = (x,y,w,h) => { panel = {x,y,w,h}; };
      ctx.measureText = text => ({width:String(text).length * 6});
      ctx.fillText = (text,x,y) => labels.push({text,x,y,end:x + ctx.measureText(text).width});
      drawStatBar();
      return {panel,labels};
    })()`);
    const {panel,labels} = bounds;
    assert.equal(labels.length, 16, 'all eight label/value pairs are drawn');
    assert.ok(Math.abs(panel.x + panel.w / 2 - (42 + (width - 48) / 2)) < .01);
    assert.ok(labels.every(({x,y,end}) => x >= panel.x && end <= panel.x + panel.w && y >= panel.y && y <= panel.y + panel.h));
    if (width === 792) assert.equal(new Set(labels.map(({y}) => y)).size, 1);
  }
});

test('3D preview loads only on request and keeps the run playable if the bundle fails', () => {
  const classic = loadGame(42);
  const preview = loadGame(42, '?renderer=3d');
  assert.equal(classic.evalGame('document.head.children.length'), 0);
  assert.equal(preview.evalGame('document.head.children[0].src'), './dist/preview3d.js');
  assert.doesNotThrow(() => preview.evalGame(`
    document.head.children[0].onerror();
    drawFloorTiles = drawWallTiles = drawProps = function(){};
    draw();
  `));
  assert.match(preview.evalGame("document.getElementById('preview3dStatus').textContent"), /当前为 2D/);
  assert.equal(preview.getPreview3DStats(), null);
  assert.equal(preview.evalGame('checkpointEnabled()'), false);
  classic.advanceSimulation(1 / 60);
  preview.advanceSimulation(1 / 60);
  assert.equal(preview.G.stageTime, classic.G.stageTime);
});

test('the 3D showcase preserves the seeded map and props and opens at a paused elder encounter', () => {
  const standard = loadGame(10, '?campaign=1&seed=42&auto=1', undefined, false);
  const showcase = loadGame(99, '?seed=42&auto=1&renderer=3d&showcase=elder', undefined, false);
  assert.deepEqual(Array.from(showcase.grid()), Array.from(standard.grid()));
  assert.equal(JSON.stringify(showcase.props()), JSON.stringify(standard.props()));
  assert.equal(showcase.G.state, 'manualPause');
  assert.equal(showcase.G.bossSpawned, true);
  assert.ok(showcase.G.boss);
  showcase.click('btnResume');
  assert.equal(showcase.G.state, 'playing');
});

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

test('stage clear no longer sells a rewarded upgrade and keeps queued upgrades', () => {
  const game = loadGame();
  const { G } = game;
  game.addXp(G.player.xpNeed + game.xpNeedOf(G.player.level + 1));
  assert.equal(G.pendingLevels, 2);
  game.stageClear();
  assert.equal(G.state, 'clear');
  assert.equal(game.visible('clearOv'), true);
  assert.equal(game.evalGame("!!document.getElementById('btnStageAd')"), false, 'v0.95 移除了过关看广告白拿强化');
  assert.equal(G.pendingLevels, 2, '过关不清空排队升级');
  game.click('btnNextStage');
  assert.equal(G.state, 'playing');
  assert.equal(G.pendingLevels, 2);
  game.openUpgrade();
  assert.equal(G.state, 'levelup');
  assert.equal(G.pendingLevels, 1);
  game.chooseSkill();
  game.flushDeferred();
  assert.equal(G.pendingLevels, 1, '选一张只消耗一次排队');
  game.click('btnSaveUpgrades');
  assert.equal(G.state, 'playing');
  assert.equal(G.pendingLevels, 1, '保留次数后排队不清零');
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


test('breakthrough card appears once a weapon reaches level five and costs no queued upgrade', () => {
  const game = loadGame();
  const { G } = game;
  G.player.weapons.sword = 5;
  G.pendingLevels = 0;
  G.state = 'playing';
  game.openUpgrade();
  const index = game.cards().findIndex(card => card.kind === 'break');
  assert.notEqual(index, -1, '五层功法应弹出突破卡');
  game.pickCard(index);
  assert.ok(G.player.br.small.sword);
  assert.equal(G.pendingLevels, 0);
  assert.equal(G.state, 'playing');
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
  assert.equal(normal.evalGame('currentStageGoal().seconds'), 360);
  assert.equal(trial.evalGame('currentStageGoal().seconds'), 105);
  trial.G.stageKills = trial.CFG.stageQuotaBase;
  trial.G.stageTime = 52.5;
  trial.update(0);
  assert.equal(trial.G.boss, null);
  assert.equal(trial.evalGame('progress()'), 0.5);
  trial.evalGame('syncHud()');
  assert.match(trial.evalGame("document.getElementById('distLabel').textContent"), /守关剩余 53 秒/);
  trial.G.stageTime = 105;
  trial.update(0);
  assert.ok(trial.G.boss);
  trial.stageClear();
  trial.click('btnNextStage');
  assert.equal(trial.evalGame('currentStageGoal().seconds'), 360);
  assert.match(trial.evalGame("document.getElementById('distLabel').textContent"), /击退追兵 0\/850/);
});

test('boss grace triggers below quota and boss combat freezes XP entirely', () => {
  const game = loadGame(42);
  const { G } = game;
  G.stageTime = game.CFG.stageGrace - 0.02;
  game.update(0.01);
  assert.equal(G.boss, null);
  game.update(0.02);
  assert.ok(G.boss);
  const before = G.player.level;
  /* v0.37：长老战期间完全不产经验，杀怪只折成分数 */
  game.addXp(10000);
  assert.equal(G.player.level, before);
  assert.equal(G.player.xp, 0);
  game.addXp(G.player.xpNeed / 2);
  assert.equal(G.player.xp, 0);
  game.evalGame('killBoss(G.boss)');
  assert.equal(G.player.level, before);
  game.addXp(G.player.xpNeed);
  assert.ok(G.player.level > before);
  G.stageKills = 50;
  game.startRun(42);
  assert.equal(G.stageKills, 0);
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
  assert.equal(game.evalGame("!!document.getElementById('btnStageAd')"), false, 'v0.95 移除了过关看广告白拿强化');
  assert.equal(g.state, 'clear');
});

test('seeded opening campaign settles through stage six and advances to the mixed encounter', () => {
  const game = loadGame(42, '?campaign=1&seed=42');
  const { G } = game;
  const startingWeapons = { ...G.player.weapons };
  const dt = 1 / 60;
  const tick = frames => {
    for (let i = 0; i < frames; i++) game.update(dt);
  };

  // This is a campaign-rule regression, not natural six-stage combat. The quota,
  // player position and lethal hit are fixtures; transitions run through game logic.
  for (let stage = 1; stage <= 6; stage++) {
    const label = `stage ${stage}`;
    assert.equal(G.stage, stage, label);
    assert.equal(G.state, 'playing', label);
    assert.equal(G.bossSpawned, false, label);
    assert.equal(G.exitOn, false, label);
    assert.equal(G.stageTime, 0, label);
    assert.equal(game.visible('clearOv'), false, label);

    const spawn = { x: G.player.x, y: G.player.y };
    const altar = { x: G.altarX, y: G.altarY };
    G.stageKills = game.evalGame('quotaOf(G.stage)') - 1;
    tick(1);
    assert.equal(G.boss, null, `${label}: below quota`);
    const quotaTarget = game.evalGame("makeZ('walker', G.altarX, G.altarY, {})");
    assert.ok(quotaTarget, label);
    game.evalGame('damageZombie(G.zombies.at(-1), 1000, 0, 0)');
    tick(1);
    const boss = G.boss;
    assert.ok(boss && !boss.dead, `${label}: reaching quota spawns a live boss`);
    Object.assign(G.player, altar);
    tick(60);
    assert.equal(G.exitOn, false, `${label}: altar stays closed with a live boss`);
    assert.equal(G.state, 'playing', label);

    Object.assign(G.player, spawn);
    const upgradesBeforeBoss = G.pendingLevels;
    game.evalGame('damageZombie(G.boss, G.boss.hp, 0, 0)');
    assert.equal(boss.dead, true, label);
    assert.equal(G.boss, null, label);
    assert.equal(G.exitOn, true, label);
    assert.equal(G.pendingLevels, upgradesBeforeBoss, `${label}: v0.69 boss no longer awards a queued upgrade`);
    tick(60);
    assert.equal(G.state, 'playing', `${label}: boss death alone does not settle`);

    Object.assign(G.player, altar);
    tick(30);
    assert.equal(G.state, 'playing', `${label}: brief altar contact is not enough`);
    tick(30);
    assert.equal(G.state, 'clear', `${label}: staying at the open altar settles`);
    assert.equal(game.visible('clearOv'), true, label);
    assert.equal(game.evalGame("!!document.getElementById('btnStageAd')"), false, `${label}: v0.95 过关不再提供广告强化`);

    const pendingBeforeReward = G.pendingLevels;
    if(pendingBeforeReward > 0){
      game.openUpgrade();
      assert.equal(G.state, 'levelup', label);
      assert.equal(game.visible('levelOv'), true, label);
      game.chooseSkill();
      game.flushDeferred();
      assert.equal(G.state, 'clear', label);
      assert.equal(game.visible('clearOv'), true, label);
      assert.equal(G.pendingLevels, pendingBeforeReward - 1, `${label}: 升级只消耗一次排队`);
    }

    game.click('btnNextStage');
    assert.equal(game.visible('winOv'), false, label);
  }

  assert.equal(G.state, 'playing');
  assert.equal(G.stage, 7);
  game.evalGame('openPathPick()');
  game.click('pathCards', game.PATHS.findIndex(({ key }) => key === 'sword'));
  assert.equal(G.state, 'playing');
  assert.equal(G.stage, 1);
  assert.equal(G.stageTime, 0);
  assert.equal(G.exitOn, false);
  assert.equal(G.pendingLevels, 0);
  assert.equal(G.score, 0);
  assert.deepEqual({ ...G.player.weapons }, startingWeapons);
  assert.equal(game.visible('pathOv'), false);
});


test('sword volleys warn and leave the telegraphed escape lane open', () => {
  const game = loadGame();
  const { G } = game;
  game.spawnBoss();
  const z = G.boss;
  z.idle = false;
  z.skillCd = 0;
  G.player.x = z.x + 200;
  G.player.y = z.y;
  game.evalGame('updateBoss(G.boss, 1/60)');
  assert.equal(z.cast.kind, 'swordLanes');
  const warned = Array.from(z.cast.volley);
  assert.deepEqual(warned.map(angle => Math.round(angle * 100)), [-63, -42, 42, 63]);
  assert.equal(G.ebull.length, 0);
  G.player.x = z.x - 200;
  game.evalGame('updateBoss(G.boss, 0.3)');
  assert.equal(G.ebull.length, 0);
  game.evalGame('updateBoss(G.boss, 0.4)');
  assert.equal(z.cast, null);
  assert.ok(G.ebull.every(bullet => bullet.vx > 0));
  assert.equal(G.ebull.length, warned.length);
  assert.ok(G.ebull.every((bullet, index) => Math.abs(Math.atan2(bullet.vy, bullet.vx) - warned[index]) < 1e-9));
});

test('3-second fixed simulation agrees at 30, 60 and 120 Hz', () => {
  function play(hz) {
    const game = loadGame(42);
    Object.assign(game.joy, { on:true, dx:1, dy:0 });
    for (let i = 0; i < 3 * hz; i++) game.advanceSimulation(1 / hz);
    const { stageTime, score, player, zombies } = game.G;
    return JSON.stringify([stageTime, score, player.x, player.y, player.hp, zombies.map(z => [z.id,z.x,z.y,z.hp])]);
  }
  assert.equal(play(30), play(60));
  assert.equal(play(60), play(120));
});

test('guided horde respects remaining capacity and a pending blast is cleared on advancing', () => {
  const game = loadGame(42, '?trial=guided');
  game.evalGame('spawnWaveAhead(40)');
  assert.equal(game.G.zombies.length, game.evalGame('trialEnemyCap()'));
  game.G.booms.push({ x:0, y:0, t:0.35 });
  game.stageClear();
  game.click('btnNextStage');
  assert.equal(game.G.booms.length, 0);
});


test('frame profiling exposes separate timing metrics and omits background samples', () => {
  const game = loadGame(42, '?campaign=1&profile=1');
  game.evalGame('profileFrame(1/60, 2, 4); profileFrame(1/30, 7, 10); document.hidden = true; profileFrame(5, 900, 900)');
  const profile = game.getFrameProfile();
  assert.equal(profile.samples, 2);
  assert.equal(profile.updateMs.p95, 7);
  assert.equal(profile.drawSubmitMs.p95, 10);
  assert.ok(profile.frameMs.p95 < 34);
});


test('qi aura ticks inside its radius without spending a cooldown outside it', () => {
  const game = loadGame(42);
  game.evalGame("G.pickWeapon = 'qi'; startRun(42); spawnBoss(); G.boss.idle = false");
  const { G } = game;
  const boss = G.boss, hp = boss.hp;
  G.player.x = boss.x - 200;
  G.player.y = boss.y;
  game.update(1 / 60);
  assert.equal(boss.hp, hp);
  G.player.x = boss.x - 85;
  game.update(1 / 60);
  assert.ok(boss.hp < hp);
  const after = boss.hp;
  game.update(1 / 60);
  assert.equal(boss.hp, after);
});

test('each of four boss finishers awards once and allows extraction in all six stages', () => {
  const finishers = {
    direct: 'damageZombie(G.boss, 2, 0, 0)',
    burn: 'G.boss.burn = 1; G.boss.burnDmg = 120; update(1/60)',
    fire: "G.zones.push({ x:G.boss.x, y:G.boss.y, r:20, kind:'fire', t:0, ttl:1, tick:0, dmg:2 }); updateZones(1/60)",
    chain: "castChain({ ...WDEF.thunder.stats(1), lv:1 })",
  };
  for (const [name, finish] of Object.entries(finishers)) {
    for (let stage = 1; stage <= 6; stage++) {
      const game = loadGame(42), { G } = game;
      const label = name + ', stage ' + stage;
      G.stage = stage;
      game.startStage();
      game.evalGame("makeZ('walker', G.altarX + 90, G.altarY, {}); spawnBoss(); makeZ('walker', G.altarX + 110, G.altarY, {}); G.boss.idle = false; G.bossSpawned = true; G.boss.hp = 1; G.player.x = G.boss.x; G.player.y = G.boss.y");
      const boss = G.boss;
      game.evalGame(finish);
      assert.equal(G.boss, null, label);
      assert.equal(G.score, 300, label);
      assert.equal(G.pendingLevels, 0, label);
      assert.equal(G.exitOn, true, label);
      game.G.finishedBoss = boss;
      game.evalGame('killBoss(G.finishedBoss)');
      assert.equal(G.score, 300, label + ': repeated notification');
      Object.assign(G.player, { x:G.altarX, y:G.altarY });
      for(let i = 0; i < 60; i++) game.update(1 / 60);
      assert.equal(G.state, 'clear', label);
    }
  }
});

test('extraction does not spawn reinforcements and clears pending hostile attacks', () => {
  const game = loadGame();
  const { G } = game;
  game.spawnBoss();
  G.bossSpawned = true;
  game.evalGame("G.ebull.push({}); G.warns.push({}); horde(4, '合围'); killBoss(G.boss)");
  G.spawnT = 0;
  for (let i = 0; i < 90; i++) game.update(1 / 60);
  assert.equal(G.state, 'playing');
  assert.equal(G.exitOn, true);
  assert.equal(G.zombies.length, 0);
  assert.equal(G.ebull.length, 0);
  assert.equal(G.warns.length, 0);
  assert.equal(G.hordeQueue.length, 0);
});

test('boss frost slow wears off on the simulation clock', () => {
  const game = loadGame();
  game.spawnBoss();
  const boss = game.G.boss;
  boss.slow = 1.8;
  for(let i = 0; i < 120; i++) game.update(1/60);
  assert.equal(boss.slow, 0);
});

test('claiming the eight-layer sword breakthrough announces 大成', () => {
  const game = loadGame();
  const { player } = game.G;
  player.weapons.sword = 8;
  player.br.small.sword = 'sw_trace';
  game.openLevelUp();
  game.pickCard(game.cards().findIndex(card => card.kind === 'break'));
  assert.equal(player.br.big.sword, 'sw_all');
  assert.equal(game.evalGame("document.getElementById('banner').textContent"), '飞剑 大成');
});

test('returning from a hidden tab requires confirmation before battle advances', () => {
  const game = loadGame(42);
  game.setHidden(true);
  game.setHidden(false);
  assert.equal(game.G.state, 'manualPause');
  assert.equal(game.visible('pauseOv'), true);
  game.advanceSimulation(1/30);
  assert.equal(game.G.stageTime, 0);
  game.click('btnResume');
  game.advanceSimulation(1/30);
  assert.ok(game.G.stageTime > 0);
});

test('reviving clears the director exposure window only once per run', () => {
  const game = loadGame();
  const { G } = game;
  G.dir.target = 100;
  G.dir.dps = 80;
  G.dir.secs.push(80);
  game.evalGame('die()');
  game.click('btnRevive');
  assert.equal(G.state, 'playing');
  assert.equal(G.dir.dps, 0);
  assert.equal(G.dir.secs.length, 0);
  assert.equal(G.dir.target, 85);
  assert.ok(G.dir.freeze > 0);
  game.evalGame('die()');
  game.click('btnRevive');
  assert.equal(G.state, 'dead');
  assert.equal(G.dir.target, 85);
});

test('batch upgrades remain paused and parking preserves the issued offer and remaining count', () => {
  const game = loadGame(42);
  game.G.pendingLevels = 3;
  game.openUpgrade();
  game.click('btnBatchUpgrade');
  game.pickCard(0);
  assert.equal(game.G.state, 'levelup');
  assert.equal(game.G.pendingLevels, 1);
  const offer = Array.from(game.cards(), card => card.id);
  game.update(1/30);
  assert.equal(game.G.stageTime, 0);
  game.click('btnSaveUpgrades');
  assert.equal(game.G.state, 'playing');
  assert.equal(game.G.pendingLevels, 2);
  game.openUpgrade();
  assert.deepEqual(Array.from(game.cards(), card => card.id), offer);
  game.pickCard(0);
  assert.equal(game.G.state, 'playing');
  assert.equal(game.G.pendingLevels, 1);
});

test('late enemy weights keep all eligible types selectable and unified capacity also limits scripted waves', () => {
  const { enemyWeights, drawWeighted } = require('../game-rules.js');
  const weights = enemyWeights(0.9, 6, 1, true);
  const sampled = new Set(Array.from({ length:100 }, (_, i) => drawWeighted(weights, 1, () => i / 100)[0].id));
  assert.deepEqual([...sampled].sort(), ['mage', 'runner', 'tank', 'walker']);
  assert.ok(enemyWeights(0.9, 6, 1, false).find(w => w.id === 'mage').w === 0);
  const game = loadGame(42);
  game.evalGame('for(let i=0; i<10; i++) spawnWaveAhead(50)');
  assert.equal(game.G.zombies.length, game.evalGame('stageEnemyCap()'));
  assert.equal(game.evalGame('G.zombies.some(z=>circleHitsWall(z.x,z.y,z.r))'), false);
});

test('card refresh reward grants two rerolls just once per stage', () => {
  const game = loadGame(42);
  game.G.pendingLevels = 2;
  game.openUpgrade();
  const before = game.G.rerolls;
  game.click('btnAdRefresh');
  assert.equal(game.visible('levelOv'), true);
  assert.equal(game.G.rerolls, before + 2);
  assert.equal(game.visible('btnAdRefresh'), false);
  game.click('btnAdRefresh');
  assert.equal(game.G.rerolls, before + 2);
});

test('prologue shows the correct full health when maximum health changes', () => {
  const game = loadGame(42);
  assert.equal(game.evalGame("document.getElementById('hpTxt').textContent"), '200');
  game.evalGame('startPrologue()');
  assert.equal(game.G.player.maxHp, 300);
  assert.equal(game.evalGame("document.getElementById('hpTxt').textContent"), '300');
});

test('double inheritance applies exactly two choices and cannot be claimed again', () => {
  const game = loadGame(42, '?seed=42', undefined, false);
  game.click('btnSwordTrial');
  game.evalGame("pickPath('sword'); openLegacy()");
  game.click('btnLegacyAd');
  assert.equal(game.visible('btnLegacyAd'), false);
  game.click('btnLegacyAd');
  assert.equal(game.evalGame('legacyPicksLeft'), 2);
  game.click('legacyCards', 0);
  assert.equal(game.visible('legacyOv'), true);
  assert.equal(game.evalGame('legacyPicksLeft'), 1);
  game.click('legacyCards', 1);
  assert.equal(game.visible('legacyOv'), false);
  assert.equal(game.G.mods.dmg, 1.12);
  assert.equal(game.G.mods.move, 1.15);
  game.click('legacyCards', 1);
  assert.equal(game.G.mods.move, 1.15);
});

test('a resumed stage can show its elder dialogue once and resume combat', () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value), removeItem:key => cells.delete(key) };
  const game = loadGame(42, '?campaign=1', storage);
  game.stageClear();
  const resumed = loadGame(42, '?campaign=1&talk=1', storage, false);
  resumed.click('btnContinueRun');
  assert.equal(resumed.G.stage, 2);
  resumed.evalGame('G.stageTime = currentStageGoal().seconds; update(1/60);');
  assert.equal(resumed.G.state, 'story');
  assert.equal(resumed.G.bossSpawned, true);
  resumed.evalGame('for (let i = 0; i < 30 && G.story; i++) storyAdvance();');
  assert.equal(resumed.G.state, 'playing');
  assert.equal(resumed.evalGame('tryStageTalk()'), false);
});

test('reload after stage clear restores the next stage and the same card stream', () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value), removeItem:key => cells.delete(key) };
  const game = loadGame(42, '?campaign=1', storage);
  game.G.pendingLevels = 2;
  game.G.score = 250;
  game.G.rareDraws = 12;
  game.G.stageKills = 400;
  Object.assign(game.G.dir, { dps:120, target:180, budget:250, freeze:4 });
  game.G.player.regenAcc = 0.9;
  game.stageClear();
  game.click('btnNextStage');
  const resumed = loadGame(42, '?campaign=1', storage, false);
  assert.equal(resumed.visible('btnContinueRun'), true);
  resumed.click('btnContinueRun');
  assert.equal(resumed.G.stage, 2);
  assert.equal(resumed.G.stageTime, 0);
  assert.equal(resumed.G.pendingLevels, 2);
  assert.equal(resumed.G.score, 250);
  assert.equal(resumed.G.rareDraws, 12);
  assert.equal(resumed.G.stageKills, 0);
  assert.equal(resumed.G.stageKills, game.G.stageKills);
  assert.deepEqual({ ...resumed.G.player.weapons }, { ...game.G.player.weapons });
  game.openUpgrade(); resumed.openUpgrade();
  assert.deepEqual(Array.from(resumed.cards(), c => c.id), Array.from(game.cards(), c => c.id));
  game.pickCard(0); resumed.pickCard(0);
  let directWave, resumedWave;
  for(const branch of [game, resumed]){
    for(let frame = 0; frame < 600; frame++) branch.advanceSimulation(1/60);
    const wave = branch.evalGame('JSON.stringify({ enemies:G.zombies, director:G.dir, hp:G.player.hp })');
    if(branch === game) directWave = wave; else resumedWave = wave;
  }
  assert.deepEqual(JSON.parse(resumedWave), JSON.parse(directWave));
  assert.equal(loadGame(42, '?trial=guided', storage, false).visible('btnContinueRun'), false);
  assert.equal(loadGame(42, '?balance=maskoff', storage, false).visible('btnContinueRun'), false);

  const legacy = JSON.parse(resumed.evalGame('JSON.stringify(readCheckpoint())'));
  assert.equal(Object.hasOwn(legacy, 'stageCarry'), false);
  legacy.version = 1;
  legacy.stageCarry = 400;
  delete legacy.rareDraws;
  const oldKey = 'xtzs-campaign-v1';
  const oldValue = JSON.stringify(legacy);
  cells.clear();
  cells.set(oldKey, oldValue);
  const legacyRun = loadGame(42, '?campaign=1', storage, false);
  assert.equal(cells.get(oldKey), oldValue);
  legacyRun.click('btnContinueRun');
  assert.equal(legacyRun.G.stage, 2);
  assert.equal(legacyRun.G.stageKills, 0);
  assert.equal(legacyRun.G.rareDraws, 0);
  assert.equal(Object.hasOwn(legacyRun.G, 'stageCarry'), false);
});

test('new campaign confirmation preserves the checkpoint on cancel and persists a reset on start', () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value) };
  const first = loadGame(42, '', storage);
  first.stageClear();
  const menu = loadGame(42, '', storage, false);
  menu.click('btnStart');
  assert.equal(menu.visible('saveConfirmOv'), true);
  menu.click('btnSaveCancel');
  assert.equal(menu.visible('btnContinueRun'), true);
  menu.click('btnStart');
  menu.click('btnSaveConfirm');
  menu.evalGame("confirmDiff('normal')");
  const reopened = loadGame(42, '', storage, false);
  assert.equal(reopened.visible('btnContinueRun'), false);
  assert.equal(reopened.evalGame('saveContext.store.load().profile.campaign.status'), 'reset');
});

test('completion and next cycle start preserve unlocks and the first checkpoint of the new cycle', () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value) };
  const game = loadGame(42, '', storage);
  game.evalGame('G.stage = 20; win()');
  assert.equal(game.evalGame('saveContext.store.load().profile.campaign.status'), 'completed');
  assert.equal(game.evalGame('saveContext.store.load().profile.meta.cleared'), 1);
  game.click('btnNextCycle');
  const resumed = loadGame(42, '?locked=1', storage, false);
  assert.equal(resumed.evalGame('endlessUnlocked()'), true);
  resumed.click('btnContinueRun');
  assert.equal(resumed.G.cycle, 2);
  assert.equal(resumed.G.stage, 1);
  assert.equal(resumed.G.diff, 'hard');
});

test('embedded H5 keeps cloud off without a verified session and restores only the active account when enabled', async () => {
  const { encode, makeProfile } = require('../save-system.js');
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value) };
  const first = loadGame(42, '', storage);
  first.stageClear();
  const checkpoint = JSON.parse(first.evalGame('JSON.stringify(readCheckpoint())'));
  const raw = encode(makeProfile({ checkpoint, cleared:1 }));
  const embedded = makeEmbeddedHtml(html);
  const release = makeEmbeddedHtml(html, 'window.testRelease');
  const wait = () => new Promise(resolve => setImmediate(resolve));
  let session = { accountId:'player-a', sessionId:'session-a' }, lists = 0, writes = 0;
  const remote = new Map([['player-a', { uuid:'cloud-a', fileId:'v1', raw }]]);
  const files = new Map();
  const tap = {
    env:{ USER_DATA_PATH:'tapfile://usr' },
    getFileSystemManager:() => ({
      readFile:p => p.success({ data:files.get(p.filePath) }),
      writeFile:p => { files.set(p.filePath, p.data); p.success(); },
      unlink:p => { files.delete(p.filePath); p.success(); },
    }),
    getCloudSaveManager:() => ({
      getArchiveList(p){
        lists++;
        const entry = remote.get(session.accountId);
        p.success({ saves:entry ? [{name:'xtzs_profile_v2',uuid:entry.uuid,fileId:entry.fileId}] : [] });
      },
      getArchiveData(p){
        files.set(p.targetFilePath, remote.get(session.accountId).raw);
        p.success({ filePath:p.targetFilePath });
      },
      createArchive(p){
        writes++;
        remote.set(session.accountId, { uuid:'cloud-b', fileId:'v1', raw:files.get(p.archiveFilePath) });
        p.success();
      },
      updateArchive:() => assert.fail('This test only creates a new account archive'),
    }),
  };
  const testRelease = { environment:'mock', read:true, write:true, getVerifiedSession:() => session };
  const realTimers = true;
  const globals = { tap, testRelease };
  const disabled = loadGame(42, '', storage, false, { ...compileHtml(embedded), globals, realTimers });
  assert.equal(disabled.visible('btnCloudSync'), false);
  assert.equal(lists, 0);
  const game = loadGame(42, '', storage, false, { ...compileHtml(release), globals, realTimers });
  await wait();
  assert.equal(game.visible('btnContinueRun'), true);
  assert.equal(game.evalGame('endlessUnlocked()'), true);
  assert.ok(cells.has('xtzs-profile-v2:mock:player-a:head'));
  session = { accountId:'player-b', sessionId:'session-b' };
  game.setHidden(false);
  await wait();
  assert.equal(game.visible('btnContinueRun'), false);
  assert.equal(game.evalGame('endlessUnlocked()'), false);
  assert.equal(writes, 0, 'device data must not auto-upload to a new account');
  game.click('btnImportSave');
  game.click('btnSaveConfirm');
  await wait();
  assert.equal(writes, 1);
  assert.equal(game.evalGame('saveContext.sync.getState().status'), 'synced');
  const otherDevice = new Map();
  const otherStorage = { getItem:key => otherDevice.get(key), setItem:(key,value) => otherDevice.set(key,value) };
  const restored = loadGame(42, '', otherStorage, false, { ...compileHtml(release), globals, realTimers });
  await wait();
  restored.click('btnContinueRun');
  assert.equal(restored.evalGame('G.stage'), 2);
  assert.equal(restored.evalGame('G.player.weapons["sword"]'), checkpoint.player.weapons.sword);
});

test('TapTap login connects the read-only save profile and backgrounding invalidates it', async () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value) };
  const endpoint = 'https://test.invalid/taptap/session';
  const source = makeEmbeddedHtml(html, JSON.stringify({ identityUrl:endpoint, environment:'mock', read:true, write:false }));
  let lists = 0;
  const failWrite = () => assert.fail('read-only setup must not upload');
  const tap = {
    login:p => p.success({ code:'test-code' }),
    env:{ USER_DATA_PATH:'tapfile://usr' },
    getFileSystemManager:() => ({ readFile(){}, writeFile:failWrite }),
    getCloudSaveManager:() => ({ getArchiveList:p => { lists++; p.success({ saves:[] }); },
      getArchiveData(){}, createArchive:failWrite, updateArchive:failWrite }),
  };
  const fetch = async (url, options) => {
    assert.equal(url, endpoint);
    assert.deepEqual(JSON.parse(options.body), { code:'test-code' });
    return { ok:true, json:async () => ({ accountId:'test-player', sessionId:'test-instance', expiresAt:Date.now()+60000 }) };
  };
  const game = loadGame(42, '', storage, false, { ...compileHtml(source), realTimers:true,
    globals:{ tap, fetch, URL, AbortController } });
  assert.equal(game.visible('btnCloudConnect'), true);
  assert.equal(lists, 0);
  game.click('btnCloudConnect');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lists, 1);
  assert.equal(game.visible('btnCloudSync'), true);
  assert.equal(game.visible('btnImportSave'), false);
  game.setHidden(true);
  game.setHidden(false);
  assert.equal(game.visible('btnCloudConnect'), true);
  assert.equal(game.visible('btnCloudSync'), false);
  assert.equal(lists, 1);
});

test('unavailable or corrupted checkpoint storage does not block a run', () => {
  const storage = { getItem:() => '{broken', setItem:() => { throw Error('unavailable'); } };
  const game = loadGame(42, '?campaign=1', storage);
  assert.equal(game.visible('btnContinueRun'), false);
  game.stageClear();
  game.click('btnNextStage');
  assert.equal(game.G.stage, 2);
  assert.equal(game.G.state, 'playing');
});

test('a free breakthrough is offered with zero upgrades and does not grant a paid upgrade', () => {
  const game = loadGame(2);
  game.G.player.weapons.sword = 4;
  game.G.pendingLevels = 1;
  game.openUpgrade();
  const index = game.cards().findIndex(card => card.id === 'up_sword');
  assert.ok(index >= 0);
  assert.match(game.cards()[index].desc, /单剑直伤 [\d.]+ → [\d.]+/);
  game.pickCard(index);
  assert.equal(game.G.pendingLevels, 0);
  assert.equal(game.visible('upBtn'), true);
  game.openUpgrade();
  assert.equal(game.G.state, 'levelup');
  assert.equal(game.cards().length, 2);
  assert.ok(game.cards().every(card => card.kind === 'break'));
  game.click('btnSaveUpgrades');
  assert.equal(game.G.pendingLevels, 0);
  game.openUpgrade();
  game.pickCard(0);
  assert.ok(game.G.player.br.small.sword);
  assert.equal(game.G.pendingLevels, 0);
  assert.equal(game.visible('upBtn'), false);
});

test('ice slam hits the boss once, shows ice feedback and attributes frost damage', () => {
  const game = loadGame(42);
  game.spawnBoss();
  const boss = game.G.boss;
  boss.idle = false;
  const before = boss.hp;
  game.evalGame('iceSlam({ x:G.boss.x, y:G.boss.y })');
  const damage = game.evalGame('frostImpactNow() * 2.2');
  assert.ok(Math.abs(before - boss.hp - damage) < 1e-8);
  assert.ok(Math.abs(game.getStageReport().damageBySchool.frost - damage) < 1e-8);
  assert.ok(game.G.texts.some(text => text.txt === '冰裂'));
});

test('fire seal splash applies global and school damage multipliers once', () => {
  const game = loadGame(42);
  const damage = game.evalGame(`
    G.mods.dmg = 2;
    G.mods.schools.talisman = { dmg:1.5, cd:1 };
    const enemy = makeZ('tank', G.altarX, G.altarY, {});
    const hp = enemy.hp;
    fuExplode(enemy.x, enemy.y, 30, 5, 0, null);
    hp - enemy.hp;
  `);
  assert.equal(damage, 15);
});

test('frost vulnerability applies to both chill and legacy slow, without double dipping', () => {
  const game = loadGame(42);
  const damage = game.evalGame(`
    G.mods.frostamp = 0.24;
    [{}, { cold:1 }, { slow:1 }, { slow:1, cold:1 }].map(status => {
      const enemy = Object.assign(makeZ('tank', G.altarX, G.altarY, {}), status);
      const hp = enemy.hp;
      damageZombie(enemy, 10, 0, 0);
      return Math.round((hp - enemy.hp) * 10) / 10;
    });
  `);
  assert.deepEqual(Array.from(damage), [10, 12.4, 12.4, 12.4]);
});

test('the final burn tick counts effective damage only and still triggers the fire death proc', () => {
  const game = loadGame(42);
  const { G } = game;
  game.evalGame(`
    G.player.weapons = {};
    G.player.br.big.talisman = 'fu_sun';
    G.mods.crit = 1;
    G.spawnT = 10;
    makeZ('tank', G.altarX + 180, G.altarY, {});
    Object.assign(makeZ('tank', G.altarX, G.altarY, {}), { hp:0.5, burn:0.01, burnDmg:100 });
  `);
  game.update(1 / 60);
  assert.equal(G.dir.deal, 0.5);
  assert.equal(G.kills, 1);
  assert.equal(G.blasts.length, 1);
  assert.equal(G.zombies[0].hitT, 0);
});

test('one frost vein hits each enemy and the boss only once across overlapping segments', () => {
  const game = loadGame(42);
  game.evalGame(`
    spawnBoss();
    G.boss.idle = false;
    const x = G.boss.x, y = G.boss.y;
    const mob = makeZ('tank', x + 20, y, {});
    const before = [G.boss.hp, mob.hp];
    const vein = { wid:26, hit:{}, chill:1, dmg:5 };
    const nodes = [{ x:x - 40, y }, { x:x + 40, y }];
    veinStrike(vein, { nodes });
    veinStrike(vein, { nodes });
    G.veinDamage = [before[0] - G.boss.hp, before[1] - mob.hp];
  `);
  assert.deepEqual(Array.from(game.G.veinDamage), [5, 5]);
});

test('frost vein keeps checking surviving targets after a fire chain removes enemies', () => {
  const game = loadGame(42);
  game.evalGame(`
    G.player.br.big.talisman = 'fu_sun';
    const x = G.altarX, y = G.altarY;
    const first = makeZ('walker', x - 150, y, {});
    const nearby = makeZ('walker', x - 130, y, {});
    const survivor = makeZ('tank', x + 100, y, {});
    Object.assign(first, { hp:1, burn:1, burnDmg:120 });
    const before = survivor.hp;
    veinStrike({ wid:26, hit:{}, chill:1, dmg:5 }, { nodes:[{ x:x - 180, y }, { x:x + 125, y }] });
    G.chainResult = [first.dead, nearby.dead, before - survivor.hp];
  `);
  assert.deepEqual(Array.from(game.G.chainResult), [true, true, 5]);
  assert.equal(game.G.kills, 2);
});

test('upgrade preview reflects ice vein dao and fire seal fast-burn modifiers', () => {
  const game = loadGame(42);
  game.evalGame("G.player.br.dao.frost = 'ice_dao'; G.player.br.small.talisman = 'fu_burnfast'");
  assert.match(game.evalGame("describeWeaponChange('frost', 13, 14)"), /冰脉单次命中.*间隔 0\.24 → 0\.21 秒/);
  /* v0.92：赤阳符直伤基数 12 → 16，预览数值随之上移 */
  assert.match(game.evalGame("describeWeaponChange('talisman', 7, 8)"), /伤 26\.9 → 28\.9.*间隔 0\.58 → 0\.55 秒/);
});

test('claiming frost completion widens the vein, adds a branch, and increases chill slow', () => {
  const game = loadGame(42);
  const { player } = game.G;
  player.weapons.frost = 11;
  player.br.small.frost = 'ice_abyss';
  player.br.big.frost = 'ice_world';
  const stats = () => Array.from(game.evalGame('[veinWidth(), veinBranchCount(11), iceColdPerLayer()]'));
  assert.deepEqual(stats(), [26, 3, 0.20]);
  game.openLevelUp();
  const index = game.cards().findIndex(card => card.id === 'br_ice_full');
  assert.notEqual(index, -1);
  game.pickCard(index);
  assert.deepEqual(stats(), [34, 4, 0.28]);
});

test('claiming frost dao raises the ice-block limit by four', () => {
  const game = loadGame(42);
  const { player } = game.G;
  player.weapons.frost = 14;
  player.br.small.frost = 'ice_abyss';
  player.br.big.frost = 'ice_world';
  player.br.full.frost = 'ice_full';
  const before = game.evalGame('iceCap()');
  game.openLevelUp();
  const index = game.cards().findIndex(card => card.id === 'br_ice_dao');
  assert.notEqual(index, -1);
  game.pickCard(index);
  assert.equal(game.evalGame('iceCap()'), before + 4);
});

test('each sect uses a different encounter plan and marks the affected space', () => {
  const game = loadGame(42);
  const { G } = game;
  const expected = ['swordLanes', 'fireLine', 'frostFan', 'summon', 'poisonPool', 'bellRing'];
  for(let i = 0; i < expected.length; i++){
    if(i) game.nextStage();
    game.spawnBoss();
    G.boss.idle = false;
    G.player.x = G.boss.x - 240; G.player.y = G.boss.y;
    game.evalGame('prepareBossCast(G.boss)');
    if(i !== 3) assert.equal(G.boss.cast.kind, expected[i]);
    if(i === 0) assert.equal(G.boss.cast.volley.length, 4);
    if(i === 1){
      assert.equal(G.warns.length, 3);
      assert.ok(G.warns.every(area => area.terrain === 'fire' && area.y === G.player.y));
    }
    if(i === 2){
      game.evalGame('bossCast(G.boss, G.boss.cast)');
      assert.ok(G.ebull.length && G.ebull.every(bullet => bullet.chill));
    }
    if(i === 3){
      /* v0.47：白骨一阶有两招（召唤阵 + 骨狱穿刺），逐招校验 */
      const pool = game.evalGame('bossSkillPool(G.boss)').slice().sort();
      assert.equal(pool.join(','), 'boneSpikes,summon');
      if(G.boss.cast.kind === 'summon'){
        const anchor = G.boss.cast.areas[0];
        G.player.x = anchor.x; G.player.y = anchor.y;
        game.evalGame('updateBoss(G.boss, 1/60)');
        assert.equal(anchor.sealed, true);
        const before = G.zombies.length;
        game.evalGame('bossCast(G.boss, G.boss.cast)');
        assert.equal(G.zombies.length - before, G.boss.cast.areas.length - 1);
      } else {
        assert.equal(G.boss.cast.kind, 'boneSpikes');
        assert.ok(G.warns.some(w => w.kind === 'boneSpikes' && w.chain && w.chain.n >= 2),
          '骨狱穿刺要带追命链');
      }
    }
    if(i === 4) assert.equal(G.warns[0].terrain, 'poison');
    if(i === 5){
      assert.equal(game.evalGame('GameRules.areaHits(G.warns[0], G.player.x, G.player.y)'), false);
      assert.equal(game.evalGame('GameRules.areaHits(G.warns[0], G.player.x + 120, G.player.y)'), true);
      assert.equal(game.evalGame('GameRules.areaHits(G.warns[0], G.player.x + 200, G.player.y)'), false);
    }
  }
});

test('boss turns phase 2 at three quarters hp and frost slow only lands inside the ring', () => {
  const game = loadGame(42);
  const { G } = game;
  game.evalGame(`
    G.sectList = [SECTS[2]]; G.sect = SECTS[2];
    spawnBoss();
    const b = G.boss;
    b.idle = false;
    G.zombies = G.zombies.filter(z => z.boss);
    G.warns.length = 0; G.ebull.length = 0;
    G.player.inv = 999;
    b.phase = 1; b.hp = b.maxHp * 0.76;
  `);
  game.evalGame('updateBoss(G.boss, 1/60)');
  assert.equal(G.boss.phase, 1, '76% 还没到二阶');
  game.evalGame('G.boss.hp = G.boss.maxHp * 0.74; updateBoss(G.boss, 1/60)');
  assert.equal(G.boss.phase, 2, '低于 75% 进二阶');

  /* 圈外爆炸不挂冰缓 */
  game.evalGame(`
    G.player.chillT = 0;
    G.warns.push({ x:G.player.x + 300, y:G.player.y, r:152, inner:74, chill:true, dmg:24, delay:0.02, t:0, color:'#CFE9FF', source:'霜华绝狱' });
  `);
  game.update(0.1);
  assert.equal(G.player.chillT, 0);

  /* 站在环带里才挂 */
  game.evalGame(`
    G.player.chillT = 0;
    G.warns.push({ x:G.player.x - 105, y:G.player.y, r:152, inner:74, chill:true, dmg:24, delay:0.02, t:0, color:'#CFE9FF', source:'霜华绝狱' });
  `);
  game.update(0.1);
  assert.ok(G.player.chillT > 0, '环带命中要挂冰缓');

  /* 中心是安全区 */
  game.evalGame(`
    G.player.chillT = 0;
    G.warns.push({ x:G.player.x, y:G.player.y, r:152, inner:74, chill:true, dmg:24, delay:0.02, t:0, color:'#CFE9FF', source:'霜华绝狱' });
  `);
  game.update(0.1);
  assert.equal(G.player.chillT, 0, '内圈安全区不挂冰缓');
});

test('pause graphics setting preserves battle state', () => {
  const game = loadGame(42);
  const start = game.G.stageTime;
  game.click('btnPause');
  assert.equal(game.visible('rotFlip'), false);
  /* v0.93：设置里不再提供手动转屏入口 */
  assert.equal(game.evalGame("!!document.getElementById('btnPauseRotate')"), false);
  game.click('btnPauseGraphics');
  assert.equal(game.evalGame('lowGraphics'), true);
  game.advanceSimulation(0.1);
  assert.equal(game.G.stageTime, start);
  game.click('btnResume');
  game.advanceSimulation(0.1);
  assert.ok(game.G.stageTime > start);
});

test('burning death can remove several pursuers without skipping or re-updating survivors', () => {
  const game = loadGame(42);
  game.evalGame(`
    G.player.weapons = {};
    G.spawnT = 10;
    G.player.br.big.talisman = 'fu_sun';
    const x = G.player.x, y = G.player.y;
    makeZ('walker', x + 200, y, {}).slow = 1;
    for(let i = 0; i < 5; i++) makeZ('walker', x + 40 + i, y, {});
    Object.assign(G.zombies.at(-1), { hp:1, burn:1, burnDmg:120 });
    makeZ('walker', x + 350, y, {}).slow = 1;
  `);
  const [first] = game.G.zombies;
  const last = game.G.zombies.at(-1);
  game.update(1 / 60);
  assert.equal(game.G.zombies.length, 2);
  assert.equal(game.G.zombies[0], first);
  assert.equal(game.G.zombies[1], last);
  assert.equal(game.G.kills, 5);
  assert.equal(first.slow, 1 - 1 / 60);
  assert.equal(last.slow, 1 - 1 / 60);
  game.update(1 / 60);
  assert.equal(game.G.kills, 5);
});

test('combat report counts only effective damage and healing and shows the fatal source', () => {
  const game = loadGame(42);
  const { G } = game;
  game.evalGame(`
    const enemy = makeZ('tank', G.altarX, G.altarY, {});
    enemy.hp = 3;
    damageZombie(enemy, 10, 0, 0, '#BFEAFF', 'frost');
    G.player.hp = G.player.maxHp - 5;
    healPlayer(20);
    healPlayer(20);
    G.player.inv = 0;
    hurtPlayer(500, '毒池');
  `);
  const report = game.getStageReport();
  assert.equal(report.damageBySchool.frost, 3);
  assert.equal(report.healed, 5);
  assert.equal(report.damageTaken, G.player.maxHp);
  assert.equal(report.deathSource, '毒池');
  assert.equal(G.state, 'dead');
  assert.equal(game.evalGame("document.getElementById('resTitle').textContent"), '败于毒池');
  assert.match(game.evalGame("document.getElementById('resCombatReport').children[0].children.map(item => item.textContent).join(' ')"), /有效回血 5.*玄冰诀 3/);
});

test('stage report records the route from first upgrade through boss defeat and resets on a new stage', () => {
  const game = loadGame(42);
  const { G } = game;
  game.addXp(G.player.xpNeed);
  G.stageKills = game.CFG.stageQuotaBase;
  game.update(1 / 60);
  assert.equal(game.getStageReport().trigger, 'quota');
  assert.equal(game.getStageReport().firstUpgrade, 0);
  assert.equal(game.getStageReport().bossActivated, null);
  Object.assign(G.player, { x:G.altarX, y:G.altarY });
  game.update(1/60);
  const active = game.getStageReport();
  assert.ok(active.bossActivated >= active.bossSpawn);
  game.evalGame('damageZombie(G.boss, G.boss.hp, 0, 0)');
  const finished = game.getStageReport();
  assert.ok(finished.bossFirstHit >= finished.bossActivated);
  assert.ok(finished.bossDefeated >= finished.bossFirstHit);
  game.stageClear();
  game.click('btnNextStage');
  assert.equal(game.getStageReport().bossSpawn, null);
});

test('spaced boss reinforcements changes only the regular boss reinforcement interval', () => {
  const base = loadGame(42);
  const trial = loadGame(42, '?reinforcements=spaced');
  for(const game of [base, trial]){
    game.G.bossSpawned = true;
    game.spawnBoss();
    game.evalGame('updateSpawning(1 / 60)');
  }
  assert.equal(trial.G.spawnT, base.G.spawnT * 2);
  assert.equal(trial.G.boss.hp, base.G.boss.hp);
  assert.equal(trial.G.zombies.length, base.G.zombies.length);
});

test('pilot encounters keep a sword lane open and warn before the fire line ignites', () => {
  const pilot = loadGame(42, '?encounters=pilot');
  const { G } = pilot;
  Object.assign(G.player, { x:G.altarX - 100, y:G.altarY });
  G.stageTime = 18;
  pilot.evalGame('updatePilotEncounter()');
  const wave = G.zombies.length;
  assert.ok(wave > 0);
  assert.ok(G.zombies.every(z => Math.abs(Math.atan2(z.y - G.player.y, z.x - G.player.x)) >= Math.PI / 4 - 1e-8));
  pilot.evalGame('updatePilotEncounter()');
  assert.equal(G.zombies.length, wave);
  G.stage = 2;
  pilot.startStage();
  Object.assign(G.player, { x:G.altarX, y:G.altarY });
  G.stageTime = 18;
  pilot.evalGame('updatePilotEncounter()');
  assert.ok(G.warns.length > 0);
  assert.equal(G.hazards.some(h => h.life > 0), false);
  const chest = pilot.evalGame('chests[0]');
  assert.ok(chest);
  assert.ok(pilot.evalGame('!circleHitsWall(chests[0].x, chests[0].y, G.player.r)'));
  Object.assign(G.player, { x:chest.x, y:chest.y, hp:100 });
  pilot.update(1 / 60);
  assert.equal(chest.taken, true);
  assert.equal(G.player.hp, 118);
  G.stage = 3;
  pilot.startStage();
  G.stageTime = 18;
  pilot.evalGame('updatePilotEncounter()');
  assert.equal(G.warns.length, 0);
  assert.equal(pilot.evalGame('chests.length'), 0);
});

test('five-school first-stage pacing samples', { skip: !process.env.XTZS_BALANCE_TRIAL }, () => {
  const priorities = { dmg:85, cd:80, armor:75, regen:70, move:60 };
  for(const mode of ['?campaign=1', '?reinforcements=spaced']) for(const seed of [42,43,44]) for(const weapon of ['sword','talisman','frost','thunder','qi']){
    const game = loadGame(seed, mode);
    game.evalGame("G.pickWeapon = '" + weapon + "'");
    game.startRun(seed);
    const g = game.G;
    for(let frame = 0; frame < 60 * 500 && g.state === 'playing'; frame++){
      const p = g.player, b = g.boss, near = weapon === 'qi';
      const targetRadius = near ? (b ? 100 : 180) : (b ? 252 : 360);
      const x = (b && !b.idle ? b.x : g.altarX) - p.x;
      const y = (b && !b.idle ? b.y : g.altarY) - p.y;
      let dx = x, dy = y;
      if(!g.exitOn){
        const r = Math.hypot(x, y) || 1;
        dx = x / r * (r - targetRadius) / 95 - y / r;
        dy = y / r * (r - targetRadius) / 95 + x / r;
        for(const [actors, radius, weight] of [[g.zombies, near ? 88 : 174, 66], [g.ebull, 85, 17]]) for(const actor of actors){
          if(near && actor === b) continue;
          const ex = p.x - actor.x, ey = p.y - actor.y, d = Math.hypot(ex, ey) || 1;
          if(d >= radius) continue;
          dx += ex / d * (radius - d) / weight;
          dy += ey / d * (radius - d) / weight;
        }
      }
      const length = Math.hypot(dx, dy) || 1;
      Object.assign(game.joy, { on:true, dx:dx / length, dy:dy / length });
      game.advanceSimulation(1 / 60);
      if(g.state !== 'playing' || !g.pendingLevels) continue;
      game.openUpgrade();
      const ranks = game.cards().map(card => card.kind === 'break' ? 100 : card.ref === weapon ? 90 : priorities[card.ref] || 0);
      if(ranks.length) game.pickCard(ranks.indexOf(Math.max(...ranks)));
    }
    const report = game.getStageReport();
    assert.ok(g.stageTime > 0);
    console.log('Balance sample:', JSON.stringify({ mode:mode ? 'spaced' : 'default', seed, weapon, result:g.state, seconds:g.stageTime, bossHp:g.boss?.hp ?? null, ...report }));
  }
});

test('v0.33 mixed encounter applies separate skills and opens extraction only after the last boss', () => {
  const game = loadGame(42);
  const { G } = game;
  G.stage = 7;
  game.startStage();
  assert.equal(game.evalGame('currentStageGoal().quota'), 1400);
  G.stageKills = 1400;
  game.update(1/60);
  const [first, second] = G.bosses;
  assert.equal(G.bosses.length, 2);
  Object.assign(G.player, { x:G.altarX, y:G.altarY });
  game.update(1/60);
  assert.ok(G.bosses.every(boss => !boss.idle));
  game.evalGame('G.bosses.forEach(prepareBossCast)');
  assert.deepEqual(Array.from(G.bosses, boss => boss.cast.kind), ['swordLanes', 'poisonPool']);
  Object.assign(first, { x:G.altarX, y:G.altarY });
  Object.assign(second, { x:G.altarX + 20, y:G.altarY });
  const hp = [first.hp,second.hp];
  const damage = game.evalGame('frostImpactNow() * 2.2');
  game.evalGame('iceSlam({ x:G.altarX, y:G.altarY })');
  for(const [i, boss] of [first,second].entries()) assert.ok(Math.abs(hp[i] - boss.hp - damage) < 1e-8);
  game.killBoss(second);
  assert.equal(G.boss, first);
  assert.equal(G.exitOn, false);
  assert.equal(game.getStageReport().bossDefeated, null);
  assert.equal(G.pendingLevels, 0);
  game.killBoss(second);
  assert.equal(G.pendingLevels, 0);
  game.killBoss(first);
  assert.equal(G.exitOn, true);
  assert.ok(game.getStageReport().bossDefeated >= game.getStageReport().bossActivated);
  assert.equal(G.pendingLevels, 0);
});

test('late roster sizes and quota tiers match the campaign boundaries', () => {
  const game = loadGame(42);
  for(const [stage, count, quota] of [[7,2,1400],[12,3,2057],[17,4,3000],[20,6,3000]]){
    game.G.stage = stage;
    game.startStage();
    game.G.bossSpawned = true;
    game.spawnBoss();
    assert.equal(game.G.bosses.length, count);
    assert.equal(game.evalGame('currentStageGoal().quota'), quota);
  }
});

test('freezing mist creates stationary ice and triggers a boss nova without freezing the boss', () => {
  const game = loadGame(42);
  game.G.stage = 54;
  game.startStage();
  game.spawnBoss();
  const boss = game.G.boss;
  boss.idle = false;
  const before = [boss.x, boss.y];
  const hp = boss.hp;
  game.evalGame(`
    const boss = G.boss;
    const mob = makeZ('walker', boss.x + 55, boss.y, {});
    frostWaveBurst(boss.x - 25, boss.y, 1, true, 1, 160);
    updateFrostWaves(0.31);
  `);
  assert.equal(Boolean(boss.frozen), false);
  assert.deepEqual([boss.x, boss.y], before);
  assert.ok(hp - boss.hp > 1);
  const [block] = game.G.iceBlocks;
  assert.ok(block);
  assert.ok(game.G.iceBlocks.every(blk => !blk.z.boss));
  const position = [block.x, block.y];
  game.evalGame('updateIceBlocks(0.5)');
  assert.deepEqual([block.x, block.y], position);
  game.evalGame('updateIceBlocks(4)');
  assert.equal(block.z.frozen, false);
  assert.ok(game.G.fxWaves.some(wave => wave.t === 0));
});

test('the stage 55 withdrawal guide leads around the wall to the altar', () => {
  const game = loadGame(42);
  const { G } = game;
  G.stage = 55;
  game.startStage();
  Object.assign(G.player, { x:1393.4, y:382.77 });
  G.exitOn = true;
  for(let frame = 0; frame < 1800 && G.state === 'playing'; frame++){
    const target = game.evalGame('exitWaypoint()');
    const dx = target.x - G.player.x, dy = target.y - G.player.y;
    const length = Math.hypot(dx, dy) || 1;
    Object.assign(game.joy, { on:true, dx:dx / length, dy:dy / length });
    game.advanceSimulation(1/60);
  }
  assert.equal(G.state, 'clear');
});

test('v0.68 campaign boss HP is table-driven while the legacy gentle option only shapes the endless trial', () => {
  const normal = loadGame(42);
  const gentle = loadGame(42, '?latehp=gentle');
  for(const stage of [6, 7, 20]){
    normal.G.stage = gentle.G.stage = stage;
    const a = normal.evalGame('bossTotalHp()'), b = gentle.evalGame('bossTotalHp()');
    assert.equal(a, b);
    assert.equal(normal.evalGame('currentStageGoal().quota'), gentle.evalGame('currentStageGoal().quota'));
  }
  const endless = (game) => game.evalGame('G.endless = { wave:1, elders:3, nextElder:0 }; bossTotalHp()');
  /* 无尽试炼仍走 elders 公式，未受主线改动影响 */
  assert.equal(endless(gentle), endless(normal));
});

test('v0.42 rare cards climb a weight ladder and only join after the 7th draw', () => {
  const game = loadGame(42);
  const rareWeights = () => Array.from(game.buildPool().filter(c => c.tag.includes('稀有')), c => [c.ref,c.w]);
  game.G.rareDraws = 1;
  assert.deepEqual(rareWeights(), []);
  game.G.rareDraws = 7;
  assert.deepEqual(rareWeights(), []);
  /* v0.92：首现由第 11 次提前到第 8 次，步长 2→4，封顶 24→44 */
  game.G.rareDraws = 8;
  /* v0.69：血海（稀有加血卡）已移除，稀有池剩四张 */
  assert.deepEqual(rareWeights(), [['dmg',4],['lifesteal',4],['xp',4],['pierce',4]]);
  game.G.rareDraws = 12;
  assert.deepEqual(rareWeights(), [['dmg',20],['lifesteal',20],['xp',20],['pierce',20]]);
  game.G.rareDraws = 18;
  assert.deepEqual(rareWeights(), [['dmg',44],['lifesteal',44],['xp',44],['pierce',44]]);
  game.G.rareDraws = 80;
  assert.deepEqual(rareWeights(), [['dmg',44],['lifesteal',44],['xp',44],['pierce',44]]);
  const killTwo = `
    G.player.hp = G.player.maxHp - 20;
    G.mods.lifesteal = 2;
    for(let i=0;i<2;i++){
      const mob = makeZ('walker',G.altarX,G.altarY,{});
      killZombie(mob,G.zombies.indexOf(mob));
    }
    G.player.maxHp - G.player.hp;
  `;
  assert.equal(game.evalGame(killTwo),18);
  game.startRun(42);
  assert.equal(game.evalGame(killTwo),18);
});

test('the standard and Maskoff number sets keep pressure and healing distinct', () => {
  const normal = loadGame(42);
  const trial = loadGame(42, '?balance=maskoff');
  const setup = `
    G.stage = 20;
    PASSIVES.find(card => card.id === 'lifesteal').apply();
    G.player.hp -= 10;
    const mob = makeZ('walker', G.altarX + 70, G.altarY, {});
    const hp = mob.hp;
    damageZombie(mob, hp, 0, 0, '#FFFFFF', 'sword');
    ({ hp, quota:currentStageGoal().quota, healed:G.stageReport.healed });
  `;
  const a = normal.evalGame(setup), b = trial.evalGame(setup);
  /* v0.38.5：配额与怪血两条曲线已回到 v0.37 原版，标准与 Maskoff 在这两项上相同 */
  assert.equal(a.quota, 3000);
  assert.equal(b.quota, 3000);
  assert.equal(b.hp, a.hp);
  /* v0.63：血食统一为每层 0.5 点/击杀，标准与 Maskoff 两套不再区分 */
  assert.ok(Math.abs(a.healed - 0.5) < 1e-9);
  assert.ok(Math.abs(b.healed - 0.5) < 1e-9);
  assert.equal(trial.evalGame('bossTotalHp()'), normal.evalGame('bossTotalHp()'));
  assert.equal(normal.evalGame('bossTotalHp()'), normal.evalGame('G.stage = 20; bossTotalHp()'));
});

test('Start opens the 20-stage campaign and uses its existing checkpoints', () => {
  const cells = new Map();
  const storage = { getItem:key => cells.get(key), setItem:(key,value) => cells.set(key,value), removeItem:key => cells.delete(key) };
  for (const search of ['', '?trial=sword']) {
    const game = loadGame(42,search,storage,false);
    game.click('btnStart');
    if (game.visible('saveConfirmOv')) game.click('btnSaveConfirm');
    /* v0.93：点开始先弹难度；测试跳过难度与序章，直接走战役开局 */
    game.evalGame("hideOverlay('diffOv'); hideOverlay('startOv'); startPrologue();");
    game.evalGame('openPathPick()');
    game.click('pathCards',0);
    assert.equal(game.CFG.stageCount,20);
    assert.deepEqual({ ...game.evalGame('currentStageGoal()') },{ quota:700,seconds:360 });
    assert.equal(Object.keys(game.G.player.weapons).length,1);
    assert.ok(!game.G.swordTrial);
    game.stageClear();
    game.click('btnNextStage');
    const resumed = loadGame(42,'',storage,false);
    assert.equal(resumed.visible('btnContinueRun'),true);
    resumed.click('btnContinueRun');
    assert.equal(resumed.G.stage,2);
  }
});

test('endless trial death and retry do not access an existing campaign checkpoint', () => {
  const cells = new Map();
  let reads = 0, writes = 0;
  const storage = { getItem(key){ reads++; return cells.get(key); }, setItem(key,val){ writes++; cells.set(key,val); }, removeItem(key){ writes++; cells.delete(key); } };
  const campaign = loadGame(42,'',storage);
  campaign.stageClear();
  campaign.click('btnNextStage');
  const game = loadGame(42,'?seed=42',storage,false);
  const accessAtMenu = [reads,writes];
  const checkpointAtMenu = cells.get('xtzs-campaign-v1');
  assert.equal(game.visible('btnContinueRun'),true);
  assert.equal(game.visible('btnSwordTrial'),true);
  game.click('btnSwordTrial');
  const start = () => {
    assert.equal(game.G.state,'pick');
    game.evalGame("pickPath('sword')");
  };
  start();
  assert.deepEqual({ ...game.G.player.weapons },{ sword:1,frost:1 });
  assert.equal(game.G.swordTrial.nodes.length,2);
  game.evalGame("die('追兵')");
  assert.equal(game.evalGame("document.getElementById('resTitle').textContent"), '止步第 1 波');
  /* v0.95：无尽第 15 波前可用一次广告复活 */
  assert.equal(game.visible('btnRevive'),true);
  game.click('btnRevive');
  assert.equal(game.G.state,'playing');
  assert.equal(game.G.endless.revives,1);
  game.evalGame("die('追兵')");
  assert.equal(game.visible('btnRevive'),false);
  game.click('btnRevive');
  assert.equal(game.G.state,'dead');
  game.click('btnAgain');
  start();
  assert.equal(game.G.endless.wave,1);
  assert.equal(game.G.endless.elders,0);
  assert.equal(game.G.endless.nextElder,174);
  game.evalGame('die()');
  /* v0.95：无尽死亡只写最高纪录（meta），战役检查点内容必须原样不动 */
  assert.equal(cells.get('xtzs-campaign-v1'), checkpointAtMenu, '无尽死亡不得改写战役检查点');
  assert.ok(reads >= accessAtMenu[0]);
  const writesAfterDeath = writes;   /* 无尽死亡允许写一次 meta 最高纪录 */
  game.click('btnResultHome');
  game.click('btnContinueRun');
  assert.equal(game.G.stage,2);
  assert.equal(game.G.endless,null);
  assert.equal(writes,writesAfterDeath);
  assert.equal(loadGame(42,'?renderer=3d',undefined,false).visible('btnSwordTrial'),false);
});

test('endless waves keep spawning during and after recurring elders without resetting the run', () => {
  const game = loadGame(42,'?seed=42',undefined,false);
  game.click('btnSwordTrial');
  game.evalGame("pickPath('sword')");
  const { G } = game;
  const player = G.player;
  const tickAt = time => { G.stageTime = time - 0.01; game.update(0.02); };
  tickAt(60);
  assert.equal(G.endless.wave,2);
  const earlyHp = game.evalGame('stageHpK()');
  tickAt(180);
  const first = G.boss;
  assert.ok(first);
  assert.ok(game.evalGame('stageHpK()') > earlyHp);
  G.spawnT = 0;
  const count = G.zombies.length;
  game.evalGame('updateSpawning(0.02); addXp(1)');
  assert.ok(G.zombies.length > count);
  assert.equal(player.xp,1);
  const survivors = G.zombies.filter(enemy => !enemy.boss);
  game.killBoss(first);
  assert.equal(G.endless.elders,1);
  assert.deepEqual(G.zombies,survivors);
  /* v0.95：长老伏诛会弹补给面板，面板期间战局冻结，跳过后面板关闭再继续推波 */
  assert.equal(game.visible('supplyOv'),true);
  const frozen = G.stageTime;
  game.update(0.5);
  assert.equal(G.stageTime,frozen,'补给面板打开时不得推进战局');
  game.click('btnSupplySkip');
  assert.equal(game.visible('supplyOv'),false);
  assert.equal(G.exitOn,false);
  G.spawnT = 0;
  game.evalGame('updateSpawning(0.02)');
  assert.ok(G.zombies.length > survivors.length);
  tickAt(240);
  assert.equal(G.endless.wave,5);
  assert.equal(G.boss,null);
  G.stageTime = 355;
  game.evalGame(`
    G.endless.wave = 6;
    const gap = stageEnemyCap() - G.zombies.length;
    for(let i = 0; i < gap; i++) makeZ('walker',G.altarX,G.altarY,{});
  `);
  const fullHorde = G.zombies.slice();
  game.evalGame('updateEndless()');
  assert.ok(G.boss.maxHp > first.maxHp);
  assert.deepEqual(G.zombies.filter(enemy => !enemy.boss),fullHorde);
  assert.equal(G.zombies.length,game.evalGame('stageEnemyCap()'));
  assert.equal(G.stage,1);
  assert.equal(G.player,player);
  assert.equal(G.state,'playing');
});

test('long endless runs bound uncollected XP without losing its value', () => {
  const game = loadGame(42,'?seed=42',undefined,false);
  game.click('btnSwordTrial');
  game.evalGame("pickPath('sword')");
  const [drops, remaining, expected] = game.evalGame(`
    let totalXp = 0;
    for(let i = 0; i < 340; i++){
      const z = makeZ('walker',G.altarX,G.altarY,{});
      totalXp += z.xp;
      killZombie(z,G.zombies.indexOf(z));
    }
    [G.gems.length,G.gems.reduce((sum,g) => sum + g.v,0),totalXp];
  `);
  assert.ok(drops < 340);
  assert.ok(Math.abs(remaining - expected) < 1e-8);
});

test('sword trial nodes are reachable, exclusive, and widen only the next sword volley', () => {
  for(const seed of [1, 2, 42, 99, 1234]){
    const game = loadGame(seed, '?trial=sword&renderer=3d');
    const { G } = game;
    const [widen,heal] = G.swordTrial.nodes;
    assert.equal(G.swordTrial.nodes.length, 2);
    assert.equal(game.evalGame('checkpointEnabled()'), false);
    assert.equal(game.evalGame('document.head.children.length'), 0);
    assert.equal(game.evalGame('currentStageGoal().seconds'),180);
    for(const node of [widen,heal]) for(let i=0;i<=60;i++){
      const x = G.player.x + (node.x - G.player.x) * i / 60;
      const y = G.player.y + (node.y - G.player.y) * i / 60;
      assert.equal(game.evalGame(`circleHitsWall(${x},${y},G.player.r)`),false);
    }
    const move = node => Object.assign(G.player,{x:node.x,y:node.y});
    move(widen);
    game.evalGame('updateSwordTrial(2)');
    assert.ok(G.zombies.length > 0);
    move(heal); game.evalGame('updateSwordTrial(1)');
    move(widen); game.evalGame('updateSwordTrial(2)');
    assert.equal(G.swordTrial.chosen,null);
    game.evalGame('updateSwordTrial(1)');
    assert.equal(G.swordTrial.chosen,widen);
    move(heal); game.evalGame('updateSwordTrial(3)');
    assert.equal(G.swordTrial.chosen,widen);
    game.spawnBoss();
    game.evalGame('prepareBossCast(G.boss)');
    const widened = G.boss.cast.volley.length;
    game.evalGame('prepareBossCast(G.boss)');
    assert.equal(G.boss.cast.volley.length - widened,2);
  }
});

test('the optional trial can clear without an activated node and returns to path selection', () => {
  const game = loadGame(42, '?trial=sword');
  const { G } = game;
  const hp = G.player.maxHp;
  Object.assign(G.player,{hp:hp / 2});
  const heal = G.swordTrial.nodes[1];
  Object.assign(G.player,{x:heal.x,y:heal.y});
  game.evalGame('updateSwordTrial(3); updateSwordTrial(3)');
  assert.equal(G.player.hp,hp * 0.75);
  game.startRun(42);
  G.stageTime = 179.99;
  game.update(0.02);
  assert.ok(G.boss);
  assert.equal(game.getStageReport().trigger,'trial');
  game.killBoss(G.boss);
  Object.assign(G.player,{x:G.altarX,y:G.altarY});
  for(let i=0;i<60;i++) game.update(1/60);
  assert.equal(G.state,'clear');
  assert.match(game.evalGame("document.getElementById('clrCombatReport').children[0].children.map(item => item.textContent).join(' ')"), /阵眼 未激活.*霜剑 ×0.*焚雷 ×0/);
  game.click('btnNextStage');
  assert.equal(G.state,'pick');
  assert.equal(G.stage,1);
});

test('frost sword shatters one landed ice shell and hits across, not along, the blade', () => {
  const game = loadGame(42, '?trial=sword');
  const result = game.evalGame(`
    const x=G.altarX,y=G.altarY;
    const shell=makeZ('tank',x,y,{}), across=makeZ('tank',x,y+64,{}), ahead=makeZ('tank',x+84,y,{});
    freezeZombie(shell);
    const before=[across.hp,ahead.hp];
    crackWithSword(shell,{vx:1,vy:0},20);
    const early=G.swordTrial.frostSword;
    G.iceBlocks[0].dropped=true;
    crackWithSword(shell,{vx:1,vy:0},20);
    crackWithSword(shell,{vx:1,vy:0},20);
    [early,G.swordTrial.frostSword,shell.frozen,before[0]-across.hp,before[1]-ahead.hp,G.stageReport.damageBySchool.frost];
  `);
  assert.deepEqual(Array.from(result),[0,1,false,10,0,10]);
});

test('fire thunder adds just one distinct target after normal chain hits', () => {
  const game = loadGame(42, '?trial=sword');
  const result = game.evalGame(`
    const p=G.player; p.x=G.altarX; p.y=G.altarY;
    p.weapons={talisman:1,thunder:1};
    const targets=[20,50,80,110].map(dx=>makeZ('tank',p.x+dx,p.y,{}));
    targets[0].burn=targets[1].burn=1;
    const before=targets.map(z=>z.hp);
    castChain({dmg:8,chain:2,range:150});
    [G.swordTrial.fireThunder,...targets.map((z,i)=>before[i]-z.hp)];
  `);
  assert.deepEqual(Array.from(result),[1,8,8,8,0]);
});

const campaignMode = process.env.XTZS_FULL_CAMPAIGN;
const extendedCampaign = ['all', 'gentle', 'maskoff'].includes(campaignMode);
const swordTrialRun = campaignMode === 'sword-trial';
const campaignVariant = extendedCampaign && campaignMode !== 'all' ? campaignMode : 'default';
// The long Canvas bot is opt-in; the short trial remains a separate CI case.
test(swordTrialRun ? 'sword trial with natural combat' : `${campaignVariant} ${extendedCampaign ? '63' : 'six'}-stage campaign with natural combat`, { skip: !(swordTrialRun || extendedCampaign) }, () => {
  const game = loadGame(42, swordTrialRun ? '?seed=42&trial=sword&auto=1&path=1' : campaignMode === 'gentle' ? '?latehp=gentle' : campaignMode === 'maskoff' ? '?balance=maskoff' : '?campaign=1', undefined, !swordTrialRun);
  if(swordTrialRun) game.evalGame("pickPath('sword')");
  const g = game.G;
  const clears = [];
  const lastStage = swordTrialRun ? 1 : extendedCampaign ? game.CFG.stageCount : 6;
  const maxFrames = 60 * (extendedCampaign ? 36000 : 2400);
  const priorities = { sword:90, dmg:85, cd:80, armor:75, regen:70, move:60 };
  if(swordTrialRun) priorities.frost = 95;
  for (let frame = 0; frame < maxFrames && g.stage <= lastStage && g.state !== 'dead' && g.state !== 'win'; frame++) {
    if (g.state === 'clear') {
      const report = game.getStageReport();
      if(extendedCampaign) assert.ok(g.stageTime - report.bossDefeated <= 120,
        `stage ${g.stage}: extraction took ${Math.round(g.stageTime - report.bossDefeated)} seconds`);
      clears.push([g.stage, Math.round(g.stageTime), g.player.level]);
      if(extendedCampaign && g.stage % 5 === 0) console.log('Cleared stage', g.stage, 'in', Math.round(g.stageTime), 'seconds');
      if(swordTrialRun) break;
      game.click('btnStageAd');
      if (g.state === 'levelup') game.pickCard(0);
      game.click('btnNextStage');
      continue;
    }

    const p = g.player, boss = g.boss;
    const target = g.exitOn ? game.evalGame('exitWaypoint()') : boss && !boss.idle ? boss : { x:g.altarX, y:g.altarY };
    const cx = target.x, cy = target.y;
    const x = cx - p.x, y = cy - p.y;
    let dx = x, dy = y;
    if (!g.exitOn) {
      const distance = Math.hypot(x, y) || 1;
      const targetRadius = boss ? 252 : swordTrialRun ? 160 : 360;
      dx = x / distance * (distance - targetRadius) / 95 - y / distance;
      dy = y / distance * (distance - targetRadius) / 95 + x / distance;
      function avoid(actors, radius, weight) {
        for (const actor of actors) {
          const ex = p.x - actor.x, ey = p.y - actor.y;
          const d = Math.hypot(ex, ey) || 1;
          if (d < radius) {
            dx += ex / d * (radius - d) / weight;
            dy += ey / d * (radius - d) / weight;
          }
        }
      }
      avoid(g.zombies, 174, 66);
      avoid(g.ebull, 85, 17);
    }
    const length = Math.hypot(dx, dy) || 1;
    Object.assign(game.joy, { on:true, dx:dx / length, dy:dy / length });
    game.advanceSimulation(1 / 60);
    if (g.state === 'playing' && g.pendingLevels) {
      game.openUpgrade();
      const ranks = game.cards().map(card => card.kind === 'break' ? 100 : priorities[card.ref] || 0);
      if (ranks.length) game.pickCard(ranks.indexOf(Math.max(...ranks)));
    }
  }
  const result = { clears, state:g.state, stage:g.stage, seconds:Math.round(g.stageTime), hp:Math.round(g.player.hp), exit:g.exitOn, at:[g.player.x,g.player.y], altar:[g.altarX,g.altarY], bosses:g.bosses.map(b=>[b.name,Math.round(b.hp),b.x,b.y,b.idle]), report:game.getStageReport() };
  if(swordTrialRun){
    assert.equal(g.state,'clear',JSON.stringify(result));
    assert.ok(g.stageTime <= 300,JSON.stringify(result));
    assert.equal(g.swordTrial.chosen,null);
    assert.ok(g.swordTrial.frostSword > 0, 'Natural movement should trigger the synergy');
    console.log('Trial clear (seconds, frost sword):', Math.round(g.stageTime), g.swordTrial.frostSword);
    return;
  }
  assert.equal(g.stage, extendedCampaign ? lastStage : lastStage + 1, JSON.stringify(result));
  assert.equal(g.state, extendedCampaign ? 'win' : 'playing', JSON.stringify(result));
  assert.deepEqual(clears.map(([stage]) => stage), Array.from({ length:lastStage }, (_, i) => i + 1));
  console.log('Campaign (stage, seconds, level):', JSON.stringify(clears));
});

test('v0.69 prologue starts at full sword mastery and the stage talk fires when the elders arrive', () => {
  const pro = loadGame(42);
  pro.evalGame('startPrologue()');
  assert.equal(pro.evalGame('G.player.weapons.sword'), 14);
  assert.equal(pro.evalGame("dB('sword')"), 'sw_dao');
  assert.equal(pro.G.player.maxHp, 300);
  assert.equal(pro.G.prologue, true);

  const game = loadGame(42, '?campaign=1&talk=1');
  game.G.stage = 7;
  game.startStage();
  game.G.stageKills = 99999;
  game.evalGame('G.state = "playing"');
  game.update(0);
  /* v0.69：长老一降临就进对白，而不是等打完 */
  assert.equal(game.G.bossSpawned, true);
  assert.equal(game.G.bosses.length, 2);
  assert.equal(game.G.state, 'story');
  assert.ok(game.G.story && game.G.story.list.length >= 2);
  game.evalGame('for(let k=0;k<80 && G.story;k++) storyAdvance()');
  assert.equal(game.G.story, null);
  assert.notEqual(game.G.state, 'story');

  for (const boss of game.G.bosses.slice()) game.killBoss(boss);
  assert.equal(game.G.exitOn, true);
  assert.equal(game.G.story, null, '打完不再播第二遍');
  assert.equal(game.G.pendingLevels, 0, '长老被斩不再白送升级卡');
});

test('v0.70 hp cards collapse to a single 淬血 line capped at six', () => {
  const game = loadGame();
  const ids = game.evalGame('PASSIVES.map(function(p){ return p.id; })');
  assert.equal(ids.includes('hp'), false, '炼体已移除');
  const hp2 = game.evalGame("PASSIVES.filter(function(p){ return p.id === 'hp2'; })[0]");
  assert.equal(hp2.max, 6);
  assert.equal(hp2.rare, undefined);
});

test('v0.70 xp table keeps climbing past level 30 without a hard wall', () => {
  const game = loadGame();
  const need = (lv) => game.evalGame('xpNeedOf(' + lv + ')');
  assert.ok(need(31) > need(30));
  assert.ok(need(31) < need(30) * 1.4, '30 级后不再 ×4');
  assert.ok(need(40) < need(30) * 25);
});

test('v0.70 clearing stage 20 hands over to the next cycle and keeps the build', () => {
  const game = loadGame();
  const { G, CFG } = game;
  G.stage = CFG.stageCount;
  G.player.level = 32;
  G.player.maxHp = 900;
  game.startStage();
  game.stageClear();
  game.click('btnNextStage');
  assert.equal(G.state, 'win');
  assert.equal(G.cycle, 1);
  assert.match(game.evalGame("document.getElementById('btnNextCycle').textContent"), /第 2 周目/);

  game.click('btnNextCycle');
  assert.equal(G.state, 'playing');
  assert.equal(G.cycle, 2);
  assert.equal(G.stage, 1);
  assert.equal(G.player.level, 32, '等级带到二周目');
  assert.equal(G.player.maxHp, 900, '气血上限带到二周目');
  assert.ok(Math.abs(game.evalGame('cycleK()') - 1.45) < 1e-9);
  assert.ok(game.evalGame('bossTotalHp()') > 900);
});

test('v0.70 endless trial stays locked until one cycle is cleared', () => {
  const cells = new Map();
  const storage = {
    getItem: (key) => (cells.has(key) ? cells.get(key) : null),
    setItem: (key, value) => cells.set(key, value),
    removeItem: (key) => cells.delete(key),
  };
  const game = loadGame(7, '?campaign=1&locked=1', storage, false);
  assert.equal(game.evalGame('endlessUnlocked()'), false);
  game.click('btnSwordTrial');
  assert.equal(game.visible('pathOv'), false, '未通关不能进无尽');
  game.evalGame('markCleared(1)');
  assert.equal(game.evalGame('endlessUnlocked()'), true);
  game.click('btnSwordTrial');
  assert.equal(game.visible('pathOv'), true);
});

test('v0.71 rerolls start at two and redraw without spending a level', () => {
  const game = loadGame();
  const { G } = game;
  assert.equal(G.rerolls, 2);
  G.state = 'playing';
  game.addXp(G.player.xpNeed);
  game.evalGame('openUpgradeFromButton()');
  assert.equal(G.state, 'levelup');
  assert.equal(game.visible('rerollRow'), true);
  assert.equal(G.pendingLevels, 0, '开面板时已扣掉这次升级');
  const lvBefore = G.player.level;
  game.click('btnReroll');
  assert.equal(G.rerolls, 1, '刷新消耗一次');
  assert.equal(G.player.level, lvBefore, '刷新不吃升级次数');
  assert.equal(G.state, 'levelup');
  assert.equal(game.cards().length, 4);
  game.click('btnReroll');
  assert.equal(G.rerolls, 0);
  const before = game.cards().map(c => c.id).join(',');
  game.click('btnReroll');
  assert.equal(G.rerolls, 0, '用光了不再扣');
  assert.equal(game.cards().map(c => c.id).join(','), before);
});

test('v0.71 each elder kill grants one reroll and elder fights thin out the mobs', () => {
  const game = loadGame();
  const { G } = game;
  G.state = 'playing';
  game.evalGame('spawnBoss()');
  const boss = G.bosses[0] || G.boss;
  assert.ok(boss);
  const before = G.rerolls;
  game.killBoss(boss);
  assert.equal(G.rerolls, before + 1);

  G.bossSpawned = true;
  assert.equal(game.evalGame('stageEnemyCap()'), 30);
});


test('original trial co-op bridge preserves the solo map, spawn and independent paths, and ticks the world once', () => {
  const solo = loadGame(42, '?trial=sword', undefined, false);
  solo.evalGame('startRun(42)');
  const game = loadGame(42, '', undefined, false);
  game.evalGame('draw=()=>{}');
  assert.equal(game.evalGame("trialCoopBridge.start({seed:42,self:0,host:true,paths:['sword','talisman']})"), true);
  const snapshot = () => JSON.parse(game.evalGame('JSON.stringify(trialCoopBridge.snapshot())'));
  const initial = snapshot();
  assert.deepEqual(initial.map.grid, JSON.parse(solo.evalGame('JSON.stringify(Array.from(grid))')));
  assert.equal(initial.players[0].player.x, solo.G.player.x);
  assert.equal(initial.players[1].player.y, solo.G.player.y);
  assert.deepEqual(initial.players[0].player.weapons, {sword:1,frost:1});
  assert.deepEqual(initial.players[1].player.weapons, {talisman:1,thunder:1});
  game.evalGame('G.zombies=[];G.hazards=[];G.spawnT=100;trialCoopBridge.step(1/60,[{x:1,y:0},{x:0,y:1}]);');
  const next = snapshot();
  assert.ok(next.players[0].player.x > initial.players[0].player.x);
  assert.ok(next.players[1].player.y > initial.players[1].player.y);
  assert.ok(Math.abs(next.world.time - 1 / 60) < 1e-9);
  assert.ok(Math.abs(next.world.stageTime - 1 / 60) < 1e-9);
  game.evalGame('last=0;loop(1000/60)');
  assert.equal(snapshot().world.time, next.world.time, 'the ordinary render loop must not double tick co-op');
});

test('original trial co-op card authority keeps offers isolated and rejects stale choices while the world waits', () => {
  const game = loadGame(7, '', undefined, false);
  game.evalGame("trialCoopBridge.start({seed:7,self:0,host:true,paths:['sword','thunder']}); coopPlayers.forEach(actor=>actor.fields.pendingLevels=1); G.pendingLevels=1;");
  assert.equal(game.evalGame("trialCoopBridge.command(0,{kind:'upgrade'})"), true);
  assert.equal(game.evalGame("trialCoopBridge.command(1,{kind:'upgrade'})"), true);
  const offers = JSON.parse(game.evalGame('JSON.stringify(trialCoopBridge.snapshot().players.map(p=>p.offer))'));
  assert.notEqual(offers[0].offerId, offers[1].offerId);
  const oldTime = game.G.time;
  game.evalGame('trialCoopBridge.step(1,[{x:1},{y:1}])');
  assert.equal(game.G.time, oldTime);
  const card = offers[1].cards.find(card => card.kind === 'up' && card.ref === 'thunder') || offers[1].cards.find(card=>card.kind==='up');
  assert.ok(card);
  const before = JSON.parse(game.evalGame('JSON.stringify(trialCoopBridge.snapshot().players.map(p=>p.player.weapons))'));
  const choose = `trialCoopBridge.command(1,${JSON.stringify({kind:'choose',offerId:offers[1].offerId,id:card.id})})`;
  assert.equal(game.evalGame(choose), true);
  assert.equal(game.evalGame(choose), false);
  const after = JSON.parse(game.evalGame('JSON.stringify(trialCoopBridge.snapshot().players.map(p=>p.player.weapons))'));
  assert.deepEqual(after[0], before[0]);
  assert.equal(after[1][card.ref], before[1][card.ref] + 1);
  assert.equal(game.G.state, 'levelup', 'the other player still has an offer');
  assert.equal(game.evalGame(`trialCoopBridge.command(0,${JSON.stringify({kind:'choose',offerId:offers[0].offerId,id:offers[0].cards[0].id})})`), true);
  assert.equal(game.G.state, 'playing');
});

test('original trial co-op snapshot applies remote combat and offers without executing guest spells or saves', () => {
  let writes = 0;
  const storage = { getItem:() => null, setItem:() => writes++, removeItem:() => writes++ };
  const host = loadGame(18, '', storage, false);
  const guest = loadGame(18, '', storage, false, { ...desktop, globals:{
    Path2D:class { constructor() { return new Proxy({}, { get:() => noop }); } },
  } });
  host.evalGame("trialCoopBridge.start({seed:18,self:0,host:true,paths:['sword','qi']})");
  guest.evalGame("trialCoopBridge.start({seed:18,self:1,host:false,paths:['sword','qi']});ctx.measureText=()=>({width:1});let bridgeDraws=0;const originalCoopDraw=draw;draw=()=>{bridgeDraws++;originalCoopDraw()}");
  const baseline = writes;
  host.evalGame('G.zombies=[];G.hazards=[];G.spawnT=100;trialCoopBridge.step(1/60,[{x:1},{y:1}]);const guestUpgradeContext=coopEnter(1);G.pendingLevels=1;guestUpgradeContext();trialCoopBridge.command(1,{kind:"upgrade"})');
  let state = JSON.parse(host.evalGame('JSON.stringify(trialCoopBridge.snapshot())'));
  assert.equal(guest.evalGame(`trialCoopBridge.apply(${JSON.stringify(state)})`), true);
  assert.equal(guest.G.time, host.G.time);
  assert.equal(guest.evalGame('bridgeDraws'), 1, 'applying state uses the original draw entry point');
  assert.equal(guest.G.player.y, state.players[1].player.y);
  assert.equal(guest.evalGame('trialCoopBridge.step(1,[])'), false);
  assert.equal(guest.evalGame('trialCoopBridge.apply({version:1})'), false);
  guest.evalGame('let sentCoopCommand=null;trialCoopBridge.setCommandSender(command=>sentCoopCommand=command);pickCard(pendingCards[0])');
  const command = JSON.parse(guest.evalGame('JSON.stringify(sentCoopCommand)'));
  assert.equal(command.kind, 'choose');
  assert.equal(command.slot, 1);
  assert.equal(command.offerId, state.players[1].offer.offerId);
  assert.equal(guest.evalGame('trialCoopBridge.offer().offerId'), command.offerId, 'guest never applies a local card');
  assert.equal(host.evalGame(`trialCoopBridge.command(1,${JSON.stringify(command)})`), true);
  state = JSON.parse(host.evalGame('JSON.stringify(trialCoopBridge.snapshot())'));
  assert.equal(guest.evalGame(`trialCoopBridge.apply(${JSON.stringify(state)})`), true);
  assert.equal(guest.evalGame('trialCoopBridge.offer()'), null);
  guest.evalGame('saveCheckpoint(2);trialCoopBridge.stop()'); host.evalGame('saveCheckpoint(2);trialCoopBridge.stop()');
  assert.equal(writes, baseline);
  assert.equal(guest.G.state, 'menu');
});

test('original trial co-op targets the nearest survivor, hits both players and shares one original channel and exit', () => {
  const game = loadGame(27, '', undefined, false);
  game.evalGame("trialCoopBridge.start({seed:27,self:0,host:true});G.hazards=[];G.zombies=[];G.spawnT=100;coopPlayers[0].player.inv=0;coopPlayers[1].player.inv=0;G.warns=[{x:G.player.x,y:G.player.y,r:80,t:0,delay:0,dmg:5,color:'#fff'}];trialCoopBridge.step(1/60,[])");
  assert.ok(game.evalGame('coopPlayers.every(actor=>actor.player.hp<actor.player.maxHp)'));
  game.evalGame("coopPlayers[0].player.hp=0;die('first');");
  assert.equal(game.G.state, 'playing');
  assert.equal(game.evalGame('coopNearest(coopPlayers[0].player)'), 1);
  game.evalGame('const trialNode=G.swordTrial.nodes[0];coopPlayers.forEach(actor=>{actor.player.hp=actor.player.maxHp;actor.player.x=trialNode.x;actor.player.y=trialNode.y});trialCoopBridge.step(1/60,[])');
  assert.ok(game.evalGame('G.swordTrial.nodes[0].progress <= 1/60 + 1e-9'));
  game.evalGame('G.exitOn=true;G.bossSpawned=true;G.boss=null;G.zombies=[];coopPlayers[0].player.hp=0;coopPlayers[1].player.x=G.altarX;coopPlayers[1].player.y=G.altarY;for(let i=0;i<60;i++)trialCoopBridge.step(1/60,[])');
  assert.equal(game.G.state, 'clear');
  assert.equal(game.evalGame('trialCoopBridge.snapshot().state'), 'clear');
});

test('original trial co-op projectiles resolve using their owner mods rather than the local player', () => {
  const game = loadGame(81, '', undefined, false);
  game.evalGame("trialCoopBridge.start({seed:81,self:0,host:true});G.hazards=[];G.zombies=[];G.spawnT=100;coopPlayers[0].mods.dmg=1;coopPlayers[1].mods.dmg=3;coopPlayers.forEach(actor=>{actor.player.weapons={};actor.player.cds={}});const target=makeZ('walker',G.player.x+80,G.player.y,{});target.hp=target.maxHp=1000;target.idle=false;G.bullets.push({owner:1,x:target.x,y:target.y,px:target.x,py:target.y,vx:0,vy:0,life:1,hit:[],r:4,pierce:0,dmg:10,kind:'sword',color:'#fff'});trialCoopBridge.step(1/60,[])");
  assert.equal(game.evalGame('G.zombies[0].hp'), 970);
  assert.equal(game.G.mods.dmg, 1);
});


test('original trial co-op sustained zones and burn procs keep the caster context and all-team death is terminal', () => {
  const game = loadGame(93, '', undefined, false);
  game.evalGame("trialCoopBridge.start({seed:93,self:0,host:true});G.zombies=[];G.hazards=[];G.spawnT=100;coopPlayers.forEach(actor=>{actor.player.weapons={};actor.player.cds={};actor.player.inv=0});coopPlayers[1].mods.dmg=3;const zoneTarget=makeZ('tank',G.player.x+100,G.player.y,{});zoneTarget.hp=zoneTarget.maxHp=1000;zoneTarget.idle=false;G.zones.push({owner:1,x:zoneTarget.x,y:zoneTarget.y,r:100,t:0,ttl:2,tick:0,dmg:10,kind:'strace'});trialCoopBridge.step(1/60,[])");
  assert.equal(game.evalGame('G.zombies[0].hp'), 970);
  game.evalGame("const restoreBurnOwner=coopEnter(1);setBurnDamage(G.zombies[0],12);restoreBurnOwner();setBurnDamage(G.zombies[0],3)");
  assert.equal(game.evalGame('G.zombies[0].burnOwner'), 1, 'a weaker burn must not steal the stronger caster context');
  game.evalGame("G.zones=[];G.zombies=[];const contact=makeZ('walker',G.player.x,G.player.y,{});contact.idle=false;contact.atkCd=0;trialCoopBridge.step(1/60,[])");
  assert.equal(game.evalGame('coopPlayers[0].player.hp'), game.evalGame('coopPlayers[1].player.hp'));
  assert.ok(game.evalGame('coopPlayers[0].player.hp < coopPlayers[0].player.maxHp'));
  game.evalGame("coopPlayers[0].player.hp=0;die('first');");
  assert.equal(game.G.state, 'playing');
  game.evalGame("coopPlayers[1].player.hp=0;die('second')");
  assert.equal(game.G.state, 'dead');
  assert.equal(game.evalGame('trialCoopBridge.snapshot().state'), 'over');
  game.click('btnRevive');
  assert.equal(game.G.state, 'dead', 'solo revival cannot mutate a co-op match');
});

test('original trial co-op pause and reroll are authoritative and original result buttons leave the match', () => {
  const game = loadGame(15, '', undefined, false);
  game.evalGame("trialCoopBridge.start({seed:15,self:0,host:true});G.pendingLevels=1;trialCoopBridge.command(0,{kind:'upgrade'});const oldOfferId=trialCoopBridge.offer().offerId");
  assert.equal(game.evalGame("trialCoopBridge.command(0,{kind:'reroll',offerId:oldOfferId})"), true);
  assert.equal(game.evalGame("trialCoopBridge.command(0,{kind:'choose',offerId:oldOfferId,index:0})"), false);
  assert.equal(game.evalGame("trialCoopBridge.command(0,{kind:'choose',offerId:trialCoopBridge.offer().offerId,index:0})"), true);
  game.evalGame("trialCoopBridge.command(1,{kind:'pause',paused:true});trialCoopBridge.step(1,[])");
  assert.equal(game.G.time, 0);
  assert.equal(game.G.state, 'manualPause');
  game.evalGame("trialCoopBridge.command(1,{kind:'pause',paused:false});G.state='clear'");
  game.click('btnNextStage');
  assert.equal(game.evalGame('trialCoopBridge.isActive()'), false);
  assert.equal(game.G.state, 'menu');
});
