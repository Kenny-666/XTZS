/* Deform the original three-view character art without redrawing its silhouette. */
const HeroRig = (() => {
  const clamp = n => Math.max(0,Math.min(1,n));
  const smooth = n => { const t=clamp(n); return t*t*(3-2*t); };
  const gesture = { sword:[6,1], talisman:[3,3], frost:[4,2], thunder:[2,5], qi:[0,3] };

  function profile(pose, height, reduced){
    const strength = reduced ? 0.24 : 1;
    const speed = pose.speed*strength, drift = pose.drift*strength;
    const side = pose.view === 'side';
    const facing = Math.cos(pose.angle)*pose.flip;
    const intent = pose.skill && gesture[pose.skill.kind];
    const cast = intent ? (1-pose.castProgress)**2*strength : 0;
    const aim = intent ? Math.cos(pose.skill.angle)*pose.flip : 0;
    const unit = height/90;
    return t => {
      // t=0 is the stance on the blade; all deformation vanishes there.
      const torso = smooth(t/0.68), hem = Math.sin(Math.PI*clamp(t/0.64));
      const shoulder = smooth((t-0.26)/0.42);
      const cloth = (side ? -1 : -facing)*drift*5.2 + Math.sin(pose.phase*Math.PI*2)*speed*1.35;
      const lean = (side ? 7.5 : 5.0)*speed*facing;
      return {
        x:unit*(lean*torso+cloth*hem+(intent ? aim*intent[0]*cast*shoulder : 0)),
        y:unit*(speed*4.8*torso-(intent ? intent[1]*cast*shoulder : 0)),
      };
    };
  }

  const sideKeys = {
    idle:[0,0,0], launch:[9,6,5], cruise:[7,3,9], brake:[-5,1,3],
  };

  function sidePose(pose){
    if(pose.skill?.kind === 'sword') return pose.castProgress < 0.46 ? 'strike' : 'recover';
    if((pose.accel || 0) > 0.17) return 'launch';
    if((pose.accel || 0) < -0.12 && pose.speed > 0.1) return 'brake';
    return pose.speed > 0.19 ? 'cruise' : 'idle';
  }

  function sideProfile(pose,height,reduced){
    const release = pose.skill?.kind === 'sword' ? 1-smooth((pose.castProgress-0.32)/0.68) : 0;
    const acceleration = pose.accel || 0;
    const transfer = smooth(Math.abs(acceleration)/0.5);
    const next = acceleration >= 0 ? sideKeys.launch : sideKeys.brake;
    const [lean,bend,cloth] = sideKeys.cruise.map((value,i) => value+(next[i]-value)*transfer);
    const amount = (reduced ? 0.45 : 1)*height/90;
    const weight = smooth(pose.speed/0.7);
    return t => {
      const pelvis = smooth(t/0.48), chest = smooth((t-0.22)/0.47);
      const hem = Math.sin(Math.PI*clamp(t/0.53));
      return { x:amount*(weight*(lean*chest-cloth*hem*0.5)+2.5*release*chest),
        y:amount*(weight*bend*pelvis-2*release*chest) };
    };
  }

  function drawLeadSleeve(ctx,width,height,progress,reduced,anchor){
    const reach = (1-smooth((progress-0.37)/0.63))*(reduced ? 0.75 : 1);
    const k = height/90;
    if(reach < 0.03) return;
    ctx.save();
    ctx.translate(width*0.29+anchor.x,-height*0.66+anchor.y);
    ctx.scale(k,k);
    // Hand-painted sleeve extension, sampled from the original white silk and ink cuff palette.
    ctx.rotate(0.83-1.28*reach);
    ctx.scale(0.54+0.46*reach,0.9);
    ctx.lineJoin='round'; ctx.lineWidth=0.9; ctx.strokeStyle='#15282c';
    ctx.fillStyle='#eaf0eb';
    ctx.beginPath(); ctx.moveTo(-3,-5); ctx.quadraticCurveTo(4,-7,10,-4); ctx.lineTo(20,-2.5);
    ctx.lineTo(19,4); ctx.quadraticCurveTo(10,5,3,8); ctx.quadraticCurveTo(-2,6,-3,-5); ctx.fill(); ctx.stroke();
    ctx.fillStyle='#9eb3ad'; ctx.beginPath(); ctx.moveTo(2,5); ctx.quadraticCurveTo(12,2,19,2); ctx.lineTo(19,4);
    ctx.quadraticCurveTo(9,5,3,8); ctx.fill();
    ctx.fillStyle='#34494b'; ctx.fillRect(17.6,-2.6,3.2,6.6);
    ctx.fillStyle='#e7ba95'; ctx.beginPath(); ctx.moveTo(20,-1.8); ctx.quadraticCurveTo(22,-2.8,24,-1.2);
    ctx.lineTo(28,-1.3); ctx.quadraticCurveTo(29,0,27,1); ctx.lineTo(24,1.8); ctx.quadraticCurveTo(22,3,20,2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function draw(ctx,image,width,height,pose,reduced,lowGraphics,legacy = false){
    if(!pose.skill && pose.speed < 0.006 && pose.drift < 0.006){
      ctx.drawImage(image,-width/2,-height,width,height);
      return;
    }
    const keyed = pose.view === 'side' && !legacy && (!pose.skill || pose.skill.kind === 'sword');
    const warp = keyed ? sideProfile(pose,height,reduced) : profile(pose,height,reduced);
    const count = lowGraphics ? 6 : 12;
    let bottom = warp(0);
    for(let i=0;i<count;i++){
      const a=i/count, b=(i+1)/count, top=warp(b);
      const y0=-height*a+bottom.y, y1=-height*b+top.y;
      const sourceY=image.height*(1-b), sourceH=image.height/count;
      ctx.save();
      ctx.transform(1,0,(bottom.x-top.x)/(y0-y1),1,top.x,y1);
      // Extend the lower edge slightly so filtered bands do not leave transparent seams.
      const overlap = i ? Math.min(0.45, height/count*0.14) : 0;
      ctx.drawImage(image,0,sourceY,image.width,sourceH+overlap/height*image.height,-width/2,0,width,y0-y1+overlap);
      ctx.restore();
      bottom=top;
    }
    if(keyed && pose.skill?.kind === 'sword' && Math.cos(pose.skill.angle)*pose.flip > 0.25){
      drawLeadSleeve(ctx,width,height,pose.castProgress,reduced,warp(0.66));
    }
  }

  return { profile,sidePose,sideProfile,draw };
})();
if(typeof module !== 'undefined' && module.exports) module.exports = HeroRig;
