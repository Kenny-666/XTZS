import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function createTerrain(THREE, scene) {
  const floorMat = new THREE.MeshLambertMaterial({ color:0x63767a });
  const wallMat = new THREE.MeshLambertMaterial({ color:0x435768, vertexColors:true });
  const objectMat = new THREE.MeshStandardMaterial({ vertexColors:true, roughness:0.85 });
  const lampMat = new THREE.MeshBasicMaterial({ color:0xa8f3d6 });
  const decalMat = new THREE.MeshBasicMaterial({ color:0x9ce5e4, transparent:true, opacity:0.50, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2 });
  const meshes = [floorMat,wallMat,objectMat,lampMat,decalMat].map(material => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(),material);
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  });
  const [floor,walls,objects,lamps,decal] = meshes;
  const stone = 0x364d60, edge = 0x677e89, bronze = 0x8c7252, jade = 0x408a81;
  const steel = 0xa1bbc5, dark = 0x172b37;
  const box = new THREE.BoxGeometry();
  const column = new THREE.CylinderGeometry(0.5,0.5,1,8);
  const taper = new THREE.CylinderGeometry(0.29,0.50,1,8);
  const point = new THREE.ConeGeometry(0.5,1,4);
  const orb = new THREE.OctahedronGeometry(0.5);
  const pose = new THREE.Object3D();
  const swatch = new THREE.Color();
  let grid, floorImage, wallImage, decalImage, realm;
  let visibleProps = 0;

  function setGeometry(mesh, geometry){
    mesh.geometry.dispose();
    mesh.geometry = geometry || new THREE.BufferGeometry();
    mesh.visible = Boolean(geometry);
  }
  function setMap(material, image, repeat = false){
    material.map?.dispose();
    if(image){
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.SRGBColorSpace;
      if(repeat) texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
      texture.anisotropy = 2;
      texture.needsUpdate = true;
      material.map = texture;
    } else material.map = null;
    material.needsUpdate = true;
  }
  function surface(){
    const position = [], uv = [], color = [];
    return {
      quad(a,b,c,d,texture,tone = 1){
        const corners = [a,b,c,d];
        for(const index of [0,1,2,0,2,3]){
          const v = corners[index];
          position.push(...v);
          uv.push(...texture(v));
          color.push(tone,tone,tone);
        }
      },
      geometry(){
        const g = new THREE.BufferGeometry();
        g.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
        g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
        g.setAttribute('color',new THREE.Float32BufferAttribute(color,3));
        g.computeVertexNormals();
        return g;
      },
    };
  }
  function buildWorld(frame){
    const { cols,rows,tile } = frame;
    const top = surface(), masonry = surface();
    const fUV = ([x,,z]) => [x / (tile * 2.6), 1 - z / (tile * 2.6)];
    const wUV = ([x,,z]) => [x / (tile * 6), 1 - z / (tile * 6)];
    const xUV = ([x,y]) => [x / (tile * 6), y / tile];
    const zUV = ([,y,z]) => [z / (tile * 6), y / tile];
    const open = (x,z) => x >= 0 && z >= 0 && x < cols && z < rows && grid[z * cols + x];
    for(let row = 0; row < rows; row++) for(let col = 0; col < cols; col++){
      const x = col * tile, z = row * tile, X = x + tile, Z = z + tile;
      if(open(col,row)){
        top.quad([x,0,z],[x,0,Z],[X,0,Z],[X,0,z],fUV);
        continue;
      }
      const h = tile * 0.67;
      masonry.quad([x,h,z],[x,h,Z],[X,h,Z],[X,h,z],wUV,0.78);
      if(open(col,row+1)) masonry.quad([x,0,Z],[X,0,Z],[X,h,Z],[x,h,Z],xUV,0.73);
      if(open(col,row-1)) masonry.quad([X,0,z],[x,0,z],[x,h,z],[X,h,z],xUV,0.63);
      if(open(col-1,row)) masonry.quad([x,0,z],[x,0,Z],[x,h,Z],[x,h,z],zUV,0.64);
      if(open(col+1,row)) masonry.quad([X,0,Z],[X,0,z],[X,h,z],[X,h,Z],zUV,0.81);
    }
    setGeometry(floor,top.geometry());
    setGeometry(walls,masonry.geometry());
    const pieces = [], lights = [];
    const cap = tile * .72;
    for(let row = 0; row < rows; row++) for(let col = 0; col < cols; col++){
      if(open(col,row)) continue;
      const x=(col+.5)*tile, z=(row+.5)*tile;
      if(open(col,row+1)) part(pieces,box,x,cap,z+tile*.43,tile,5,tile*.14,edge);
      if(open(col,row-1)) part(pieces,box,x,cap,z-tile*.43,tile,5,tile*.14,edge);
      if(open(col+1,row)) part(pieces,box,x+tile*.43,cap,z,tile*.14,5,tile,edge);
      if(open(col-1,row)) part(pieces,box,x-tile*.43,cap,z,tile*.14,5,tile,edge);
      if(open(col,row+1) && (col * 7 + row * 13) % 13 === 0){
        part(pieces,box,x,15,z+tile*.50,15,30,8,stone);
        part(lights,orb,x,24,z+tile*.61,6,10,5,jade);
      }
    }
    visibleProps = 0;
    const altar = frame.props?.find(p => p.k === 'array');
    for(const p of frame.props || []){
      if(!['lamp','rack','swords','array'].includes(p.k)) continue;
      visibleProps++;
      const {x,y:z} = p;
      if(p.k === 'lamp'){
        part(pieces,column,x,4,z,31,8,31,stone);
        part(pieces,taper,x,13,z,22,12,22,edge);
        part(pieces,column,x,31,z,9,27,9,bronze);
        part(pieces,taper,x,49,z,29,10,29,stone);
        for(const dx of [-9,9]) for(const dz of [-9,9]) part(pieces,box,x+dx,61,z+dz,3,18,3,bronze);
        part(lights,orb,x,61,z,13,20,13,jade);
        part(pieces,point,x,76,z,33,15,33,stone,0,Math.PI/4);
        part(pieces,orb,x,85,z,6,8,6,bronze);
      } else if(p.k === 'rack'){
        part(pieces,box,x,4,z,70,8,27,stone);
        for(const dx of [-28,28]){
          part(pieces,box,x+dx,29,z,7,57,12,dark);
          part(pieces,box,x+dx,57,z,11,6,15,bronze);
        }
        part(pieces,box,x,44,z,63,7,9,bronze);
        part(pieces,box,x,23,z,63,6,9,dark);
        for(let i=-2;i<=2;i++) sword(pieces,x+i*11,36,z+4,31-i%2*7,i*.075,0,steel);
      } else if(p.k === 'swords'){
        part(pieces,orb,x,5,z,46,14,30,stone);
        for(let i=-1;i<=1;i++) sword(pieces,x+i*10,25,z+i*3,43-6*Math.abs(i),i*.32,i*.51,steel);
      } else {
        for(let i=0;i<8;i++){
          const a=i*Math.PI/4, dx=Math.cos(a)*92, dz=Math.sin(a)*92;
          part(pieces,column,x+dx,3,z+dz,27,6,27,stone);
          part(pieces,taper,x+dx,10,z+dz,20,9,20,edge);
          sword(pieces,x+dx,29,z+dz,33,0,-a,steel);
          part(lights,orb,x+dx,48,z+dz,6,12,6,jade);
        }
      }
    }
    finish(objects,pieces); finish(lamps,lights);
    if(altar){
      setGeometry(decal,new THREE.PlaneGeometry(altar.h || 240, altar.h || 240).rotateX(-Math.PI/2));
      decal.position.set(altar.x,0.35,altar.y);
      decal.visible = Boolean(decalImage);
    } else setGeometry(decal,null);
  }
  function part(out, template, x,y,z,w,h,d,color, pitch=0,yaw=0,roll=0){
    pose.position.set(x,y,z); pose.rotation.set(pitch,yaw,roll); pose.scale.set(w,h,d); pose.updateMatrix();
    const g = (template.index ? template.toNonIndexed() : template.clone()).applyMatrix4(pose.matrix);
    const rgb = swatch.set(color);
    const values = new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<values.length;i+=3){ values[i]=rgb.r; values[i+1]=rgb.g; values[i+2]=rgb.b; }
    g.setAttribute('color',new THREE.BufferAttribute(values,3));
    out.push(g);
  }
  function sword(out,x,y,z,h,lean,yaw,color){
    part(out,box,x,y,z,4,h,3,color,0,yaw,lean);
    part(out,point,x+Math.sin(lean)*h*.55,y-h*.55,z,4,9,3,color,Math.PI,yaw,-lean);
    part(out,box,x-Math.sin(lean)*h*.48,y+h*.48,z,12,4,5,bronze,0,yaw,lean);
  }
  function finish(mesh,parts){
    setGeometry(mesh,parts.length ? mergeGeometries(parts) : null);
    for(const g of parts) g.dispose();
  }
  return {
    update(frame){
      const art = frame.art || {};
      if(floorImage !== art.floor || realm !== art.sect){
        floorImage=art.floor;
        setMap(floorMat,floorImage,true);
        floorMat.color.set(floorImage ? 0xa7b8b4 : 0x63767a);
      }
      if(wallImage !== art.wall || realm !== art.sect){
        wallImage=art.wall;
        setMap(wallMat,wallImage,true);
        wallMat.color.set(wallImage ? 0x8fa9b9 : 0x435768);
      }
      if(decalImage !== art.array){
        decalImage=art.array;
        setMap(decalMat,decalImage);
        decal.visible = Boolean(decalImage && decal.geometry.attributes.position);
      }
      realm=art.sect;
      if(grid !== frame.grid){ grid=frame.grid; buildWorld(frame); }
    },
    stats:() => ({ texturedMap:Boolean(floorImage && wallImage), props:visibleProps }),
    dispose(){
      for(const mesh of meshes){ mesh.geometry.dispose(); mesh.material.map?.dispose(); mesh.material.dispose(); mesh.removeFromParent(); }
      for(const g of [box,column,taper,point,orb]) g.dispose();
    },
  };
}
