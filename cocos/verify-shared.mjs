import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import gameRules from '../game-rules.js';
import actorMotion from '../actor-motion.js';

const source = readFileSync(new URL('./assets/scripts/shared.generated.js', import.meta.url));
const { default: shared } = await import('data:text/javascript;base64,' + source.toString('base64'));
function sample(rules, motion) {
    const pool = [1, 2, 3, 4, 5].map(w => ({ id: String.fromCharCode(96 + w), w }));
    const picks = rules.drawWeighted(pool, 4, rules.randomStream(42,'cards')).map(({ id }) => id);
    const actor = { x: 0, y: 0 };
    const tracker = motion.createTracker();
    tracker.sample(actor,0);
    actor.x = 12;
    const clock = rules.createSimulationClock();
    const steps = [];
    clock.advance(1 / 30, { hitstop:1 / 60 }, dt => steps.push(dt));
    return { picks, frame:tracker.sample(actor,1 / 60).frame, steps };
}
const sourceResult = sample(gameRules,actorMotion);
assert.deepEqual(sourceResult,{ picks:['b','d','e','c'], frame:2, steps:[0.12 / 60, 1 / 60] });
assert.deepEqual(sample(shared.gameRules,shared.actorMotion),sourceResult);
console.log('Cocos shared JS parity:',sourceResult);
