const assert = require('node:assert/strict');
const test = require('node:test');
const motion = require('../actor-motion.js');

test('stride follows displacement rather than elapsed time and stops on freeze or teleport', () => {
  const actor = { x:0, y:0 };
  const tracker = motion.createTracker();
  tracker.sample(actor,0);
  actor.x = 10;
  const first = tracker.sample(actor,0.1).frame;
  actor.x = 20;
  const next = tracker.sample(actor,0.2).frame;
  assert.ok(next > first);
  assert.equal(tracker.sample(actor,0.2).frame,next);
  assert.equal(tracker.sample(actor,0.3).frame,0);
  actor.x = 29;
  assert.equal(tracker.sample(actor,0.4,true).frame,0);
  actor.x = 400;
  assert.equal(tracker.sample(actor,0.5).frame,0);
  actor.x -= 10;
  assert.equal(tracker.sample(actor,0.6).flip,-1);
});

test('elder pose follows the existing cast, with recovery only after release', () => {
  assert.deepEqual(motion.elderPose(null,undefined,2),{ windup:0, recovery:0 });
  assert.equal(motion.elderPose({ kind:'swordLanes',remaining:0.325 },undefined,2).windup,0.5);
  assert.equal(motion.elderPose(null,2,2).recovery,1);
  assert.equal(motion.elderPose(null,2,2.3).recovery,0);
});
