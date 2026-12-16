/* Presentation-only animation state shared by Canvas and future hosts. */
const ActorMotion = (() => {
  const STRIDE = 46;
  const STEPS = 6;
  const RECOVERY = 0.28;
  const clamp = n => Math.max(0, Math.min(1, n));

  function createTracker(){
    const states = new WeakMap();
    return {
      sample(actor,time,stopped = false){
        let pose = states.get(actor);
        if(!pose || time < pose.time){
          pose = { x:actor.x,y:actor.y,time,phase:0,frame:0,flip:1,speed:0,moving:false };
          states.set(actor,pose);
        }
        const dt = time - pose.time;
        if(dt > 0){
          const dx = actor.x - pose.x, dy = actor.y - pose.y, distance = Math.hypot(dx,dy);
          pose.moving = !stopped && distance > 0.04 && distance <= 64;
          if(pose.moving){
            if(Math.abs(dx) > distance * 0.25) pose.flip = dx < 0 ? -1 : 1;
            pose.phase = (pose.phase + distance / STRIDE) % 1;
          }
          const speed = pose.moving ? clamp(distance / dt / 180) : 0;
          pose.speed += (speed - pose.speed) * Math.min(1,dt * (speed > pose.speed ? 13 : 7));
          pose.frame = pose.moving ? 1 + Math.floor(pose.phase * STEPS) : 0;
          pose.x = actor.x; pose.y = actor.y; pose.time = time;
        }
        return pose;
      },
    };
  }

  function elderPose(cast,releasedAt,time){
    if(cast?.kind === 'swordLanes') return { windup:clamp(1 - cast.remaining / 0.65), recovery:0 };
    return { windup:0, recovery:Number.isFinite(releasedAt) ? clamp(1 - (time - releasedAt) / RECOVERY) : 0 };
  }

  return { createTracker, elderPose, steps:STEPS };
})();
if(typeof module !== 'undefined' && module.exports) module.exports = ActorMotion;
