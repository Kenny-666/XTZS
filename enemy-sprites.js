/* Canvas atlas renderer shared by the campaign and the TapTap co-op trial. */
const EnemySprites = (() => {
  const types = ['walker', 'runner', 'tank', 'mage'];
  const actionRows = { attack:0, cast:1, hit:2, death:3 };
  const actionLengths = { attack:0.26, cast:0.36, hit:0.22, death:0.48 };
  const walkFrames = [1, 2, 3, 2];

  function lightForTerrain(image, palette) {
    const canvas = document.createElement('canvas');
    const width = canvas.width = image.naturalWidth;
    const height = canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently:true });
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height);
    const data = pixels.data;
    const stride = width * 4;
    for (let y = 2; y < height; y++) {
      for (let x = 2; x < width; x++) {
        const i = y * stride + x * 4;
        if (data[i + 3] < 48) continue;
        const above = Math.min(data[i - 2 * stride + 3], data[i - stride - 5]);
        const rim = (1 - above / 255) * palette.edge;
        const red = Math.max(0, Math.min(1, (data[i] - data[i + 1] - 10) / 42));
        const jade = palette.jade
          ? palette.jade * Math.max(0, Math.min(1, (data[i + 1] - data[i] - 2) / 19)) : 0;
        data[i] += palette.lift[0] + (palette.rim[0] - data[i]) * rim + red * palette.accent;
        data[i + 1] += palette.lift[1] + (palette.rim[1] - data[i + 1]) * rim + jade;
        data[i + 2] += palette.lift[2] + (palette.rim[2] - data[i + 2]) * rim + jade * 0.64;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  }

  const terrainLight = {
    '玄剑宗':{ lift:[5,6,6], rim:[174,205,208], edge:0.18, accent:0, jade:34 },
    '赤霄谷':{ lift:[15,15,16], rim:[233,211,186], edge:0.24, accent:25 },
    '玄冰宫':{ lift:[7,8,9], rim:[207,225,236], edge:0.20, accent:0 },
    '白骨观':{ lift:[8,10,9], rim:[227,224,207], edge:0.22, accent:0 },
    '万毒门':{ lift:[12,10,15], rim:[198,214,232], edge:0.23, accent:0 },
    '天音阁':{ lift:[10,10,8], rim:[238,224,187], edge:0.22, accent:0 },
  };

  function load(sources, sect) {
    const atlases = Object.create(null);
    if (typeof Image !== 'function' || typeof document === 'undefined') return atlases;
    const light = terrainLight[sect];
    for (const type of types) {
      const pair = atlases[type] = {};
      for (const key of ['move', 'action']) {
        const url = sources[type]?.[key];
        if (!url) continue;
        const image = new Image();
        image.onload = () => {
          pair[key] = light ? lightForTerrain(image, light) : image;
        };
        image.src = url;
      }
    }
    return atlases;
  }

  function actionFrame(event, time) {
    if (!event) return null;
    const duration = actionLengths[event.kind];
    const age = Math.max(0, time - event.at);
    if (!duration || age >= duration) return null;
    const first = event.released ? (event.kind === 'cast' ? 2 : 1) : 0;
    const remainingFrames = 3 - first;
    return {
      kind:event.kind,
      frame:first + Math.min(remainingFrames - 1, Math.floor(age / duration * remainingFrames)),
      alpha:event.kind === 'death' ? Math.min(1, (duration - age) / 0.16) : 1,
    };
  }

  function draw(ctx, atlases, type, pose) {
    const atlas = atlases[type];
    const action = pose.action;
    const isAction = action && atlas?.action;
    const image = isAction ? atlas.action : atlas?.move;
    if (!image || (action?.kind === 'death' && !isAction)) return false;
    const cols = isAction ? 3 : 4;
    const rows = isAction ? 4 : 1;
    const sourceWidth = image.width / cols;
    const sourceHeight = image.height / rows;
    const col = isAction ? action.frame : pose.moving ? walkFrames[Math.floor(pose.phase * walkFrames.length) % walkFrames.length] : 0;
    const row = isAction ? actionRows[action.kind] : 0;
    const width = pose.height * sourceWidth / sourceHeight;
    ctx.save();
    ctx.globalAlpha = (pose.alpha ?? 1) * (isAction ? action.alpha : 1);
    ctx.translate(pose.x, pose.y);
    ctx.scale(pose.flip, 1);
    ctx.drawImage(image, col * sourceWidth, row * sourceHeight, sourceWidth, sourceHeight,
      -width / 2, -pose.height, width, pose.height);
    ctx.restore();
    return true;
  }

  function createLibrary(sources) {
    const jadeArt = load(sources['玄剑宗'], '玄剑宗');
    let activeSect, activeArt;
    return function forSect(name) {
      if (name === '玄剑宗') return jadeArt;
      const source = Object.hasOwn(sources, name) ? sources[name] : null;
      if (!source) return null;
      if (activeSect !== name) {
        activeSect = name;
        activeArt = load(source, name);
      }
      return activeArt;
    };
  }

  return { types, createLibrary, draw, actionFrame, deathLength:actionLengths.death };
})();
