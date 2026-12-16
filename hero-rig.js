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

  function draw(ctx,image,width,height,pose,reduced,lowGraphics){
    if(!pose.skill && pose.speed < 0.006 && pose.drift < 0.006){
      ctx.drawImage(image,-width/2,-height,width,height);
      return;
    }
    const warp = profile(pose,height,reduced);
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
  }

  return { profile,draw };
})();
if(typeof module !== 'undefined' && module.exports) module.exports = HeroRig;
