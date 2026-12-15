import { createSceneRenderer, GROUND_Y } from './scene.mjs';

window.createXTZSPreview = function createXTZSPreview(stage, overlay, status) {
  const canvas = document.createElement('canvas');
  canvas.className = 'preview3d-canvas';
  canvas.setAttribute('aria-hidden','true');
  canvas.hidden = true;
  let view, failed = false, lost = false;
  function fallback(message) {
    canvas.hidden = true;
    status.textContent = message;
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    fallback('3D 暂不可用 · 已回到 2D');
  });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; });
  try {
    view = createSceneRenderer(canvas);
    stage.insertBefore(canvas,overlay);
  } catch (error) {
    fallback('此设备无法启动 3D · 当前为 2D');
    return null;
  }
  return {
    groundY:GROUND_Y,
    render(frame) {
      if(failed || lost) return false;
      try {
        if(!view.render(frame)) return false;
        if(canvas.hidden){
          canvas.hidden = false;
          status.textContent = '3D 美术测试';
        }
        const width = frame.view.width + 'px', height = frame.view.height + 'px';
        if(canvas.style.width !== width) canvas.style.width = width;
        if(canvas.style.height !== height) canvas.style.height = height;
        return true;
      } catch (error) {
        failed = true;
        fallback('3D 渲染失败 · 已回到 2D');
        view.dispose();
        canvas.remove();
        return false;
      }
    },
    stats:() => canvas.hidden ? null : view.stats(),
  };
};
