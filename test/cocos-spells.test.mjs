import assert from 'node:assert/strict';
import test from 'node:test';
import { createArenaCombat } from '../cocos/combat.mjs';

test('skill cooldown only starts on a real cast and does not tick during a card offer', () => {
    const battle = createArenaCombat(42, 'sword');
    const { state } = battle;
    const step = () => battle.advance(1 / 60, 0, 0);
    step();
    assert.equal(state.spellCooldowns.sword, 0);
    assert.equal(state.spellCooldowns.frost, undefined);

    state.enemies.push({ id: -1, x: state.player.x + 8, y: state.player.y, r: 2, hp: 10000, cooldown: 10 });
    step();
    assert.equal(state.spellCooldowns.sword, 1);
    state.enemies.length = 0;
    step();
    const remaining = state.spellCooldowns.sword;
    assert.ok(remaining > 0 && remaining < 1);

    state.pendingLevels = 1;
    assert.ok(battle.openUpgrade());
    step();
    assert.equal(state.spellCooldowns.sword, remaining);
    assert.ok(battle.chooseUpgrade(0));
    step();
    assert.ok(state.spellCooldowns.sword < remaining);
});
