import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
const config = { TILE:44, COLS:80, ROWS:62 };
const baselines = [
    [42,1,'fa80c4985af71b2f36c8f77e922ab411836d9ede1fe900c9c1f08eb80f64977e'],
    [42,2,'05e603b540116e851b4484e7c9ef3c388959a3693f7101b4cbfa238a560342f3'],
    [99,63,'938a559df533c0b7109e94b83e4c58f9d5cd794522c1d4bda6b36458ff70849b'],
];
for(const rules of [gameRules,shared.gameRules]){
    for(const [seed,stage,expected] of baselines){
        const grid = rules.buildArena(config,rules.randomStream(seed,'map:' + stage));
        assert.equal(createHash('sha256').update(grid).digest('hex'),expected);
    }
    const grid = rules.buildArena(config,rules.randomStream(42,'map:1'));
    const actor = { x:6 * 44 + 20,y:31 * 44 };
    rules.moveEntity(config,grid,actor,-actor.x,6,13);
    assert.deepEqual(actor,{ x:6 * 44 + 20,y:31 * 44 + 6 });
    const trial = rules.createSwordTrial(config,grid,{ ...actor,r:13 });
    const [first,second] = trial.nodes;
    const events = [];
    const advance = (point,dt) => rules.advanceSwordTrial(trial,point,dt,
        node => events.push('enter:' + node.name), node => events.push('complete:' + node.name));
    advance(first,2);
    advance(actor,0.1);
    advance(first,2);
    assert.equal(trial.chosen,null);
    advance(first,1);
    advance(second,3);
    assert.equal(trial.chosen,first);
    assert.deepEqual(events,['enter:破阵','complete:破阵']);
}
console.log('Cocos shared JS parity:',sourceResult,'and three pre-migration map fixtures');
