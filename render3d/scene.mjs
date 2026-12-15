import * as THREE from 'three';
import { createTerrain } from './terrain.mjs';
import { createActors } from './actors.mjs';
import { createSkillVisuals } from './skills.mjs';
import { GROUND_Y } from './projection.mjs';
export { GROUND_Y } from './projection.mjs';

const VIEW_DISTANCE = 1200;
const VIEW_Z = Math.sqrt(1 - GROUND_Y ** 2);

export function createSceneRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha:false, antialias:true, powerPreference:'low-power' });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b141c);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
  scene.add(new THREE.HemisphereLight(0xcce8fb, 0x686052, 1.55));
  const light = new THREE.DirectionalLight(0xffebd4, 1.85);
  light.position.set(-300, 520, 240);
  scene.add(light);

  const terrain = createTerrain(THREE, scene);
  const actors = createActors(THREE, scene);
  const skills = createSkillVisuals(THREE, scene);
  let width = 0, height = 0, ratio = 0;

  return {
    render(frame) {
      if(renderer.getContext().isContextLost()) return false;
      const { grid, player, lowGraphics, view } = frame;
      if(!grid || !player || view.width < 1 || view.height < 1 || view.scale <= 0) return false;
      terrain.update(frame);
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
      const bounds = { cx, cz, hw, hh };
      actors.update(frame,bounds);
      skills.update(frame,bounds);
      renderer.render(scene,camera);
      return true;
    },
    stats:() => ({ actors:actors.count, draws:renderer.info.render.calls, triangles:renderer.info.render.triangles, ...terrain.stats() }),
    dispose() {
      terrain.dispose(); actors.dispose(); skills.dispose(); renderer.dispose();
    },
  };
}
