(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (typeof define === 'function' && define.amd) define([], factory);
  else root.XTZSTapCoopArena = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;
  const WIDTH = 960;
  const HEIGHT = 540;
  const HZ = 30;
  const MAX_STEP_TICKS = 8;
  const MAX_TICKS = 120 * HZ;
  const PLAYER_HP = 8;
  const PLAYER_RADIUS = 14;
  const PLAYER_SPEED = 185 / HZ;
  const ATTACK_RADIUS = 96;
  const ATTACK_COOLDOWN = 12;
  const ATTACK_VISIBLE = 4;
  const CONTACT_RADIUS = 23;
  const HIT_COOLDOWN = 18;
  const WAVE_BREAK = 45;
  const WAVES = [4, 6, 8, 10];
  const ENTRY_POINTS = [
    [24, 270], [936, 270], [480, 24], [480, 516], [200, 24],
    [760, 516], [760, 24], [200, 516], [24, 100], [936, 440],
  ];
  const NEUTRAL = { x: 0, y: 0, attack: false };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const waveHP = wave => wave < 3 ? 2 : 3;

  function readInput(raw) {
    if (!record(raw)) return null;
    const { x, y, attack } = raw;
    if (!Number.isFinite(x) || !Number.isFinite(y) || typeof attack !== 'boolean') return null;
    const dx = clamp(x, -1, 1);
    const dy = clamp(y, -1, 1);
    const length = Math.hypot(dx, dy);
    const scale = length > 1 + Number.EPSILON ? length : 1;
    return { x: dx / scale || 0, y: dy / scale || 0, attack };
  }

  // Full render state, not a checkpoint for resuming authority. Readers take decoded JSON.
  function readSnapshot(raw) {
    if (!record(raw)) return null;
    const { v, width, height, tick, wave, waves, status, nextWave, players, enemies } = raw;
    if (v !== VERSION || width !== WIDTH || height !== HEIGHT || waves !== WAVES.length ||
        !integer(tick, 0, MAX_TICKS) || !integer(wave, 1, waves) || !integer(nextWave, 0, WAVE_BREAK) ||
        !['playing', 'won', 'lost'].includes(status) || !Array.isArray(players) || players.length !== 2 ||
        !Array.isArray(enemies) || enemies.length > WAVES[wave - 1]) return null;

    const cleanPlayers = [];
    for (const player of players) {
      if (!record(player)) return null;
      const { x, y, hp, attackTicks } = player;
      if (!integer(x, PLAYER_RADIUS, WIDTH - PLAYER_RADIUS) || !integer(y, PLAYER_RADIUS, HEIGHT - PLAYER_RADIUS) ||
          !integer(hp, 0, PLAYER_HP) || !integer(attackTicks, 0, hp > 0 ? ATTACK_VISIBLE : 0)) return null;
      cleanPlayers.push({ x, y, hp, attackTicks });
    }
    const cleanEnemies = [];
    let lastId = 0;
    for (const enemy of enemies) {
      if (!record(enemy)) return null;
      const { id, x, y, hp, strikeTick } = enemy;
      if (!integer(id, lastId + 1, WAVES[wave - 1]) || !integer(x, 0, WIDTH) || !integer(y, 0, HEIGHT) ||
          !integer(hp, 1, waveHP(wave)) || (strikeTick != null && !integer(strikeTick, 1, tick))) return null;
      cleanEnemies.push(strikeTick == null ? { id, x, y, hp } : { id, x, y, hp, strikeTick });
      lastId = id;
    }

    const alive = cleanPlayers.some(player => player.hp > 0);
    if (status === 'playing') {
      if (!alive || tick === MAX_TICKS || (nextWave > 0) !== (enemies.length === 0) ||
          (wave === waves && nextWave > 0)) return null;
    } else if (nextWave !== 0 || (status === 'won'
      ? !alive || wave !== waves || enemies.length !== 0
      : alive && tick !== MAX_TICKS)) return null;
    return { v, width, height, tick, wave, waves, status, nextWave, players: cleanPlayers, enemies: cleanEnemies };
  }

  function create() {
    const players = [420, 540].map(x => ({ x, y: HEIGHT / 2, hp: PLAYER_HP, attackTicks: 0, attackWait: 0, hitWait: 0 }));
    let tick = 0;
    let wave = 1;
    let status = 'playing';
    let nextWave = 0;
    let remainder = 0;
    let enemies = spawnWave();

    function spawnWave() {
      return ENTRY_POINTS.slice(0, WAVES[wave - 1]).map(([x, y], index) => ({ id: index + 1, x, y, hp: waveHP(wave) }));
    }

    function updatePlayers(inputs) {
      for (let i = 0; i < players.length; i++) {
        const player = players[i];
        if (!player.hp) continue;
        const input = inputs[i];
        player.x = clamp(player.x + input.x * PLAYER_SPEED, PLAYER_RADIUS, WIDTH - PLAYER_RADIUS);
        player.y = clamp(player.y + input.y * PLAYER_SPEED, PLAYER_RADIUS, HEIGHT - PLAYER_RADIUS);
        if (player.attackWait) player.attackWait--;
        if (player.attackTicks) player.attackTicks--;
        if (player.hitWait) player.hitWait--;
      }
      for (let i = 0; i < players.length; i++) {
        const player = players[i];
        if (!player.hp || !inputs[i].attack || player.attackWait) continue;
        player.attackWait = ATTACK_COOLDOWN;
        player.attackTicks = ATTACK_VISIBLE;
        for (const enemy of enemies) {
          if (enemy.hp > 0 && distance(player, enemy) <= ATTACK_RADIUS) enemy.hp--;
        }
      }
      enemies = enemies.filter(enemy => enemy.hp > 0);
    }

    function updateEnemies() {
      const speed = (49 + wave * 9) / HZ;
      for (const enemy of enemies) {
        // In the open arena, seek the nearest living player; ties favor slot zero.
        let target;
        let range = Infinity;
        for (const player of players) {
          if (!player.hp) continue;
          const candidate = distance(player, enemy);
          if (candidate < range) {
            target = player;
            range = candidate;
          }
        }
        if (!target) break;
        if (range > CONTACT_RADIUS) {
          const travel = Math.min(speed, range - CONTACT_RADIUS) / range;
          enemy.x += (target.x - enemy.x) * travel;
          enemy.y += (target.y - enemy.y) * travel;
        }
        if (range <= CONTACT_RADIUS + speed && !target.hitWait) {
          enemy.strikeTick = tick;
          target.hp--;
          target.hitWait = HIT_COOLDOWN;
          if (!target.hp) target.attackTicks = 0;
        }
      }
    }

    function update(inputs) {
      tick++;
      updatePlayers(inputs);
      updateEnemies();
      if (enemies.length === 0 && wave === WAVES.length) status = 'won';
      else if (tick === MAX_TICKS || players.every(player => !player.hp)) status = 'lost';
      if (status !== 'playing') nextWave = 0;
      else if (enemies.length === 0) {
        if (nextWave === 0) nextWave = WAVE_BREAK;
        else if (--nextWave === 0) {
          wave++;
          enemies = spawnWave();
        }
      }
    }

    // dt is seconds. Catch-up is capped; the caller supplies current held controls by slot.
    function step(dt, inputs) {
      if (status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      const controls = Array.isArray(inputs)
        ? [readInput(inputs[0]) || NEUTRAL, readInput(inputs[1]) || NEUTRAL]
        : [NEUTRAL, NEUTRAL];
      const elapsed = remainder + Math.min(dt, MAX_STEP_TICKS / HZ) * HZ;
      const ticks = Math.floor(elapsed + 1e-9);
      remainder = Math.max(0, elapsed - ticks);
      for (let i = 0; i < ticks && status === 'playing'; i++) update(controls);
    }

    function snapshot() {
      const position = ({ x, y }) => ({ x: Math.round(x), y: Math.round(y) });
      return {
        v: VERSION, width: WIDTH, height: HEIGHT, tick, wave, waves: WAVES.length, status, nextWave,
        players: players.map(player => ({ ...position(player), hp: player.hp, attackTicks: player.attackTicks })),
        enemies: enemies.map(enemy => ({
          id: enemy.id, ...position(enemy), hp: enemy.hp,
          ...(enemy.strikeTick ? { strikeTick:enemy.strikeTick } : {}),
        })),
      };
    }

    return { step, snapshot };
  }

  return { create, readInput, readSnapshot };
});
