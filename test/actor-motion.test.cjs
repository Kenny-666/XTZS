const assert = require('node:assert/strict');
const test = require('node:test');
const motion = require('../actor-motion.js');
const rig = require('../hero-rig.js');

test('restored artwork keeps its feet on the blade while torso and cloth move', () => {
  const base = { view:'side', flip:1, angle:0, speed:0, drift:0, phase:0, castProgress:0 };
  const idle = rig.profile(base,90,false);
  const moving = { ...base,speed:1,drift:1 };
  const flight = rig.profile(moving,90,false);
  assert.deepEqual(idle(0.35),{ x:0,y:0 });
  assert.deepEqual(flight(0),{ x:0,y:0 });
  assert.ok(flight(0.3).x < flight(0.8).x);
  assert.ok(rig.profile(moving,90,true)(1).x < flight(1).x);
  const thunder = rig.profile({ ...base,skill:{ kind:'thunder',angle:0 } },90,false);
  assert.ok(thunder(0.8).y < idle(0.8).y);
});

test('side key poses keep the stance fixed and distinguish takeoff, braking and sword release', () => {
  const p = { view:'side',speed:0.7 };
  const launch = { ...p,accel:0.55 }, cruise = { ...p,accel:0 }, brake = { ...p,accel:-0.55 };
  assert.equal(rig.sidePose(launch),'launch');
  assert.equal(rig.sidePose(brake),'brake');
  for(const pose of [launch,cruise,brake]) assert.deepEqual(rig.sideProfile(pose,90,false)(0),{ x:0,y:0 });
  assert.ok(rig.sideProfile(launch,90,false)(1).y > rig.sideProfile(cruise,90,false)(1).y);
  assert.ok(rig.sideProfile(brake,90,false)(1).x < 0);
  assert.equal(rig.sidePose({ ...p,skill:{kind:'sword'},castProgress:0.7 }),'recover');
  const tracker = motion.createHeroTracker(), actor = { x:0,y:0 };
  tracker.travel(actor,5,0,0.02);
  tracker.cast(actor,'sword',0,1);
  tracker.cast(actor,'frost',0,1);
  assert.equal(tracker.sample(actor,1.01).skill.kind,'sword');
});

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

test('hero banks on actual travel, keeps facing at rest and clears the wake on stopping', () => {
  const hero = { x:0,y:0 }, tracker = motion.createHeroTracker();
  hero.x = -12;
  tracker.travel(hero,-12,0,0.05);
  const moving = tracker.sample(hero,0.05);
  assert.equal(moving.view,'side');
  assert.equal(moving.flip,-1);
  assert.ok(moving.speed > 0);
  assert.equal(moving.wake.length,1);
  for(let i=0;i<20;i++) tracker.travel(hero,0,0,1/60);
  const stopped = tracker.sample(hero,0.4);
  assert.equal(stopped.flip,-1);
  assert.ok(stopped.speed < moving.speed);
  assert.equal(stopped.wake.length,0);
  tracker.reset(hero);
  assert.equal(tracker.sample(hero,0.4).view,'front');
});

test('hero cast feedback follows the latest real school and expires on the simulation clock', () => {
  const hero = {}, tracker = motion.createHeroTracker();
  tracker.cast(hero,'talisman',1,2);
  tracker.cast(hero,'talisman',2,2.03);
  assert.equal(tracker.sample(hero,2.06).skill.angle,1);
  tracker.cast(hero,'frost',-1,2.09);
  assert.equal(tracker.sample(hero,2.10).skill.kind,'frost');
  assert.equal(tracker.sample(hero,2.45).skill,null);
});

test('elder pose follows the existing cast, with recovery only after release', () => {
  assert.deepEqual(motion.elderPose(null,undefined,2),{ windup:0, recovery:0 });
  assert.equal(motion.elderPose({ kind:'swordLanes',remaining:0.325 },undefined,2).windup,0.5);
  assert.equal(motion.elderPose(null,2,2).recovery,1);
  assert.equal(motion.elderPose(null,2,2.3).recovery,0);
});
