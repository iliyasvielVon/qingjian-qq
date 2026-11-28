import * as THREE from './vendor/three-r180/three.module.min.js';
import {OrbitControls} from './vendor/three-r180/OrbitControls.js';
import {buildAvatarMesh} from './avatar-mesh.js';

function disposeMeshes(root) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of [].concat(object.material || [])) {
      materials.add(material);
      for (const item of Object.values(material)) if (item?.isTexture) textures.add(item);
    }
  });
  for (const texture of textures) { texture.dispose(); texture.source?.data?.close?.(); }
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

export async function makeModel(source, asset, signal) {
  if (!asset) return buildAvatarMesh(THREE, source.image, source.preset);
  const {GLTFLoader} = await import('./vendor/three-r180/GLTFLoader.js');
  const response = await fetch(asset, {mode:'same-origin', credentials:'same-origin', redirect:'error', signal});
  if (!response.ok) throw Error('重建模型加载失败，请重试。');
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const decoded = await new GLTFLoader().parseAsync(bytes, '');
  const root = decoded.scene;
  return {root, bytes, dispose:() => disposeMeshes(root)};
}

export async function toGLB(model) {
  if (model.bytes) return model.bytes;
  const {GLTFExporter} = await import('./vendor/three-r180/GLTFExporter.js');
  return new GLTFExporter().parseAsync(model.root, {binary:true, onlyVisible:true, maxTextureSize:2048});
}

export function createViewport(canvas, onContextLost) {
  const renderer = new THREE.WebGLRenderer({canvas, alpha:true, antialias:true, powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32,1,.035,90);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.minPolarAngle = .26; orbit.maxPolarAngle = Math.PI * .81;
  orbit.autoRotateSpeed = .85;
  orbit.rotateSpeed = .7;
  const figure = new THREE.Group();
  scene.add(figure);
  const sky = new THREE.HemisphereLight(0xfff7f1,0xe6d9db,1.72);
  const key = new THREE.DirectionalLight(0xfff0de,1.47);
  key.position.set(-3,5.5,4);
  const rim = new THREE.DirectionalLight(0xd0ebff,1.05);
  rim.position.set(2,3,-4);
  const fill = new THREE.DirectionalLight(0xffe1db,.35);
  fill.position.set(3,-.4,3);
  scene.add(sky,key,rim,fill);

  const base = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(1,1,.045,96),
    new THREE.MeshStandardMaterial({color:0xe5d4bc,metalness:.15,roughness:.75}));
  disc.position.y=-.052;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.94,.006,6,96),new THREE.MeshStandardMaterial({color:0xa98458,metalness:.45,roughness:.5}));
  ring.rotation.x=-Math.PI/2; ring.position.y=-.024; base.add(disc,ring); scene.add(base);
  let model = null, frame=0, previous=0, wantedTurn=false, stopped=false;
  let width=1, height=1, fitted=1, radius=1, fitHeight=2, fitWidth=2;

  function draw(now) {
    frame=0;
    if (stopped || document.hidden || !width || !height) return;
    if (wantedTurn) {
      const dt = previous ? Math.min((now-previous)/1000,.08) : 0;
      previous = now; orbit.update(dt);
    }
    renderer.render(scene,camera);
    if (wantedTurn) invalidate();
  }
  function invalidate() { if (!stopped && !document.hidden && !frame) frame=requestAnimationFrame(draw); }
  function visibility() { previous=0; invalidate(); }
  orbit.addEventListener('change', invalidate);
  document.addEventListener('visibilitychange',visibility);
  function fit() {
    const scale = Math.tan(camera.fov * Math.PI/360);
    return Math.max(fitHeight/(2*scale),fitWidth/(2*scale*camera.aspect)) * 1.09 + radius*.57;
  }
  function resize() {
    const box=canvas.getBoundingClientRect(); width=Math.round(box.width); height=Math.round(box.height);
    if (!width || !height) return;
    renderer.setSize(width,height,false); camera.aspect=width/height; camera.updateProjectionMatrix();
    if(model) {
      const next=fit(), offset=camera.position.clone().sub(orbit.target);
      camera.position.copy(orbit.target).add(offset.multiplyScalar(next/fitted)); fitted=next;
      orbit.minDistance=fitted*.36; orbit.maxDistance=fitted*2.2; orbit.update();
    }
    invalidate();
  }
  const observer=new ResizeObserver(resize); observer.observe(canvas.parentElement); resize();
  function angle(azimuth=0) {
    const elev=.095, horizontal=fitted*Math.cos(elev);
    camera.position.set(Math.sin(azimuth)*horizontal,orbit.target.y + Math.sin(elev)*fitted,Math.cos(azimuth)*horizontal);
    orbit.update(); invalidate();
  }
  function setModel(value) {
    if (model) figure.remove(model.root);
    model=value;
    if (!model) { base.visible=false; invalidate(); return; }
    figure.position.set(0,0,0); figure.scale.setScalar(1); figure.add(value.root);
    const b=new THREE.Box3().setFromObject(value.root), size=b.getSize(new THREE.Vector3()), center=b.getCenter(new THREE.Vector3());
    if (![size.x,size.y,size.z].every(n => Number.isFinite(n) && n>0)) throw Error('模型缺少可显示的三维几何。');
    const scale=2.65/size.y;
    figure.scale.setScalar(scale); figure.position.set(-center.x*scale,-b.min.y*scale,-center.z*scale);
    radius=Math.max(size.x,size.z)*scale*.5;
    base.scale.setScalar(Math.max(.58,radius*.75)); base.visible=true;
    fitHeight=2.82; fitWidth=radius*2.12;
    orbit.target.set(0,1.31,0); fitted=fit(); orbit.minDistance=fitted*.36; orbit.maxDistance=fitted*2.2;
    angle(0);
  }
  function turn(value) { wantedTurn=value; orbit.autoRotate=value; previous=0; invalidate(); }
  function zoom(factor) {
    const offset=camera.position.clone().sub(orbit.target);
    const distance=THREE.MathUtils.clamp(offset.length()*factor, orbit.minDistance,orbit.maxDistance);
    camera.position.copy(orbit.target).add(offset.setLength(distance)); orbit.update(); invalidate();
  }
  function keyboard(e) {
    const steps={ArrowLeft:-.13, ArrowRight:.13};
    if (e.key in steps) {
      const offset=camera.position.clone().sub(orbit.target).applyAxisAngle(new THREE.Vector3(0,1,0),steps[e.key]);
      camera.position.copy(orbit.target).add(offset); orbit.update(); invalidate();
    } else if (e.key==='+' || e.key==='=') zoom(.84);
    else if (e.key==='-') zoom(1.18);
    else if (e.key==='Home') angle(0);
    else return;
    e.preventDefault();
  }
  function lost(e) { e.preventDefault(); if (!stopped) onContextLost(); }
  canvas.addEventListener('webglcontextlost',lost);
  canvas.addEventListener('keydown',keyboard);
  function dispose() {
    stopped=true; cancelAnimationFrame(frame);
    canvas.removeEventListener('webglcontextlost',lost); canvas.removeEventListener('keydown',keyboard);
    document.removeEventListener('visibilitychange',visibility);
    observer.disconnect(); orbit.removeEventListener('change',invalidate); orbit.dispose();
    if(model) figure.remove(model.root);
    disposeMeshes(base); renderer.dispose(); renderer.forceContextLoss();
  }
  return {setModel,angle,zoom,turn,dispose};
}
