'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { makeEmbeddedHtml } = require('../build-h5.cjs');

const source = readFileSync(join(__dirname, '..', '仙途追杀.html'), 'utf8');
const packaged = makeEmbeddedHtml(source, undefined, { startupLogin:true });
function boot(html, tap, reduce = false) {
  const nodes = new Map();
  let focused, frames = 0, timerId = 0;
  const timers = new Map();
  const noop = () => {};
  const canvas = new Proxy({}, { get:() => noop });
  function element(className = '', hidden = false) {
    const classes = new Set(className.split(/\s+/));
    const handlers = new Map();
    return {
      hidden, style:{}, children:[],
      classList:{
        contains:name => classes.has(name), add:name => classes.add(name), remove:name => classes.delete(name),
        toggle(name, force = !classes.has(name)) { return force ? classes.add(name) : classes.delete(name); },
      },
      addEventListener(type, fn) { handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
      click() { if(!this.disabled) for (const fn of handlers.get('click') ?? []) fn.call(this); },
      appendChild(child) { this.children.push(child); },
      getContext:() => canvas,
      setAttribute:noop, querySelector:() => null,
      focus() { focused = this.id; },
    };
  }
  for (const [tag] of html.slice(0, html.indexOf('<script>')).matchAll(/<[a-z][^<>]*\bid="[^"]+"[^<>]*>/gi)) {
    const id = tag.match(/\sid="([^"]+)"/)[1];
    const classes = tag.match(/\sclass="([^"]*)"/)?.[1];
    nodes.set(id, Object.assign(element(classes, /\shidden(?=\s|>)/.test(tag)), { id }));
  }
  const get = id => nodes.get(id) ?? null;
  const context = vm.createContext({
    tap, URLSearchParams, performance, location:{ search:'' },
    localStorage:{ getItem:() => null, setItem:noop },
    innerWidth:1280, innerHeight:720,
    addEventListener:noop, setInterval:noop, getComputedStyle:() => ({}),
    matchMedia:() => ({ matches:reduce }),
    setTimeout(fn, ms) { if([15000, 650, 250].includes(ms)) timers.set(++timerId, fn); return timerId; },
    clearTimeout:id => timers.delete(id),
    requestAnimationFrame() { frames++; },
    document:{
      getElementById:get, createElement:() => element(),
      querySelectorAll:() => [...nodes.values()].filter(node => node.classList.contains('overlay') && !node.classList.contains('hidden')),
      head:element(), body:element(), addEventListener:noop,
    },
  });
  context.window = context;
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) vm.runInContext(script, context);
  return { get, evaluate:code => vm.runInContext(code, context), get focus(){ return focused; }, get frames(){ return frames; },
    expire() { for(const fn of [...timers.values()]) fn(); } };
}

test('TapTap requires an explicit successful startup login before the game can launch', () => {
  const requests = [];
  const game = boot(packaged, { login:options => requests.push(options) });
  const login = game.get('btnTapStartupLogin');
  const screen = game.get('tapStartup');
  const stage = game.get('stage');
  assert.equal(game.get('tapStartupBrand').src, './taptap-startup/login.svg');
  assert.equal(game.evaluate('cloudSaveRelease'), null);
  assert.equal(screen.hidden, false);
  assert.equal(stage.inert, true);
  assert.equal(game.focus, login.id);
  assert.equal(requests.length, 0);
  assert.equal(game.frames, 0);
  game.get('btnStart').click();
  game.evaluate('startRun()');
  assert.equal(game.get('diffOv').classList.contains('hidden'), true);
  assert.equal(game.evaluate('G.state'), 'menu');

  login.click();
  login.click();
  assert.equal(requests.length, 1);
  requests[0].success({ code:'  ' });
  assert.equal(screen.hidden, false);
  assert.equal(login.disabled, false);
  login.click();
  requests[1].success({ code:'fixture' });
  requests[1].success({ code:'duplicate' });
  assert.equal(game.get('tapStartupStatus').textContent, 'TapTap 登录成功');
  assert.equal(screen.hidden, false);
  assert.equal(screen.classList.contains('entering'), true);
  assert.equal(stage.inert, true);
  assert.equal(game.focus, screen.id);
  game.get('btnStart').click();
  assert.equal(game.get('diffOv').classList.contains('hidden'), true);
  game.expire();
  assert.equal(screen.hidden, true);
  assert.equal(stage.classList.contains('taptap-menu-entering'), false);
  assert.equal(stage.inert, false);
  assert.equal(game.focus, 'btnStart');
  assert.equal(game.frames, 1);
  game.get('btnStart').click();
  assert.equal(game.get('diffOv').classList.contains('hidden'), false);
});

test('TapTap failures, cancellation and timeout allow retry without accepting stale success', () => {
  const requests = [];
  const tap = {};
  const game = boot(packaged, tap, true);
  const login = game.get('btnTapStartupLogin');
  const status = game.get('tapStartupStatus');
  const cancel = game.get('btnTapStartupCancel');
  login.click();
  assert.match(status.textContent, /暂不可用/);
  tap.login = options => requests.push(options);
  login.click();
  assert.equal(game.focus, cancel.id);
  cancel.click();
  assert.match(status.textContent, /已取消/);
  login.click();
  requests[0].success({ code:'stale' });
  assert.equal(login.disabled, true);
  game.expire();
  assert.match(status.textContent, /超时/);
  login.click();
  requests[2].fail({ errMsg:'login:fail cancel' });
  assert.match(status.textContent, /已取消/);
  assert.equal(game.get('tapStartup').hidden, false);
  login.click();
  requests[3].success({ code:'current' });
  assert.equal(game.get('tapStartup').classList.contains('entering'), false);
  assert.equal(status.textContent, 'TapTap 登录成功');
  game.expire();
  assert.equal(game.get('tapStartup').hidden, true);
});

test('standalone and hostless pages still open the original menu directly', () => {
  const desktop = boot(source, { login:() => assert.fail('standalone should not use the bridge') });
  const hostless = boot(packaged);
  for(const game of [desktop, hostless]){
    assert.equal(game.get('tapStartup').hidden, true);
    assert.equal(game.frames, 1);
    game.get('btnStart').click();
    assert.equal(game.get('diffOv').classList.contains('hidden'), false);
  }
  assert.equal(desktop.evaluate('typeof window.__dev'), 'object');
  assert.equal(hostless.evaluate('typeof window.__dev'), 'undefined');
});
