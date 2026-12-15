import { GROUND_Y } from './projection.mjs';

// Original procedural geometry. World Y is up; simulation y maps to world Z.
const TAU = Math.PI * 2;
const QUARTER = Math.PI / 2;
const CAPACITY = 512;
const SIDES = [-1, 1];
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

const HERO = [0x287c78, 0x134248, 0xeff5e6, 0xd7ad59, 0x82efce];
const SECTS = new Map([
  ['#1b6b62', [0x3fb6a8, 0x1b6b62, 0xb7f5ec]],
  ['#8c2c1e', [0xe0533d, 0x8c2c1e, 0xffc0a3]],
  ['#2e5f96', [0x6aa8e8, 0x2e5f96, 0xcfe9ff]],
  ['#6e6a5c', [0xc9c4b4, 0x6e6a5c, 0xa7e0a0]],
  ['#4c2e96', [0x8b5cf6, 0x4c2e96, 0xdcc6ff]],
  ['#8a6b24', [0xe8c46a, 0x8a6b24, 0xfff3c4]],
]);
const SWORD_SECT = SECTS.get('#1b6b62');
const INK = 0x18212d, SKIN = 0xe8be99, PEARL = 0xdce4e7, STEEL = 0x8eaab5;
const ICE = 0x87dcff;

// Closed lofts with faceted normals. Rings are [height, half-width, half-depth, depth offset].
function loft(THREE, sides, rings) {
  const vertices = [], points = rings.map(([y, w, d, z = 0]) =>
    Array.from({ length:sides }, (_, i) => {
      const a = TAU * (i + 0.5) / sides;
      return [Math.sin(a) * w, y, z + Math.cos(a) * d];
    }));
  for(let i = 0; i < sides; i++){
    const j = (i + 1) % sides;
    for(let k = 1; k < rings.length; k++){
      const lo = points[k - 1], hi = points[k];
      vertices.push(...lo[i], ...lo[j], ...hi[j], ...lo[i], ...hi[j], ...hi[i]);
    }
    const top = rings.length - 1;
    vertices.push(0, rings[0][0], rings[0][3] ?? 0, ...points[0][j], ...points[0][i]);
    vertices.push(0, rings[top][0], rings[top][3] ?? 0, ...points[top][i], ...points[top][j]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Adds independent actor batches. update(frame, {cx,cz,hw,hh}) takes camera half extents
 * in world units before ground foreshortening. count is the visible actor count after culling. */
export function createActors(THREE, scene) {
  const cloth = new THREE.MeshStandardMaterial({ roughness:0.88, flatShading:true });
  const metal = new THREE.MeshStandardMaterial({ roughness:0.37, metalness:0.38, flatShading:true });
  const aura = new THREE.MeshBasicMaterial({ toneMapped:false });
  const shade = new THREE.MeshBasicMaterial({ color:0x101b20, opacity:0.38, transparent:true, depthWrite:false });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const facet = new THREE.IcosahedronGeometry(0.57, 0);
  const robe = loft(THREE, 8, [[-.5,.5,.5],[-.25,.42,.44],[.18,.31,.35],[.5,.34,.38]]);
  const body = loft(THREE, 8, [[-.5,.34,.36],[-.12,.38,.42],[.33,.52,.5],[.5,.33,.34]]);
  const fold = loft(THREE, 6, [[-.5,.09,.12,-.22],[-.34,.51,.34,-.15],[.12,.44,.5],[.5,.24,.36,.09]]);
  const blade = loft(THREE, 4, [[-.5,.27,.24],[-.42,.6,.6],[.27,.44,.49],[.5,.012,.015]]);
  const ring = new THREE.TorusGeometry(1,.048,4,24);
  const shadow = new THREE.CircleGeometry(.5, 16).rotateX(-QUARTER);
  const batches = {};
  const shapes = {
    box:[box,cloth], face:[facet,cloth], robe:[robe,cloth], body:[body,cloth], fold:[fold,cloth],
    trim:[box,metal], jewel:[facet,metal], blade:[blade,metal],
    flare:[facet,aura], seal:[ring,aura], shadow:[shadow,shade],
  };
  const root = new THREE.Object3D(), local = new THREE.Object3D(), part = new THREE.Object3D();
  const joint = new THREE.Matrix4(), world = new THREE.Matrix4();
  const tint = new THREE.Color(), colors = new Map();
  const group = new THREE.Group();
  group.name = 'Procedural actors';
  const motionByEntity = new WeakMap();
  const hitColor = new THREE.Color(0xffead2), frostColor = new THREE.Color(0x84d8ff);
  let count = 0, disposed = false;

  function color(value) {
    if(!colors.has(value)) colors.set(value, new THREE.Color(value));
    return colors.get(value);
  }

  function stamp(mesh, matrix, swatch, frost = 0, hit = 0) {
    const i = mesh.count++;
    mesh.setMatrixAt(i, matrix);
    if(swatch !== undefined){
      tint.copy(color(swatch)).lerp(frostColor, frost).lerp(hitColor, hit);
      mesh.setColorAt(i, tint);
    }
  }

  function place(kind, x, y, z, w, h, d, swatch, rx = 0, ry = 0, rz = 0, parent = null) {
    part.position.set(x,y,z); part.rotation.set(rx,ry,rz); part.scale.set(w,h,d);
    part.updateMatrix();
    if(parent) part.matrix.premultiply(parent);
    stamp(batches[kind], part.matrix, swatch);
  }

  // Each costume is authored once as rigid pieces in joint-local space. Materials 0–4
  // are replaceable fabric, lining, highlight, metal and spirit colors, respectively.
  function costume(type) {
    const hero = type === 'hero', boss = type === 'boss', tank = type === 'tank';
    const runner = type === 'runner', mage = type === 'mage';
    const width = boss ? 25 : tank ? 27 : hero ? 22 : runner ? 16 : 20;
    const sleeve = boss ? 12 : tank ? 11 : hero ? 10 : runner ? 6 : 8;
    const hair = boss ? 0xcbd8d8 : INK;
    const pieces = {};
    let at = 'chest';
    function put(kind,x,y,z,w,h,d,swatch,rx = 0,ry = 0,rz = 0){
      part.position.set(x,y,z); part.rotation.set(rx,ry,rz); part.scale.set(w,h,d);
      part.updateMatrix();
      (pieces[at] ??= []).push({ kind, swatch, matrix:part.matrix.clone() });
    }
    put('body',0,8,0,width,22,15,1);
    put('body',0,9,1,width * .88,20,15,0);
    put('robe',0,-.5,0,width * .83,4.8,15.4,3);
    put('jewel',0,-.3,8.2,4.7,5.2,2,4);
    for(const s of SIDES){
      put('box',s * 3.2,10,8.15,2.7,15,.9,2,0,0,s * .43);
      if(hero || boss) put('trim',s * 4.8,10.5,8.24,.8,16,.9,3,0,0,s * .43);
      if(boss || tank){
        put('body',s * width * .51,16,0,boss ? 15 : 13,8,17,1,0,0,s * -.26);
        put('blade',s * width * .56,19,-1,boss ? 10 : 8,10,14,3,.05,0,s * -.72);
        put('jewel',s * width * .53,17,8,3,3,2.5,4);
      }
    }
    at = 'skirt';
    put('robe',0,tank || runner ? -5 : -8,0,width * 1.1,tank || runner ? 13 : 22,16,1);
    for(const s of SIDES){
      at = s < 0 ? 'hemL' : 'hemR';
      if(tank){
        put('body',s * 5,-7,3,11,14,12,0,-.12,0,s * .18);
        put('trim',s * 5,-10,9,6,2.2,1.6,3,0,0,s * .18);
      } else {
        const long = hero || boss || mage;
        put('fold',s * 6.7,long ? -9 : -7,-1,long ? 16 : 9,long ? 20 : 15,12,0,.10,s * .31,s * .19);
        if(long){
          put('fold',s * 4.6,-9,7,hero ? 11 : 7,20,3,2,-.07,s * .18,s * .13);
          put('fold',s * 3.3,-10,8.8,1.65,19,1.6,3,-.04,0,s * .1);
        }
      }
    }
    at = 'head';
    put('face',0,3,0,tank ? 13 : 11.8,13.0,10.9,SKIN);
    for(const s of SIDES) put('box',s * 2.35,4,4.82,1.65,.62,1,INK,0,0,s * .12);
    if(runner){
      put('robe',0,9,-.4,21,7,18,2,0,0,-.09);
      put('robe',0,6,-.4,22,2,19,1,0,0,-.09);
      put('box',0,1,4.7,8.4,3.3,2,0);
    } else if(tank){
      put('body',0,7,-.7,15,9,13,1);
      put('trim',0,7,5,13,1.6,1.5,3);
      put('blade',0,11,-.2,3.4,7.6,3.5,3,-.18);
      put('box',0,1,5,8.6,3.2,2,0);
    } else {
      put('face',0,7.2,-2.1,12,9,11.5,hair);
      for(const s of SIDES) put('fold',s * 4.7,3,-.9,4,13,7,hair,.13,0,s * -.12);
      if(boss) put('fold',0,-1.3,5.4,7,11,5,hair,-.18);
      if(hero || boss || mage){
        put('robe',0,10.5,-1.6,hero ? 8 : 12,3.6,8,3);
        put('blade',0,14,-1,hero ? 5.5 : 8,hero ? 7.5 : 12,5.3,3,-.2);
        put('jewel',0,11.8,1.3,3.3,4.8,2.2,4);
        for(const s of SIDES) put('blade',s * 5,12,-1,3.2,boss ? 10 : 5.7,4.5,3,-.18,0,s * -.49);
        if(hero) put('trim',0,10.2,-2,17,.95,1.4,3,0,0,-.17);
      }
    }
    if(hero || boss || runner || mage){
      at = 'tail';
      for(const s of SIDES){
        put('fold',s * (boss ? 5 : 3),boss ? -10 : -8,-2.7, boss ? 7 : 5,
          runner ? 13 : boss ? 24 : 21,4,runner ? 0 : hair,.27,0,s * .14);
        if(hero || boss) put('fold',s * 7,-15,-4,3,24,2,hero ? 2 : 3,.31,0,s * .21);
      }
    }
    if(boss){
      at = 'chest';
      for(const s of SIDES){
        put('blade',s * 10,15,-8.8,6,33,3,3,-.14,0,s * -.24);
        put('fold',s * 7,2,-7.6,12,28,4,2,.11,0,s * -.27);
        put('jewel',s * 14,24,-10,3.8,6,3.5,4);
      }
    }
    for(const s of SIDES){
      const left = s < 0;
      at = left ? 'armL' : 'armR';
      put('body',0,-4,0,sleeve,11,sleeve,0);
      at = left ? 'foreL' : 'foreR';
      put('robe',0,-3.7,-.4,sleeve * (hero || boss ? 1.3 : 1),10,sleeve,hero ? 2 : 0);
      put('robe',0,-8,0,sleeve * (hero || boss ? 1.05 : .85),2,sleeve * .83,3);
      put('face',0,-9.5,.5,4.3,4.9,4.2,SKIN);
      if(!left && !hero){
        if(mage){
          put('trim',0,-9,7,2.1,2.1,25,STEEL,-.22,0,-.09);
          put('jewel',0,-11.8,20,7,7,8,4);
        } else {
          put('blade',0,-9, boss ? 22 : 16,boss ? 6 : 4,boss ? 33 : 23,4,PEARL,QUARTER);
          put('trim',0,-9,7,boss ? 13 : 8,2.6,2.7,3);
          put('box',0,-9,2,2.8,2.8,9,INK);
        }
      }
      if(left && tank){
        put('body',-2,-5,5,16,21,5,1,0,.36,.2);
        put('body',-2,-5,7,12,17,4,3,0,.36,.2);
        put('jewel',-2,-3,10,6,7,3,0);
      }
      at = left ? 'legL' : 'legR';
      put('box',0,-5,0,tank ? 6.3 : 5,10.5,5,1);
      at = left ? 'shinL' : 'shinR';
      put('box',0,-4.6,0,tank ? 6.1 : 4.4,9.8,4.9,INK);
      if(tank) put('body',0,-4,2,6,8,2.4,3);
      at = left ? 'footL' : 'footR';
      put('body',0,-2.15,1.65,tank ? 7.1 : 5.4,4.3,8.6,INK);
    }
    return { pieces, shoulder:width * .51, hips:tank ? 6 : 4.7,
      scale:hero ? 1.2 : boss ? 1.74 : tank ? 1.1 : runner ? .87 : mage ? .97 : .91 };
  }

  const rigs = Object.fromEntries(['hero','boss','tank','runner','mage','walker'].map(type => [type,costume(type)]));
  for(const [kind,[geometry,material]] of Object.entries(shapes)){
    const perActor = Math.max(1,...Object.values(rigs).map(({ pieces }) =>
      Object.values(pieces).flat().filter(piece => piece.kind === kind).length));
    // Reserve a few extra stamps for airborne blades and status effects.
    const extra = kind === 'flare' ? 6 : kind === 'seal' ? 2 : 0;
    const heroExtra = { blade:2, trim:2, jewel:1, fold:2 }[kind] ?? 0;
    const mesh = new THREE.InstancedMesh(geometry,material,(perActor + extra) * CAPACITY + heroExtra);
    mesh.name = `Actor ${kind}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if(kind !== 'shadow'){
      mesh.setColorAt(0,tint.set(0xffffff));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    batches[kind] = mesh;
  }
  scene.add(group);

  const palettes = new Map([...SECTS.values()].map(([base,dark,light]) =>
    [base, [[base,dark,light,0xab9270,light],[dark,0x17292f,0xe0ddc3,0xe4b45b,light]] ]));

  function motionFor(entity, player, time, hero) {
    let motion = motionByEntity.get(entity);
    if(!motion){
      const dx = hero ? entity.mvx || 0 : player.x - entity.x;
      const dz = hero ? entity.mvy || 0 : player.y - entity.y;
      motion = { x:entity.x, z:entity.y, time, yaw:Math.atan2(dx,dz), phase:entity.wob || 0,
        moving:hero && !!entity.moving, castUntil:-Infinity, skill:null, cds:Object.create(null) };
      motionByEntity.set(entity,motion);
      if(hero && entity.cds) Object.assign(motion.cds,entity.cds);
    }
    const elapsed = time - motion.time;
    if(elapsed !== 0){
      const dt = elapsed > 0 ? Math.min(elapsed,.08) : 0;
      const continuous = elapsed > 0 && elapsed < .25;
      const dx = hero ? entity.mvx || 0 : continuous ? entity.x - motion.x : 0;
      const dz = hero ? entity.mvy || 0 : continuous ? entity.y - motion.z : 0;
      motion.moving = !entity.frozen && (hero ? !!entity.moving : Math.hypot(dx,dz) > elapsed * 6 && continuous);
      if(!entity.frozen && (motion.moving || (entity.cast && !entity.idle))){
        const face = entity.cast && !entity.idle
          ? Number.isFinite(entity.cast.angle) ? QUARTER - entity.cast.angle : Math.atan2(player.x - entity.x,player.y - entity.y)
          : Math.atan2(dx,dz);
        const delta = face - motion.yaw;
        motion.yaw += Math.atan2(Math.sin(delta),Math.cos(delta)) * Math.min(1,dt * 18);
      }
      if(motion.moving) motion.phase = (motion.phase + dt * (entity.type === 'runner' ? 16 : entity.type === 'tank' ? 8 : 11)) % TAU;
      if(elapsed < 0) motion.castUntil = -Infinity;
      if(hero && entity.cds){
        let skill;
        for(const id in entity.cds){
          const cd = entity.cds[id];
          if(continuous && cd > Math.max(0,motion.cds[id] ?? 0) + .04 && (skill === undefined || id === 'frost')) skill = id;
          motion.cds[id] = cd;
        }
        if(skill !== undefined){
          motion.skill = skill;
          motion.castUntil = time + .26;
        }
      }
      motion.x = entity.x; motion.z = entity.y; motion.time = time;
    }
    return motion;
  }

  const chest = new THREE.Matrix4(), head = new THREE.Matrix4(), shoulder = new THREE.Matrix4();
  const elbow = new THREE.Matrix4(), thigh = new THREE.Matrix4(), shin = new THREE.Matrix4();
  function pose(target, parent, x,y,z, rx = 0,ry = 0,rz = 0){
    local.position.set(x,y,z); local.rotation.set(rx,ry,rz); local.updateMatrix();
    return target.multiplyMatrices(parent,local.matrix);
  }

  function draw(entity, player, time, reduced) {
    const hero = entity === player, boss = !!entity.boss, type = hero ? 'hero' : boss ? 'boss' : entity.type;
    const tank = type === 'tank', runner = type === 'runner';
    const rig = rigs[type] || rigs.walker;
    const faction = SECTS.get(entity.sect?.dark?.toLowerCase() ?? entity.dark?.toLowerCase()) ?? SWORD_SECT;
    const palette = hero ? HERO : palettes.get(faction[0])[boss ? 1 : 0];
    const m = motionFor(entity,player,time,hero);
    const frozen = !!entity.frozen, still = reduced || frozen;
    const phase = m.phase, moving = m.moving && !still;
    const wind = still ? 0 : Math.sin(time * 3.2 + (entity.wob || 0));
    const cast = !frozen && (!!entity.cast && !entity.idle || hero && time < m.castUntil);
    const castPower = !cast ? 0 : hero ? clamp((m.castUntil - time) / .13,0,1) : 1;
    const flash = !boss && entity.hitT > 0 ? (reduced ? .22 : clamp(entity.hitT * 5,.15,.64)) : 0;
    const frost = frozen ? .68 : entity.slow > 0 ? .21 : 0;
    const radius = entity.r || (boss ? 34 : 12);
    const hover = hero ? 12 + wind * 1.65 : 0;
    const size = rig.scale;

    place('shadow',entity.x,.27,entity.y,radius * 2.15,1,radius * 1.65);
    root.position.set(entity.x,hover,entity.y);
    root.rotation.set(0,m.yaw,0); root.scale.setScalar(size); root.updateMatrix();
    const base = root.matrix;
    function paint(name, matrix) {
      const pieces = rig.pieces[name];
      if(!pieces) return;
      for(const p of pieces){
        world.multiplyMatrices(matrix,p.matrix);
        stamp(batches[p.kind],world,p.swatch < 5 ? palette[p.swatch] : p.swatch,frost,flash);
      }
    }
    const bob = moving && !hero ? Math.abs(Math.cos(phase)) * 1.4 : 0;
    const lean = moving ? hero ? .16 : runner ? .24 : .085 : 0;
    pose(chest,base,0,21 + bob,0,lean - castPower * .07,0,moving ? Math.sin(phase) * .036 : 0);
    paint('chest',chest);
    paint('skirt',pose(joint,chest,0,0,0,-lean * .6));
    pose(head,chest,0,23,0,-lean * .7,castPower * .12,-wind * .035);
    paint('head',head);
    paint('tail',pose(joint,head,0,3,-4.3,wind * .14 - lean * 1.25,0,wind * .12));
    for(const side of SIDES){
      const l = side < 0, kick = moving ? Math.sin(phase) * side : 0;
      const swing = moving ? Math.max(0,Math.cos(phase) * side) : 0;
      paint(l ? 'hemL' : 'hemR',pose(joint,chest,0,0,0,-lean - kick * (hero ? .15 : .23) + wind * .08,0,wind * side * .05));
      const reach = castPower * (l ? boss ? 1.04 : .35 : 1.36);
      pose(shoulder,chest,side * rig.shoulder,15,0,kick * .46 - reach,side * castPower * .17,side * (.16 + castPower * .27));
      paint(l ? 'armL' : 'armR',shoulder);
      pose(elbow,shoulder,0,-9.1,0,-.18 - swing * .24 - castPower * (l ? .57 : .35));
      paint(l ? 'foreL' : 'foreR',elbow);

      // Two-link sagittal IK: only the swing foot lifts; stance heels keep the ground plane.
      const z = hero ? side * 3.1 : kick * (runner ? 8 : tank ? 5.4 : 6.6);
      const down = 21 + bob - (4.3 + (hero ? 0 : swing * 4.3));
      const length = clamp(Math.hypot(z,down),.1,19.9);
      const knee = Math.PI - Math.acos(clamp((10.5 ** 2 + 9.5 ** 2 - length ** 2) / (2 * 10.5 * 9.5),-1,1));
      const hip = -Math.atan2(z,down) - Math.atan2(9.5 * Math.sin(knee),10.5 + 9.5 * Math.cos(knee));
      pose(thigh,base,side * rig.hips,21 + bob,0,hip);
      pose(shin,thigh,0,-10.5,0,knee);
      paint(l ? 'legL' : 'legR',thigh); paint(l ? 'shinL' : 'shinR',shin);
      paint(l ? 'footL' : 'footR',pose(joint,shin,0,-9.5,0,-hip - knee));
    }
    if(hero){
      pose(joint,base,0,-1.5,1,lean * .43 + wind * .013,.21);
      place('blade',0,0,10.5,10,51,4.3,0x78e5cc,QUARTER,0,0,joint);
      place('blade',0,1.65,11,2.6,44,1.0,0xe0fff2,QUARTER,0,0,joint);
      place('trim',0,0,-12,16,2.8,3.5,HERO[3],0,.16,0,joint);
      place('trim',0,0,-19,3.4,3.4,11,INK,0,0,0,joint);
      place('jewel',0,0,-25,4,4,4,HERO[4],0,0,0,joint);
      place('fold',2,-1,-30,2.7,3.3,9,HERO[3],0,-.27,wind * .25,joint);
      place('fold',4,-2,-33,2.3,2.5,9,HERO[2],0,-.39,wind * .32,joint);
      if(moving) for(let i = 0; i < 3; i++){
        const drift = (time * 8 + i / 3) % 1;
        place('flare',Math.sin(i * 2.4) * (3 + drift * 3),-2 - drift * 5,-27 - drift * 22,
          2 - drift,2 - drift,6 - drift * 3,0x67cab7,0,0,0,joint);
      }
    }
    if(cast){
      const glint = hero && m.skill === 'frost' ? ICE : palette[4];
      const pulse = still ? 1 : 1 + .12 * Math.sin(time * 22);
      place('flare',rig.shoulder,25,17,4.6 * pulse,5.8 * pulse,4.6 * pulse,glint,0,0,.35,base);
      if(boss) place('seal',0,32,-10,17 * pulse,17 * pulse,2.4,glint,0,0,0,base);
    }
    if(frozen || entity.slow > 0){
      const n = frozen ? 5 : 2;
      place('seal',entity.x,.7,entity.y,radius * .88,radius * .77,1.4,ICE,-QUARTER);
      for(let i = 0; i < n; i++){
        const a = i * TAU / n + .27, height = frozen ? 11 + i % 3 * 7 : 6;
        place('flare',entity.x + Math.sin(a) * radius * .69,height * .46,entity.y + Math.cos(a) * radius * .61,
          height * .32,height,height * .32,i % 2 ? 0xb6eeff : 0x68b8e8,.2 * Math.cos(a),a,.2 * Math.sin(a));
      }
    } else if(entity.burn > 0){
      for(let i = 0; i < 2; i++){
        const rise = still ? .35 + i * .3 : (time * 2.2 + i * .47) % 1;
        place('flare',sideOffset(i),6 + rise * 22,2,3 - rise,5 - rise,3 - rise,i ? 0xffb75f : 0xff7a3c,0,0,0,base);
      }
    }
  }

  function sideOffset(i) { return i === 0 ? -7 : 7; }

  function update(frame, bounds) {
    if(disposed) return;
    for(const mesh of Object.values(batches)) mesh.count = 0;
    count = 0;
    const { player, enemies = [], time = 0, reducedMotion = false } = frame;
    if(player){
      draw(player,player,time,reducedMotion);
      count++;
      // Keep elites present even if the crowd reaches the instance budget.
      for(const bosses of [true,false]) for(const enemy of enemies){
        if(count >= CAPACITY) break;
        if(enemy === player || enemy.dead || !!enemy.boss !== bosses) continue;
        if(bounds && (Math.abs(enemy.x - bounds.cx) > bounds.hw + 135 ||
          Math.abs(enemy.y - bounds.cz) > bounds.hh / GROUND_Y + 150)) continue;
        draw(enemy,player,time,reducedMotion);
        count++;
      }
    }
    for(const mesh of Object.values(batches)){
      if(!mesh.count) continue;
      const n = mesh.count;
      mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0,n * 16);
      mesh.instanceMatrix.needsUpdate = true;
      if(mesh.instanceColor){
        mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0,n * 3);
        mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function dispose() {
    if(disposed) return;
    disposed = true;
    count = 0;
    group.removeFromParent();
    for(const mesh of Object.values(batches)) mesh.dispose();
    group.clear();
    for(const geometry of new Set(Object.values(shapes).map(([geometry]) => geometry))) geometry.dispose();
    for(const material of [cloth,metal,aura,shade]) material.dispose();
  }

  return { update, dispose, get count(){ return count; } };
}
