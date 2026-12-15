// Match the preview's orthographic tilt: game y is world z, not elevation.
import { GROUND_Y } from './projection.mjs';
const VIEW_Z = Math.sqrt(1 - GROUND_Y ** 2);
const EMPTY = [];
const clamp01 = n => Math.max(0, Math.min(1, n));

function facets(THREE) {
  const positions = [], colors = [];
  const color = new THREE.Color();
  function triangle(a, b, c, hex) {
    positions.push(...a, ...b, ...c);
    color.setHex(hex);
    for(let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  }
  function build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    return geometry;
  }
  return { triangle, build };
}

function swordGeometry(THREE) {
  const { triangle, build } = facets(THREE);
  function forge(sections, tones) {
    const rings = sections.map(([x, h, w]) => [[x,h,0], [x,0,w], [x,-h,0], [x,0,-w]]);
    for(let i = 1; i < rings.length; i++) {
      const a = rings[i - 1], b = rings[i];
      for(let j = 0; j < 4; j++) {
        const k = (j + 1) % 4;
        if(sections[i][1] > 0) triangle(a[j], b[k], b[j], tones[j]);
        triangle(a[j], a[k], b[k], tones[j]);
      }
    }
    const a = rings[0], b = rings[rings.length - 1];
    triangle(a[0], a[2], a[1], tones[1]);
    triangle(a[0], a[3], a[2], tones[2]);
    if(sections[sections.length - 1][1] > 0) {
      triangle(b[0], b[1], b[2], tones[0]);
      triangle(b[0], b[2], b[3], tones[3]);
    }
  }
  forge([[-5,1.4,3.6], [8,1.8,3.2], [16,1.2,2.2], [25,0,0]], [0xe5fffa,0x5f9ba6,0x376678,0x9adbd9]);
  forge([[-9,1.2,4.5], [-6,2.4,7], [-4,1.2,4.5]], [0xf1cc83,0x957245,0x654b38,0xe9ac55]);
  forge([[-18,2.1,2.5], [-15,2.2,2.6], [-14,1.6,1.9], [-8,1.6,1.9]], [0x4d978a,0x284951,0x233745,0x73b2a0]);
  return build();
}

function iceGeometry(THREE) {
  const { triangle, build } = facets(THREE);
  const planes = [[0,0.72,0], [0.22,1,0], [1.55,0.94,0.12], [2.28,0.62,0.23]];
  const rims = [1,0.84,1.09,0.91,1.04,0.91];
  const tones = [0x81d9f5,0x619fd1,0xa2e7f8,0x538db9,0x87cfee,0xb5edfa];
  const rings = planes.map(([y, r, offset]) => rims.map((f, i) => {
    const a = (i + 0.2) * Math.PI / 3;
    return [Math.cos(a) * r * f + offset, y + (y ? Math.sin(i * 2.1) * y * 0.11 : 0), Math.sin(a) * r * f];
  }));
  for(let i = 0; i < rims.length; i++) {
    const k = (i + 1) % rims.length;
    for(let j = 1; j < rings.length; j++) {
      const a = rings[j - 1], b = rings[j];
      triangle(a[i], b[i], b[k], tones[i]);
      triangle(a[i], b[k], a[k], tones[k]);
    }
    triangle(rings[0][i], rings[0][k], [0,0,0], 0x538db9);
    triangle(rings[3][k], rings[3][i], [0.29,2.42,-0.08], 0xd5f6ff);
  }
  return build();
}

export function createSkillVisuals(THREE, scene) {
  const group = new THREE.Group();
  group.name = 'Skill visuals';
  scene.add(group);
  const paint = new THREE.MeshStandardMaterial({ flatShading:true, roughness:0.69 });
  const bladePaint = new THREE.MeshStandardMaterial({ vertexColors:true, flatShading:true, roughness:0.46 });
  const icePaint = new THREE.MeshStandardMaterial({ vertexColors:true, flatShading:true, roughness:0.43,
    transparent:true, opacity:0.57, depthWrite:false });
  const trailPaint = new THREE.MeshBasicMaterial({ transparent:true, opacity:0.58, depthWrite:false,
    blending:THREE.AdditiveBlending, toneMapped:false });
  const batches = [];
  function batch(name, geometry, material, capacity) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    batches.push(mesh);
    group.add(mesh);
    return mesh;
  }
  const swords = batch('Flying blades', swordGeometry(THREE), bladePaint, 192);
  const trails = batch('Blade wakes', new THREE.CylinderGeometry(0.5, 0.16, 1, 3).rotateZ(-Math.PI / 2), trailPaint, 960);
  const blocks = batch('Frost prisms', iceGeometry(THREE), icePaint, 16);
  const shards = batch('Spell accents', new THREE.OctahedronGeometry(1), paint, 256);
  const seals = batch('Talisman slips', new THREE.BoxGeometry(1, 1, 1), paint, 64);
  const transform = new THREE.Object3D();
  const tint = new THREE.Color();
  let disposed = false;

  function add(mesh, x, y, z, sx, sy, sz, color, yaw = 0, tilt = 0) {
    const i = mesh.count;
    if(i >= mesh.instanceMatrix.count) return;
    transform.position.set(x, y, z);
    transform.rotation.set(0, yaw, tilt, 'YXZ');
    transform.scale.set(sx, sy, sz);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    if(color !== undefined) mesh.setColorAt(i, tint.set(color));
    mesh.count++;
  }

  function update(frame, { cx, cz, hw, hh }) {
    if(disposed) return;
    const { lowGraphics, reducedMotion, time = 0 } = frame;
    const detail = !lowGraphics && !reducedMotion;
    for(const mesh of batches) mesh.count = 0;
    function visible(x, z, elevation, margin) {
      return Math.abs(x - cx) <= hw + margin &&
        Math.abs((z - cz) * GROUND_Y - elevation * VIEW_Z) <= hh + margin;
    }
    function wake(b, lift, size) {
      let x = b.x, z = b.y;
      const samples = b.tr || EMPTY;
      const max = Math.min(samples.length, 8);
      for(let i = 0; i < max; i++) {
        const { x:nx, y:nz } = samples[i];
        const dx = x - nx, dz = z - nz, length = Math.hypot(dx, dz);
        if(length < 0.8) continue;
        const fade = 1 - i / max;
        const width = (1 + 3 * fade) * size;
        const height = lift - i * 0.85;
        const mx = (x + nx) / 2, mz = (z + nz) / 2;
        if(visible(mx, mz, height, length / 2 + width)) {
          add(trails, mx, height, mz, length + 0.3, width * 0.65, width,
            tint.set(0x93e7ff).multiplyScalar(0.58 * fade ** 2), -Math.atan2(dz, dx));
        }
        x = nx; z = nz;
      }
    }

    for(const b of frame.bullets || EMPTY) {
      if(b.life <= 0) continue;
      const yaw = -Math.atan2(b.vy || 0, b.vx || 0);
      const r = b.r || 4;
      if(b.kind === 'sword') {
        if(swords.count >= (lowGraphics ? 96 : 192) || !visible(b.x, b.y, 26, 108)) continue;
        const size = (b.sub ? 0.75 : 1) * Math.min(1.28, 0.93 + 0.045 * (b.lv || 1));
        add(swords, b.x, 26, b.y, size, size, size, undefined, yaw, detail ? 0.10 : 0);
        if(detail) wake(b, 26, size);
      } else if(visible(b.x, b.y, 17, 30)) {
        if(b.kind === 'frost') add(shards, b.x, 17, b.y, r * 2.8, r * 0.85, r, 0xa7eaff, yaw);
        if(b.kind === 'talisman' && seals.count < (lowGraphics ? 32 : 64)) {
          add(seals, b.x, 17, b.y, r * 3, 1.8, r * 2, 0xf5ac55, yaw, detail ? 0.24 : 0);
        }
      }
    }

    for(const b of frame.iceBlocks || EMPTY) {
      if(b.z?.dead || b.t >= b.life) continue;
      const x = b.x, z = b.y, r = b.r || 34;
      const drop = b.dropped ? 0 : clamp01((b.drop || 0) / 0.40);
      const lift = (reducedMotion ? 44 * drop : 95 * drop ** 2);
      const height = r * 2.42;
      if(!visible(x, z, lift + height / 2, r + height * VIEW_Z / 2 + 16)) continue;
      const yaw = (x + z) * 0.047;
      add(blocks, x, lift, z, r, r, r, undefined, yaw);
      if(detail) {
        add(shards, x - r * 0.55, lift + r * 0.52, z + r * 0.55,
          r * 0.15, r * 0.52, r * 0.16, 0xb4f0ff, yaw, -0.35);
      }
    }

    let hostileCount = 0;
    for(const b of frame.enemyBullets || EMPTY) {
      if(hostileCount >= (lowGraphics ? 56 : 160)) break;
      if(b.life <= 0 || !visible(b.x, b.y, 11, 24)) continue;
      const r = b.r || 5;
      const yaw = -Math.atan2(b.vy || 0, b.vx || 0);
      add(shards, b.x, 11, b.y, r * 1.3, r, r, b.color || 0xf28c70, yaw);
      hostileCount++;
    }

    // The DOM retains vein paths and wave/zone footprints. Only lift growing tips off the ground.
    function veinTip(seg, size) {
      if(!seg || seg.done || !seg.nodes?.length) return;
      const tip = seg.nodes[seg.nodes.length - 1];
      if(!visible(tip.x, tip.y, 9, 26)) return;
      add(shards, tip.x, 9, tip.y, size * 0.48, size, size * 0.55, 0xc6f3ff,
        -(seg.ang || 0), detail ? 0.26 + Math.sin(time * 4) * 0.12 : 0);
    }
    if(!lowGraphics) for(const v of frame.iceVeins || EMPTY) {
      veinTip(v.main, v.deep ? 13 : 10);
      if(detail) for(const branch of v.branches || EMPTY) veinTip(branch.seg, 6);
    }

    for(const mesh of batches) {
      if(!mesh.count) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if(mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose() {
    if(disposed) return;
    disposed = true;
    scene.remove(group);
    for(const mesh of batches) {
      mesh.dispose();
      mesh.geometry.dispose();
    }
    for(const material of [paint, bladePaint, icePaint, trailPaint]) material.dispose();
  }

  return { update, dispose };
}
