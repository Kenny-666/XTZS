const GameRules = (() => {
  const TRIAL_MAP = Object.freeze({ TILE:44, COLS:80, ROWS:62 });

  function trialEntrance({ TILE, ROWS } = TRIAL_MAP){
    return { x:6 * TILE + 20, y:(ROWS >> 1) * TILE };
  }

  function randomStream(seed, name) {
    let state = 2166136261;
    for (const char of `${seed}:${name}`) {
      state = Math.imul(state ^ char.charCodeAt(0), 16777619);
    }
    return function random() {
      state = (state + 0x6d2b79f5) | 0;
      let value = Math.imul(state ^ (state >>> 15), state | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function drawWeighted(pool, count, random) {
    const remaining = Array.from(new Map(pool.map(card => [card.id, card])).values());
    const cards = [];
    while (remaining.length && cards.length < count) {
      const total = remaining.reduce((sum, card) => sum + card.w, 0);
      if (total <= 0) break;
      let roll = random() * total;
      const index = remaining.findIndex(card => (roll -= card.w) < 0);
      if (index < 0) break;
      cards.push(remaining.splice(index, 1)[0]);
    }
    return cards;
  }

  function enemyWeights(progress, stage, heat, ranged) {
    return [
      { id:'tank', w: progress > 0.3 ? 0.08 + progress * 0.12 + heat * 0.18 + 0.08 * (stage - 1) : 0 },
      { id:'runner', w:0.27 + progress * 0.1 },
      { id:'mage', w:ranged ? 0.1 : 0 },
      { id:'walker', w:0.4 },
    ];
  }

  function bossVolley(kind, direction, phase, sequence, gap = 1) {
    const count = phase === 2 ? 11 : 7;
    const openLane = phase === 2 ? (sequence % 2 ? 2 : -2) : 0;
    return Array.from({ length:count }, (_, i) => i - (count - 1) / 2)
      .filter(offset => kind !== 'swordLanes' || Math.abs(offset - openLane) > gap)
      .map(offset => direction + offset * 0.21);
  }

  function bossAreas(kind, x, y, direction, phase) {
    function point(along, across, radius, extra = {}) {
      return {
        x: x + Math.cos(direction) * along - Math.sin(direction) * across,
        y: y + Math.sin(direction) * along + Math.cos(direction) * across,
        r: radius, ...extra
      };
    }
    switch (kind) {
      case 'fireLine':
        return (phase === 2 ? [-220, -110, 0, 110, 220] : [-110, 0, 110])
          .map(offset => point(offset, 0, 72, { terrain:'fire', duration:4.5 }));
      case 'poisonPool':
        return phase === 2
          ? [point(0, -100, 100, { terrain:'poison', duration:4 }), point(0, 100, 100, { terrain:'poison', duration:4 })]
          : [point(0, 0, 115, { terrain:'poison', duration:4 })];
      case 'bellRing':
        return [point(0, 0, 175, { inner:88, ...(phase === 2 ? { delay:0.85 } : {}) })];
      case 'summon':
        return [-105, 0, 105].map(offset => point(125, offset, 47));
      default:
        return [];
    }
  }

  function areaHits(area, x, y) {
    const distance = (area.x - x) ** 2 + (area.y - y) ** 2;
    return distance < area.r ** 2 && distance >= (area.inner || 0) ** 2;
  }

  function stageGoal(config, stage, trial, maskoffBalance) {
    const timed = stage === 1 && (trial === 'short' || trial === 'guided');
    /* v0.38.4：整套配额曲线回滚到 v0.37.1 原版（用户要求难度回到那一版） */
    /* v0.38.5：配额回到 v0.37 那版的指数式——7 关起 1400 × 1.08^(n-7)，17 关到达 3000 封顶并保持到 63 关。
       之前的 1100/950/800/650/500 阶梯是 v0.37.1 合并 Kenny 改动时被换掉的，不是原设计。 */
    /* v0.69：前三关功法没成型、清怪慢，先把门槛压低；第 4 关起沿用原曲线，后期照旧堆量 */
    const EARLY_QUOTA = [700, 850, 1050];
    const quota = stage <= 3 ? EARLY_QUOTA[stage - 1]
      : stage <= 6 ? Math.round(config.stageQuotaBase * Math.pow(config.stageQuotaMul, stage - 1))
      : Math.min(3000, Math.round(1400 * Math.pow(1.08, stage - 7)));
    return { quota: timed ? null : quota, seconds: timed ? 105 : config.stageGrace };
  }

  function createSimulationClock() {
    const step = 1 / 60;
    let remainder = 0;
    return {
      reset() { remainder = 0; },
      advance(seconds, state, update) {
        if(!Number.isFinite(seconds)) return;
        remainder += Math.min(Math.max(0, seconds), 0.1);
        while(remainder + 1e-9 >= step){
          remainder -= step;
          const scale = state.hitstop > 0 ? 0.12 : 1;
          state.hitstop = Math.max(0, state.hitstop - step);
          update(step * scale);
        }
      },
    };
  }

  function buildArena(config, random){
    const { COLS, ROWS } = config;
    const grid = new Uint8Array(COLS * ROWS);
    const ri = (lo,hi) => lo + Math.floor(random() * (hi - lo + 1));
    function carve(x0, y0, w, h){
      for(let y = Math.max(0, y0); y < Math.min(ROWS, y0 + h); y++)
        for(let x = Math.max(0, x0); x < Math.min(COLS, x0 + w); x++)
          grid[y * COLS + x] = 1;
    }
    const cx = COLS >> 1, cy = ROWS >> 1;

    /* 中央大广场：半径 20 瓦的巨大空场，长老在这里降临，法阵也是出口 */
    for(let y = 0; y < ROWS; y++){
      for(let x = 0; x < COLS; x++){
        const ddx = x - cx, ddy = y - cy;
        if(ddx * ddx + ddy * ddy <= 400) grid[y * COLS + x] = 1;
      }
    }
    /* 十字主道：东西、南北各 13 瓦宽，一直通到外环 */
    carve(2, cy - 6, COLS - 4, 13);
    carve(cx - 6, 2, 13, ROWS - 4);
    /* 外环走廊：距边 3 瓦、宽 6 瓦，四面围一圈，保证任何位置都有绕行路 */
    carve(3, 3, COLS - 6, 6);
    carve(3, ROWS - 9, COLS - 6, 6);
    carve(3, 3, 6, ROWS - 6);
    carve(COLS - 9, 3, 6, ROWS - 6);
    /* 四象限大厅：各挖一块 17×18 的大开间，直接并进主道，不再走窄廊 */
    const halls = [
      { x: 7,  y: 8,  w: 17, h: 18 },
      { x: 56, y: 8,  w: 17, h: 18 },
      { x: 7,  y: 38, w: 17, h: 18 },
      { x: 56, y: 38, w: 17, h: 18 }
    ];
    for(let i = 0; i < halls.length; i++){
      const hl = halls[i];
      carve(hl.x, hl.y, hl.w, hl.h);
    }

    /* 散布石台：只留 8 个 2 瓦小墩，全部远离广场，不挡路 */
    for(let i = 0; i < 8; i++){
      const w = 2, h = 2;
      const bx = ri(5, COLS - 7), by = ri(5, ROWS - 7);
      if(bx <= 7 && by >= cy - 2 && by <= cy + 1) continue;
      const ddx = bx - cx, ddy = by - cy;
      if(ddx * ddx + ddy * ddy < 484) continue;
      let solid = true;
      for(let y = by; y < by + h; y++) for(let x = bx; x < bx + w; x++) if(!grid[y * COLS + x]) solid = false;
      if(!solid) continue;
      for(let y = by; y < by + h; y++) for(let x = bx; x < bx + w; x++) grid[y * COLS + x] = 0;
    }

    return grid;
  }

  function isWallTile(config, grid, tx, ty){
    const { COLS, ROWS } = config;
    if(tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return true;
    return grid[ty * COLS + tx] === 0;
  }

  function circleHitsWall(config, grid, x, y, r){
    const { TILE } = config;
    const x0 = Math.floor((x - r) / TILE), x1 = Math.floor((x + r) / TILE);
    const y0 = Math.floor((y - r) / TILE), y1 = Math.floor((y + r) / TILE);
    for(let ty = y0; ty <= y1; ty++){
      for(let tx = x0; tx <= x1; tx++){
        if(!isWallTile(config, grid, tx, ty)) continue;
        const rx0 = tx * TILE, ry0 = ty * TILE, rx1 = rx0 + TILE, ry1 = ry0 + TILE;
        const nx = Math.max(rx0, Math.min(x, rx1));
        const ny = Math.max(ry0, Math.min(y, ry1));
        const dx = x - nx, dy = y - ny;
        if(dx * dx + dy * dy < r * r) return true;
      }
    }
    return false;
  }

  function moveEntity(config,grid,e,dx,dy,r){
    if(dx !== 0){
      const nx = e.x + dx;
      if(!circleHitsWall(config,grid,nx, e.y, r)) e.x = nx;
    }
    if(dy !== 0){
      const ny = e.y + dy;
      if(!circleHitsWall(config,grid,e.x, ny, r)) e.y = ny;
    }
  }

  const TRIAL_CHANNEL_SECONDS = 3;
  function createSwordTrial(config,grid,p){
    const { TILE } = config;
    const nodes = [[-1,'破阵','下次剑阵缺口加宽','#9BEADE'],[1,'回春','激活时回复 25% 气血','#F6CF8B']].map(([side,name,reward,color]) => {
      for(const dx of [9,8,7,6,5]){
        const x = p.x + TILE * dx, y = p.y + side * TILE * 3;
        const reachable = Array.from({ length:dx * 4 + 1 }, (_, i) => i / (dx * 4)).every(t =>
          !circleHitsWall(config,grid,p.x + (x - p.x) * t, p.y + (y - p.y) * t, p.r + 2));
        if(reachable && !circleHitsWall(config,grid,x,y,62)) return { x,y,name,reward,color,progress:0,wave:false };
      }
      return null;
    }).filter(Boolean);
    return { nodes, chosen:null, widened:false, frostSword:0, fireThunder:0 };
  }

  function advanceSwordTrial(trial,p,dt,onEnter,onComplete){
    if(trial.chosen) return;
    for(const node of trial.nodes){
      if((node.x - p.x) ** 2 + (node.y - p.y) ** 2 >= 62 ** 2){ node.progress = 0; continue; }
      if(!node.wave){
        node.wave = true;
        onEnter(node);
      }
      node.progress += dt;
      if(node.progress + 1e-9 < TRIAL_CHANNEL_SECONDS) continue;
      trial.chosen = node;
      onComplete(node);
      break;
    }
  }

  function segDist2(ax, ay, bx, by, px, py){
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const cx = ax + dx * t, cy = ay + dy * t;
    return (px - cx) * (px - cx) + (py - cy) * (py - cy);
  }

  function nearestEnemy(enemies, x, y, range, exclude){
    let best = null, bd = range * range;
    for(let i = 0; i < enemies.length; i++){
      const z = enemies[i];
      if(z.dead || z.idle) continue;
      if(exclude && exclude.indexOf(z.id) >= 0) continue;
      const d = (x - z.x) ** 2 + (y - z.y) ** 2;
      if(d < bd){ bd = d; best = z; }
    }
    return best;
  }

  function swordStats(lv){
    return { cd: Math.max(0.26, 0.52 - 0.028 * (lv - 1)), dmg: 26 + 4 * (lv - 1), spd: 880,
                 pierce: 3 + Math.floor(lv / 3), count: 1 + Math.floor(lv / 5), spread: 0.06,
                 color:'#B7F5FF', r: 4, life: 1.1 };
  }

  function xpNeedOf(lv){
    /* v0.19.3：前期便宜、后期陡，让开局两级来得快、后段自然收敛 */
    /* v0.37：前 15 级保持原公式，16 级起叠立方惩罚项，配合每关一次广告免费升级，
       让 169 次升级（全功法+全被动）落在第 61~63 关 */
    const base = 4 + 13 * Math.pow(lv, 1.30);
    const extra = lv > 15 ? 0.045 * Math.pow(lv - 15, 3) : 0;
    return Math.round(base + extra);
  }

  function talismanStats(lv){
    return { cd: Math.max(0.50, 1.10 - 0.0446 * (lv - 1)),
             dmg: 16 + 2.2 * (lv - 1),   /* v0.92：赤阳符上调（原 12 + 1.692） */
             count: 2 + Math.floor((lv - 1) / 3.25),
             blast: 50 + 3.6 * (lv - 1),
             burn: 5 + 1.25 * (lv - 1),   /* v0.92：灼烧同步上调（原 4 + 1.0） */
             spd: 900, spread: 0.02,
             color:'#FF9A4D', r: 6, life: 0.85 };
  }

  function frostStats(lv){
    return { cd: Math.max(0.26, 0.80 - 0.042 * (lv - 1)),   /* v0.73：出招频率再加快 */
             dmg: 6.8 + 1.05 * (lv - 1),  /* v0.92：玄冰诀再上调（原 4.6 + 0.72） */
             chill: lv >= 8 ? 2 : 1,
             count: lv >= 11 ? 3 : (lv >= 6 ? 2 : 1),   /* v0.92：第二发 6 级、第三发 11 级提前 */
             veinLen: 240 + 17 * (lv - 1),
             spd: 640, pierce: 0, spread: 0.06, slow: 1.6 + lv * 0.2,
             color:'#8FD8FF', r: 6, life: 1.2 };
  }

  function thunderStats(lv){
    return { cd: Math.max(0.6, 1.9 - 0.16 * (lv - 1)), dmg: 22 + 10.5 * (lv - 1), chain: 2 + lv, range: 560 };  /* v0.92：紫雷诀单体上调 */
  }

  function qiStats(lv){
    /* v0.64：罡气阵伤害上调（原 16 + 5/层） */
    /* v0.72：罡气阵范围与伤害同步上调（原 22 + 7 / 96 + 4） */
    return { cd: 0, tick: Math.max(0.24, 0.50 - 0.02 * (lv - 1)), dmg: 36 + 11.5 * (lv - 1), radius: 114 + 5.5 * (lv - 1) };  /* v0.92：罡气阵伤害上调 */
  }

  const schoolStatsById = { sword:swordStats, talisman:talismanStats, frost:frostStats, thunder:thunderStats, qi:qiStats };
  function schoolStats(id,lv){ return schoolStatsById[id](lv); }

  function combCount(n, k){
    let r = 1;
    for(let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
    return Math.round(r);
  }
  function combAt(n, k, idx){
    const out = [];
    let start = 0, remain = k, rank = idx;
    while(remain > 0){
      for(let c = start; c <= n - remain; c++){
        const cnt = combCount(n - c - 1, remain - 1);
        if(rank < cnt){ out.push(c); start = c + 1; remain--; break; }
        rank -= cnt;
      }
    }
    return out;
  }
  function stageSectIdxs(stage,total = 6){
    const st = Math.max(1, stage | 0);
    if(st <= total) return [(st - 1) % total];
    let s = total + 1;
    for(let k = 2; k <= total; k++){
      const cnt = combCount(total, k);
      if(st < s + cnt) return combAt(total, k, st - s);
      s += cnt;
    }
    return Array.from({ length:total }, (_, i) => i);
  }

  return { randomStream, drawWeighted, enemyWeights, bossVolley, bossAreas, areaHits, stageGoal, createSimulationClock, TRIAL_MAP, trialEntrance, buildArena, isWallTile, circleHitsWall, moveEntity, createSwordTrial, advanceSwordTrial, trialChannelSeconds:TRIAL_CHANNEL_SECONDS, segDist2, nearestEnemy, swordStats, xpNeedOf, schoolStats, stageSectIdxs };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GameRules;
