(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.XTZSTapCoopArena = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const VERSION = 6;
  const LIMIT = 2 * 1024 * 1024;
  const INITIAL_PART_SIZE = 1300;
  const LIVE_PART_SIZE = 700;
  const MAX_PARTS = 1024;
  const partSize = base => base === 0 ? INITIAL_PART_SIZE : LIVE_PART_SIZE;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const safeKey = key => !['__proto__', 'prototype', 'constructor'].includes(String(key));
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function readInput(raw) {
    if (!record(raw) || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
    const x = Math.max(-1, Math.min(1, raw.x)), y = Math.max(-1, Math.min(1, raw.y));
    const length = Math.max(1, Math.hypot(x, y));
    return { x:x / length, y:y / length };
  }

  // ASCII JSON makes the same bounded codec available in browsers and Node, without dependencies.
  function pack(value) {
    const text = JSON.stringify(value).replace(/[^\x00-\x7f]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
    if (text.length > LIMIT) throw new Error('试炼状态过大，无法同步。');
    const dict = new Map(), codes = [];
    let next = 128, word = '';
    for (const char of text) {
      const joined = word + char;
      if (joined.length === 1 || dict.has(joined)) word = joined;
      else {
        codes.push(word.length === 1 ? word.charCodeAt(0) : dict.get(word));
        if (next < 65536) dict.set(joined, next++);
        word = char;
      }
    }
    if (word) codes.push(word.length === 1 ? word.charCodeAt(0) : dict.get(word));
    let result = '';
    const bytes = codes.flatMap(code => [code >> 8, code & 255]);
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      result += alphabet[n >> 18] + alphabet[n >> 12 & 63] + (i + 1 < bytes.length ? alphabet[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? alphabet[n & 63] : '=');
    }
    return result;
  }

  function unpack(text) {
    if (typeof text !== 'string' || text.length > MAX_PARTS * INITIAL_PART_SIZE || text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
    const bytes = [];
    for (let i = 0; i < text.length; i += 4) {
      const n = (alphabet.indexOf(text[i]) << 18) | (alphabet.indexOf(text[i + 1]) << 12) | (Math.max(0, alphabet.indexOf(text[i + 2])) << 6) | Math.max(0, alphabet.indexOf(text[i + 3]));
      bytes.push(n >> 16 & 255);
      if (text[i + 2] !== '=') bytes.push(n >> 8 & 255);
      if (text[i + 3] !== '=') bytes.push(n & 255);
    }
    if (!bytes.length || bytes.length % 2) return null;
    const dict = [], output = [];
    let next = 128, before = '', size = 0;
    for (let i = 0; i < bytes.length; i += 2) {
      const code = bytes[i] * 256 + bytes[i + 1];
      const word = code < 128 ? String.fromCharCode(code) : dict[code] || (code === next && before ? before + before[0] : null);
      if (!word || (size += word.length) > LIMIT) return null;
      output.push(word);
      if (before && next < 65536) dict[next++] = before + word[0];
      before = word;
    }
    try { return JSON.parse(output.join('')); } catch { return null; }
  }

  function diff(before, after, path = [], changes = []) {
    if (before === after) return changes;
    if (Array.isArray(before) && Array.isArray(after) && before.length === after.length || record(before) && record(after)) {
      for (const key of Object.keys(after)) {
        if (!safeKey(key)) throw new Error('Invalid state key');
        diff(before[key], after[key], [...path, Array.isArray(after) ? +key : key], changes);
      }
      for (const key of Object.keys(before)) if (!(key in after)) changes.push([[...path, key]]);
    } else changes.push([path, after]);
    return changes;
  }

  function patch(before, changes) {
    if (!Array.isArray(changes) || changes.length > 100000) return null;
    let state = JSON.parse(JSON.stringify(before));
    for (const change of changes) {
      if (!Array.isArray(change) || change.length < 1 || change.length > 2 || !Array.isArray(change[0]) || change[0].length > 32 || !change[0].every(key => (typeof key === 'string' || Number.isInteger(key)) && safeKey(key))) return null;
      const [path, value] = change;
      if (!path.length) { if (change.length !== 2) return null; state = value; continue; }
      let node = state;
      for (const key of path.slice(0, -1)) {
        if (node == null || typeof node !== 'object' || !Object.hasOwn(node, key)) return null;
        node = node[key];
      }
      if (node == null || typeof node !== 'object') return null;
      if (change.length === 1) delete node[path.at(-1)];
      else node[path.at(-1)] = value;
    }
    return state;
  }

  function createSender() {
    let id = 0, acknowledged = 0, baseline = null, pending = null, part = 0;
    return {
      get pending() { return pending !== null; },
      acknowledge(value) {
        if (pending && value === pending.id) {
          acknowledged = value; baseline = pending.state; pending = null; part = 0;
        }
      },
      next(state, commandAck = 0) {
        if (!pending) {
          const clean = JSON.parse(JSON.stringify(typeof state === 'function' ? state() : state, (_key, value) =>
            typeof value === 'number' && Number.isFinite(value) && !Number.isInteger(value)
              ? Math.round(value * 1000) / 1000 : value));
          const text = pack(baseline === null ? { full:clean } : { changes:diff(baseline, clean) });
          const total = Math.ceil(text.length / partSize(acknowledged));
          if (total > MAX_PARTS) throw new Error('试炼状态超过联机容量。');
          pending = { id:++id, state:clean, text, total };
        }
        const size = partSize(acknowledged);
        return { v:VERSION, id:pending.id, base:acknowledged, part, total:pending.total,
          text:pending.text.slice(part * size, (part + 1) * size), commandAck };
      },
      sent() { if (pending) part = (part + 1) % pending.total; },
    };
  }

  function createReceiver(apply) {
    let acknowledged = 0, baseline = null, pending = null;
    return {
      get acknowledged() { return acknowledged; },
      receive(raw) {
        if (!record(raw) || raw.v !== VERSION || !Number.isSafeInteger(raw.id) || raw.id <= 0 || !Number.isSafeInteger(raw.base) || raw.base < 0 || !Number.isInteger(raw.total) || raw.total < 1 || raw.total > MAX_PARTS || !Number.isInteger(raw.part) || raw.part < 0 || raw.part >= raw.total || typeof raw.text !== 'string' || raw.text.length > partSize(raw.base)) return false;
        if (raw.id <= acknowledged) return raw.id === acknowledged;
        if (raw.base !== acknowledged || pending && raw.id < pending.id) return false;
        if (!pending || pending.id !== raw.id) pending = { id:raw.id, total:raw.total, parts:new Map() };
        if (pending.total !== raw.total) return false;
        pending.parts.set(raw.part, raw.text);
        if (pending.parts.size !== pending.total) return true;
        const payload = unpack(Array.from({ length:pending.total }, (_, i) => pending.parts.get(i)).join(''));
        const state = record(payload) && Object.hasOwn(payload, 'full') && raw.base === 0 ? payload.full : record(payload) && baseline !== null ? patch(baseline, payload.changes) : null;
        if (!record(state) || apply(state) === false) { pending = null; return false; }
        baseline = state; acknowledged = raw.id; pending = null;
        return true;
      },
    };
  }

  return { VERSION, readInput, pack, unpack, diff, patch, createSender, createReceiver };
});
