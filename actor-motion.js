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

  const castLengths = { sword:0.24, talisman:0.28, frost:0.32, thunder:0.30, qi:0.25 };

  function createHeroTracker(){
    const states = new WeakMap();
    function get(actor){
      if(!states.has(actor)) states.set(actor,{ speed:0, drift:0, view:'front', flip:1, angle:Math.PI/2, phase:0, wake:[], wakeDistance:0, skill:null });
      return states.get(actor);
    }
    return {
      travel(actor,dx,dy,dt){
        if(dt <= 0) return;
        const pose = get(actor), distance = Math.hypot(dx,dy);
        const speed = clamp(distance / dt / 250);
        pose.accel = speed - pose.speed;
        pose.speed += pose.accel * (1 - Math.exp(-dt * (pose.accel > 0 ? 13 : 8)));
        pose.drift += (pose.speed - pose.drift) * (1 - Math.exp(-dt * 7));
        for(const point of pose.wake) point.age += dt;
        while(pose.wake.length && pose.wake[0].age > 0.24) pose.wake.shift();
        if(distance < 0.02 || distance > 64) return;
        const angle = Math.atan2(dy,dx);
        const change = angle - pose.angle;
        pose.angle += Math.atan2(Math.sin(change),Math.cos(change)) * (1 - Math.exp(-dt * 17));
        const side = pose.view === 'side' ? 0.84 : 1.18;
        if(Math.abs(dx) > Math.abs(dy)*side){ pose.view = 'side'; pose.flip = dx < 0 ? -1 : 1; }
        else { pose.view = dy < 0 ? 'back' : 'front'; pose.flip = 1; }
        pose.phase = (pose.phase + distance / 66) % 1;
        pose.wakeDistance += distance;
        if(pose.wakeDistance >= 9){
          pose.wakeDistance %= 9;
          pose.wake.push({ x:actor.x,y:actor.y,age:0 });
          if(pose.wake.length > 10) pose.wake.shift();
        }
      },
      cast(actor,kind,angle,time){
        if(!Object.hasOwn(castLengths,kind)) return;
        const pose = get(actor);
        if(pose.skill?.kind === kind && time - pose.skill.time < 0.08) return;
        if(pose.view === 'side' && pose.skill?.kind === 'sword' && kind !== 'sword' && time - pose.skill.time < 0.12) return;
        pose.skill = { kind,angle,time,duration:castLengths[kind] };
      },
      sample(actor,time){
        const pose = get(actor), skill = pose.skill;
        const elapsed = skill ? (time - skill.time) / skill.duration : 1;
        return { ...pose, skill:elapsed >= 0 && elapsed < 1 ? skill : null, castProgress:clamp(elapsed) };
      },
      reset(actor){ states.delete(actor); },
    };
  }

  return { createTracker, createHeroTracker, elderPose, steps:STEPS };
})();
if(typeof module !== 'undefined' && module.exports) module.exports = ActorMotion;
