const GameRules = (() => {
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
    const quota = stage <= 6 ? Math.round(config.stageQuotaBase * Math.pow(config.stageQuotaMul, stage - 1))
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

  return { randomStream, drawWeighted, enemyWeights, bossVolley, bossAreas, areaHits, stageGoal, createSimulationClock };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GameRules;
