import * as THREE from 'three';

export const GROUND_Y = 0.79;
const VIEW_DISTANCE = 1200;
const VIEW_Z = Math.sqrt(1 - GROUND_Y ** 2);
const TILE_LIMIT = 8192;
const ACTOR_LIMIT = 512;
const TAU = Math.PI * 2;
const palette = {
  jade: 0x4ed4bf, silk: 0x285b68, ivory: 0xf8d8a3, gold: 0xf9ba62,
  slate: 0x212d3e, vermilion: 0xc4544a, silver: 0xa7c5da, frost: 0x89e5ff,
};

export function createSceneRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha:false, antialias:false, powerPreference:'low-power' });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101d26);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
  scene.add(new THREE.HemisphereLight(0xb7dfed, 0x706052, 2.05));
  const light = new THREE.DirectionalLight(0xffe1b5, 2.2);
  light.position.set(-300, 520, 240);
  scene.add(light);

  const paint = new THREE.MeshStandardMaterial({ roughness:0.9, flatShading:true });
  const shadowPaint = new THREE.MeshBasicMaterial({ color:0x101b20, depthWrite:false, transparent:true, opacity:0.42 });
  const geometries = {
    box:new THREE.BoxGeometry(1, 1, 1), robe:new THREE.CylinderGeometry(0.28, 0.5, 1, 6),
    head:new THREE.IcosahedronGeometry(0.57, 0), tip:new THREE.ConeGeometry(0.5, 1, 4),
    shadow:new THREE.CircleGeometry(0.5, 12).rotateX(-Math.PI / 2),
  };
  function batch(geometry, capacity, material = paint, dynamic = true) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    if(dynamic) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  }
  const floor = batch(geometries.box, TILE_LIMIT, paint, false);
  const walls = batch(geometries.box, TILE_LIMIT, paint, false);
  const forms = {
    box:batch(geometries.box, ACTOR_LIMIT * 14), robe:batch(geometries.robe, ACTOR_LIMIT * 3),
    head:batch(geometries.head, ACTOR_LIMIT * 3), tip:batch(geometries.tip, ACTOR_LIMIT * 3),
    shadow:batch(geometries.shadow, ACTOR_LIMIT, shadowPaint),
  };
  const matrix = new THREE.Object3D();
  const root = new THREE.Object3D();
  const materialColor = new THREE.Color();
  const skin = new WeakMap();
  let lastGrid, width = 0, height = 0, ratio = 0, actorCount = 0;

  function add(mesh, x, y, z, sx, sy, sz, color, pitch = 0, yaw = 0, roll = 0, parent = null) {
    const i = mesh.count;
    if(i >= mesh.instanceMatrix.count) return;
    matrix.position.set(x,y,z);
    matrix.rotation.set(pitch,yaw,roll);
    matrix.scale.set(sx,sy,sz);
    matrix.updateMatrix();
    if(parent) matrix.matrix.premultiply(parent);
    mesh.setMatrixAt(i,matrix.matrix);
    if(color !== undefined) mesh.setColorAt(i, materialColor.set(color));
    mesh.count++;
  }
  function upload(mesh) {
    mesh.instanceMatrix.needsUpdate = true;
    if(mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  function buildTerrain({ grid, cols, rows, tile }) {
    floor.count = walls.count = 0;
    for(let y = 0; y < rows; y++) for(let x = 0; x < cols; x++){
      const index = y * cols + x;
      const gx = (x + 0.5) * tile, gz = (y + 0.5) * tile;
      if(grid[index]){
        const tone = ((x * 13 + y * 7) % 11);
        add(floor, gx,-2,gz,tile - 0.7,4,tile - 0.7, tone < 2 ? 0x344649 : tone < 7 ? 0x2b3c40 : 0x304247);
      } else if((x > 0 && grid[index - 1]) || (x < cols - 1 && grid[index + 1]) || grid[index - cols] || grid[index + cols]){
        // Low cutaway walls leave ground telegraphs and nearby actors visible.
        add(walls, gx,7,gz,tile,21,tile, 0x4c5d62);
        add(walls, gx,17,gz,tile - 2,4,tile - 2, 0x65767a);
      }
    }
    upload(floor); upload(walls);
    lastGrid = grid;
  }

  function actor(entity, player, time, reducedMotion) {
    const hero = entity === player;
    const boss = entity.boss;
    const bulky = entity.type === 'tank';
    const mage = entity.type === 'mage';
    const hit = !hero && entity.hitT > 0;
    let motion = skin.get(entity);
    if(!motion){
      motion = { x:entity.x, y:entity.y, t:time, yaw:Math.atan2(player.x - entity.x, player.y - entity.y), moving:false, phase:0, castUntil:0, cooldowns:hero ? {} : null };
      skin.set(entity,motion);
    }
    const dt = time - motion.t;
    if(dt > 0){
      const dx = hero ? entity.mvx || 0 : entity.x - motion.x;
      const dz = hero ? entity.mvy || 0 : entity.y - motion.y;
      motion.moving = hero ? !!entity.moving : !entity.frozen && Math.hypot(dx,dz) > dt * 5;
      if(motion.moving || boss){
        const face = boss && entity.cast ? Math.atan2(player.x - entity.x, player.y - entity.y) : Math.atan2(dx,dz);
        if(motion.moving || entity.cast){
          const diff = Math.atan2(Math.sin(face - motion.yaw), Math.cos(face - motion.yaw));
          motion.yaw += diff * Math.min(1, dt * 17);
        }
      }
      if(motion.moving) motion.phase = (motion.phase + dt * (entity.type === 'runner' ? 15 : 10)) % TAU;
      if(hero) for(const id in entity.cds){
        const cd = entity.cds[id];
        if(cd > (motion.cooldowns[id] || 0) + 0.01) motion.castUntil = time + 0.15;
        motion.cooldowns[id] = cd;
      }
      motion.x = entity.x; motion.y = entity.y; motion.t = time;
    }
    const stride = motion.moving && !reducedMotion ? Math.sin(motion.phase) : 0;
    const bob = reducedMotion ? 0 : hero ? Math.sin(time * 3) * 2 : Math.abs(stride) * 1.8;
    const size = hero ? 1.25 : boss ? 2.05 : bulky ? 1.1 : 0.81;
    const lift = hero ? 13 : 0;
    const base = hero ? palette.silk : boss ? palette.vermilion : bulky ? 0x61463e : mage ? 0x584664 : 0x3d5659;
    const trim = hero ? palette.jade : boss ? palette.gold : bulky ? 0xb78265 : mage ? 0xd1a5fc : 0xabc5ac;
    add(forms.shadow,entity.x,0.25,entity.y,entity.r * 2.15,1,entity.r * 1.8);
    root.position.set(entity.x,lift + bob,entity.y);
    root.rotation.set(0,motion.yaw,0);
    root.scale.setScalar(size);
    root.updateMatrix();
    const part = (form,x,y,z,w,h,d,c,rx = 0,ry = 0,rz = 0) =>
      add(forms[form],x,y,z,w,h,d,hit ? palette.ivory : c,rx,ry,rz,root.matrix);
    const lean = hero && motion.moving && !reducedMotion ? 0.18 : 0;
    const cast = !!entity.cast && !entity.idle;
    const heroCast = hero && time < motion.castUntil;
    part('robe',0,24,1,24,35,18,base,lean);
    part('box',0,19,1,19,4,14,trim);
    part('head',0,46,2,13,13,12,hero || boss ? palette.ivory : 0x8eac92);
    part('robe',0,51,0,15,7,14,hero ? palette.slate : base);
    if(hero || boss){
      part('tip',0,56,-1,boss ? 19 : 9,10,10,trim);
      part('box',0,31,-9,19,27,3,trim,lean - stride * 0.12);
    }
    for(const side of [-1,1]){
      const kick = stride * side;
      const arm = cast ? -1.1 : heroCast && side === 1 ? -0.95 : kick * 0.42;
      part('robe',side * 12,29,cast ? 6 : 0,8,boss ? 19 : 15,8,base,arm,0,side * (cast ? 0.46 : 0.16));
      part('box',side * 5,7,hero ? 0 : kick * 5,6,13,7,palette.slate,kick * 0.35);
    }
    if(hero){
      part('box',0,-2,0,8,3,57,0x95ecdc);
      part('tip',0,-2,31,11,14,4,palette.ivory,Math.PI / 2);
      part('box',0,-1,-17,20,4,4,palette.gold);
    } else if(boss){
      part('box',17,27,cast ? 14 : 2,3,3,43,palette.silver,cast ? -0.38 : -0.78);
      part('box',17,25,cast ? 8 : -3,9,3,3,palette.gold);
    } else if(bulky || mage){
      part('box',14,25,9,bulky ? 12 : 4,bulky ? 24 : 34,5,trim);
      if(mage) part('head',14,43,9,9,9,9,trim);
    }
  }

  return {
    render(frame) {
      if(renderer.getContext().isContextLost()) return false;
      const { grid, player, enemies, time, lowGraphics, reducedMotion, view } = frame;
      if(!grid || !player || view.width < 1 || view.height < 1 || view.scale <= 0) return false;
      if(grid !== lastGrid) buildTerrain(frame);
      const density = Math.min(view.dpr, lowGraphics ? 0.85 : 1.25);
      if(width !== view.width || height !== view.height || ratio !== density){
        width = view.width; height = view.height; ratio = density;
        // Supplying physical dimensions avoids relying on canvas.style in the renderer.
        renderer.setSize(Math.max(1,Math.round(width * ratio)),Math.max(1,Math.round(height * ratio)),false);
      }
      const hw = width / (2 * view.scale), hh = height / (2 * view.scale);
      const cx = view.x + hw, cz = view.y + hh;
      const shiftX = view.shakeX / view.scale, shiftZ = view.shakeY / (view.scale * GROUND_Y);
      camera.left = -hw; camera.right = hw; camera.top = hh; camera.bottom = -hh;
      camera.position.set(cx - shiftX,VIEW_DISTANCE * GROUND_Y,cz - shiftZ + VIEW_DISTANCE * VIEW_Z);
      camera.lookAt(cx - shiftX,0,cz - shiftZ);
      camera.updateProjectionMatrix();
      for(const mesh of Object.values(forms)) mesh.count = 0;
      actor(player,player,time,reducedMotion);
      actorCount = 1;
      for(const enemy of enemies){
        if(actorCount >= ACTOR_LIMIT) break;
        if(enemy.dead || Math.abs(enemy.x - cx) > hw + 135 || Math.abs(enemy.y - cz) > hh / GROUND_Y + 150) continue;
        actor(enemy,player,time,reducedMotion);
        actorCount++;
      }
      for(const mesh of Object.values(forms)) upload(mesh);
      renderer.render(scene,camera);
      return true;
    },
    stats:() => ({ actors:actorCount, draws:renderer.info.render.calls, triangles:renderer.info.render.triangles }),
    dispose() {
      for(const mesh of [floor,walls,...Object.values(forms)]) mesh.dispose();
      for(const geometry of Object.values(geometries)) geometry.dispose();
      paint.dispose(); shadowPaint.dispose(); renderer.dispose();
    },
  };
}
