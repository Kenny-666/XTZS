/* Original Canvas character art. Local origin is the rider's stance on the blade. */
const HeroRig = (() => {
  const ink = '#101e2b', silk = '#e5f1e7', jade = '#3d8e86', shade = '#37636c';
  const skin = '#efc79f', gold = '#e2b875', hair = '#182936';

  function poseFor(motion, reduced){
    const side = motion.view === 'side', back = motion.view === 'back';
    const bank = reduced ? 0 : motion.speed;
    const air = reduced ? 0 : Math.sin(motion.phase * Math.PI * 2) * bank;
    const cast = motion.skill ? 1 - motion.castProgress : 0;
    const angle = motion.skill?.angle || 0;
    const aim = side ? Math.cos(angle)*motion.flip : Math.cos(angle);
    const reach = { sword:21,talisman:12,frost:16,thunder:11,qi:8 }[motion.skill?.kind] || 0;
    const raise = { sword:8,talisman:20,frost:7,thunder:29,qi:13 }[motion.skill?.kind] || 0;
    const travel = side ? bank*8 : Math.cos(motion.angle)*bank*4;
    const drift = reduced ? 0 : motion.drift;
    return { side,back, hipX:travel*0.44, hipY:-37+bank*4,
      chestX:travel+aim*cast*4, chestY:-58+bank*5,
      reach:reach*cast, raise:raise*cast, direction:side ? 1 : aim < -0.15 ? -1 : 1,
      paired:motion.skill?.kind === 'qi', cloth:drift*19 + air*2.6,
      hair:drift*17 + air*2.1 };
  }

  function draw(ctx,motion,reduced){
    const p=poseFor(motion,reduced);
    const {side,back,hipX:hx,hipY:hy,chestX:cx,chestY:cy}=p;
    const half=side?10:16;
    function shape(color, trace, edge = ink, width = 1.6){
      ctx.beginPath(); trace(); ctx.closePath(); ctx.fillStyle=color; ctx.fill();
      if(edge){ ctx.strokeStyle=edge; ctx.lineWidth=width; ctx.stroke(); }
    }
    function line(color,width,trace){
      ctx.beginPath(); trace(); ctx.strokeStyle=color; ctx.lineWidth=width; ctx.stroke();
    }
    const M=(x,y)=>ctx.moveTo(x,y), L=(x,y)=>ctx.lineTo(x,y);
    const Q=(x,y,a,b)=>ctx.quadraticCurveTo(x,y,a,b);
    const C=(x,y,a,b,c,d)=>ctx.bezierCurveTo(x,y,a,b,c,d);
    ctx.save(); ctx.lineJoin='round'; ctx.lineCap='round';

    // Long back panels and sash follow the pelvis instead of translating with the head.
    const tail = side ? -p.cloth : -Math.cos(motion.angle)*p.cloth;
    shape('#315762',()=>{ M(cx-half,cy-1); Q(hx-21,hy-8,hx-15,hy+6); C(hx-24,hy+13,hx-23+tail,-14,hx-31+tail,-12); Q(hx-13+tail,-6,hx+1,-16); L(hx+16,hy-3); L(cx+half,cy); });
    shape('#54988e',()=>{ M(hx-3,hy+1); C(hx-13,hy+8,hx-12+tail,-17,hx-27+tail,-16); Q(hx-17+tail,-8,hx-10+tail,-10); C(hx+1,-14,hx+8,hy+9,hx+7,hy+2); });
    const feet=side ? [-15,14] : [-10,10];
    for(let i=0;i<2;i++){
      const foot=feet[i], knee=foot*0.64+hx*0.6+(side ? 5 : 0);
      line(ink,10,()=>{M(hx+foot*0.4,hy);Q(knee,-22,foot,-4);});
      line(i ? '#617984' : '#3e5965',6,()=>{M(hx+foot*0.4,hy);Q(knee,-22,foot,-4);});
      shape('#223746',()=>{M(foot-4,-9);L(foot+4,-9);Q(foot+4,-3,foot+7,-2);L(foot+7,0);L(foot-6,0);});
    }

    function arm(s,far){
      const sx=cx+s*half*0.76, active=s===p.direction||p.paired;
      const depth=far?0.7:1;
      const ex=sx+s*(7+(active?p.reach*0.27:0))*depth, ey=cy+12-(active?p.raise*0.58:0);
      const wx=ex+s*(4+(active?p.reach*0.73:0))*depth, wy=ey+9-(active?p.raise*0.88:0);
      const hue=far||back?'#67918e':silk;
      shape(hue,()=>{M(sx-5,cy-2);Q(ex-8,ey-5,wx-5,wy-4);L(wx+5,wy-4);Q(wx+9,wy+2,wx+3,wy+6);Q(ex-1,ey+10,sx+5,cy+7);});
      line(far?shade:jade,2.5,()=>{M(wx-5,wy-3);Q(wx,wy,wx+5,wy-3);});
      shape(skin,()=>{M(wx-3,wy-2);Q(wx-4,wy+2,wx,wy+4);Q(wx+4,wy+4,wx+4,wy-1);Q(wx+2,wy-5,wx-3,wy-2);},ink,1);
    }
    if(side) arm(-1,true);
    shape(back?'#bddad0':silk,()=>{M(cx-6,cy-5); Q(cx-half-2,cy-5,cx-half,cy+3); Q(hx-12,hy-7,hx-8,hy); Q(hx-4,hy+6,hx+11,hy+2); Q(hx+17,hy-8,cx+half,cy+2); Q(cx+half+1,cy-5,cx+6,cy-5);});
    shape(jade,()=>{M(hx-9,hy-2);Q(hx+1,hy+2,hx+13,hy-3);L(hx+12,hy+3);Q(hx+1,hy+7,hx-9,hy+4);});
    line(gold,1.5,()=>{M(hx-8,hy);Q(hx+1,hy+4,hx+11,hy);});
    if(!back){
      shape('#aecac1',()=>{M(cx+6,cy-4);Q(cx+half,cy-2,cx+half-1,cy+3);L(hx+11,hy-1);L(hx+4,hy);Q(cx+10,cy+8,cx+6,cy-4);},null);
      line(shade,3,()=>{M(cx-7,cy-5);L(cx+3,cy+4);L(hx-4,hy-2);M(cx+6,cy-5);L(cx-1,cy+1);});
      line('#faf8e9',1,()=>{M(cx-5,cy-4);L(cx+4,cy+4);L(hx-2,hy-3);});
      line(gold,1.2,()=>{M(hx+6,hy+4);Q(hx+8+tail*.32,hy+13,hx+5+tail*.62,hy+19);});
    } else {
      line('#6c9b91',2,()=>{M(cx,cy-4);Q(cx+2,cy+5,hx,hy-1);});
    }
    if(!side) arm(-1,false);
    arm(1,false);

    const headX=cx+(side?2:0), headY=cy-13;
    const plume=side?-p.hair:-Math.cos(motion.angle)*p.hair;
    shape(hair,()=>{M(headX-5,headY-5);C(headX-16+plume,headY+1,headX-12+plume,cy+11,headX-18+plume,cy+15);Q(headX-4+plume,cy+13,headX,cy+1);L(headX+4,headY+1);});
    shape(back?hair:skin,()=>{ M(headX-7,headY-4); Q(headX-9,headY-11,headX,headY-11); Q(headX+8,headY-11,headX+8,headY-3); L(headX+(side?10:7),headY); Q(headX+7,headY+8,headX+1,headY+8); Q(headX-7,headY+7,headX-7,headY-4); });
    shape(hair,()=>{M(headX-8,headY+2);Q(headX-11,headY-9,headX-4,headY-12);Q(headX+6,headY-15,headX+9,headY-5);Q(headX+4,headY-4,headX,headY-7);Q(headX-4,headY-6,headX-8,headY+2);});
    shape('#293e47',()=>{M(headX-4,headY-11);Q(headX-5,headY-19,headX,headY-19);Q(headX+5,headY-18,headX+4,headY-11);});
    line(gold,2.1,()=>{M(headX-5,headY-13);L(headX+6,headY-14);});
    line('#79bcac',1.1,()=>{M(headX-6,headY-9);Q(headX-9,headY+1,headX-13+plume,cy+9);});
    if(!back) line(ink,1.1,()=>{M(headX+2,headY-1);L(headX+5,headY-1);if(!side){M(headX-4,headY-1);L(headX-2,headY-1);}});
    ctx.restore();
  }

  return { poseFor,draw };
})();
if(typeof module !== 'undefined' && module.exports) module.exports = HeroRig;
