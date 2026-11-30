// Only a click renders this 1x1 ID pass. The same indexed mesh, skin matrices,
// camera and depth test as the visible frame determine which person was touched.
import * as THREE from '../vendor/three-r180/three.module.min.js';

function classify(bone,x,y,z,actor) {
  const radial=Math.abs(x);
  const flank=bone.endsWith('L')?'left':bone.endsWith('R')?'right':radial>1.15?(x>0?'left':'right'):null;
  let part;
  if(bone==='hair')part='hair';
  else if(bone==='tail')part='back';
  else if(bone==='head' || bone==='jaw' || bone.startsWith('eye')){
    if(radial>4.8 && y>20 && y<25 && z>-.9)part='ear';
    else if(y>25 || z<-.8)part='head';
    else if(bone==='head' && radial<1.2 && y>20.2 && y<22.3 && z>3.8)part='nose';
    else part='face';
  }else if(bone.startsWith('upperArm')){
    part=y>=15.8?'shoulder':'arm';
  }else if(bone.startsWith('forearm')){
    part=y<9.35?'hand':'arm';
  }else if(bone.startsWith('shin') || bone.startsWith('leg')){
    part=y<2.05?'foot':'leg';
  }else if(y>14.3 && radial>3.0)part='shoulder';
  else if(z<-1.0)part='back';
  else if(y<10.8 || (radial>2.85 && y<13.2))part='waist';
  else if(y<13.1)part='belly';
  else part='chest';
  return {id:actor.memberId,part,side:part==='nose'?null:flank};
}
const vertexShader=`
#include <common>
#include <skinning_pars_vertex>
varying vec3 authored;
flat varying float joint;
void main(){
  authored=position;
  joint=0.0;
  #ifdef USE_SKINNING
    joint=skinWeight.x>=skinWeight.y ? skinIndex.x : skinIndex.y;
  #endif
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}`;
const fragmentShader=`
uniform float person;
varying vec3 authored;
flat varying float joint;
void main(){
  float depth=clamp(floor((authored.z+9.0)*0.6),0.0,11.0);
  gl_FragColor=vec4(person/255.0,(joint*12.0+depth)/255.0,
    clamp((authored.x+16.0)/32.0,0.0,1.0),clamp((authored.y+2.0)/38.0,0.0,1.0));
}`;
export function createBodyPicker(renderer,scene) {
  const target=new THREE.WebGLRenderTarget(1,1,{depthBuffer:true,stencilBuffer:false});
  const camera=new THREE.OrthographicCamera(),pixel=new Uint8Array(4),materials=[];
  const mask=new THREE.MeshBasicMaterial({color:0,toneMapped:false});
  function material(index){
    if(!materials[index])materials[index]=new THREE.ShaderMaterial({vertexShader,fragmentShader,
      uniforms:{person:{value:index+1}},blending:THREE.NoBlending,toneMapped:false});
    return materials[index];
  }
  function hit(x,y,w,h,main,actors){
    if(!Number.isFinite(x+y) || x<0 || y<0 || x>=w || y>=h || !actors.size)return null;
    const cw=renderer.domElement.width,ch=renderer.domElement.height;
    const px=Math.floor(x*cw/w),py=Math.floor(y*ch/h);
    camera.copy(main,false);camera.setViewOffset(cw,ch,px,py,1,1);
    const previous=renderer.getRenderTarget(),restore=[],slots=[];
    try{
      for(const actor of actors.values()){
        const mesh=actor.rig.root.children[0];
        restore.push([mesh,mesh.material]);mesh.material=material(slots.length);slots.push(actor);
        if(actor.console?.mesh.visible){
          const item=actor.console.mesh;restore.push([item,item.material]);item.material=mask;
        }
      }
      renderer.setRenderTarget(target);renderer.render(scene,camera);
      renderer.readRenderTargetPixels(target,0,0,1,1,pixel);
    }finally{
      for(const [mesh,original] of restore)mesh.material=original;
      renderer.setRenderTarget(previous);
    }
    const actor=slots[pixel[0]-1];if(!actor)return null;
    const mesh=actor.rig.root.children[0];
    const joint=mesh.skeleton.bones[Math.floor(pixel[1]/12)];
    if(!joint)return null;
    return classify(joint.name,pixel[2]/255*32-16,pixel[3]/255*38-2,((pixel[1]%12)+.5)/.6-9,actor);
  }
  return {hit,dispose(){for(const mat of materials)mat.dispose();mask.dispose();target.dispose();}};
}
