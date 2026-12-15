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

  return { randomStream, drawWeighted, enemyWeights };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GameRules;
