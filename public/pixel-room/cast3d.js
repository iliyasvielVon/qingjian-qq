import * as THREE from '../vendor/three-r180/three.module.min.js';
import {buildPixelActor} from './rig.js';
import {samplePoke,posePoke,poseTouch,pokeYaw,aimPoke,bodyPoint} from './poke-rig.js';
import {createBodyPicker} from './body-pick.js';

const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const profileYaw={sleep:.14,game:.10,window:1.04,door:.64,whisper:.69,tease:.54,roughhouse:.77};
function disposeActor(actor) {
  actor.rig.root.removeFromParent();actor.anchor.removeFromParent();
  if(actor.console) {
    const mesh=actor.console.mesh;
    mesh.removeFromParent();mesh.dispose();
    mesh.geometry.dispose();mesh.material.dispose();
  }
  actor.rig.dispose();
}
function createActor(scene,p) {
  const rig=buildPixelActor(THREE,{key:p.key,id:p.id,seed:p.salt>>>0,palette:p.palette,signature:p.signature});
  const anchor=new THREE.Group();
  anchor.name='PixelActorAnchor';
  const bounds=new THREE.Box3().setFromObject(rig.root);
  const span=bounds.max.y-bounds.min.y;
  if(!Number.isFinite(span) || span<=0){rig.dispose();throw Error('像素角色缺少可见模型');}
  const center=bounds.getCenter(new THREE.Vector3());
  rig.root.position.x-=center.x;rig.root.position.z-=center.z;rig.root.position.y-=bounds.min.y;
  anchor.add(rig.root);scene.add(anchor);
  const rest={};
  for(const [name,bone] of Object.entries(rig.bones)) {
    if(bone?.isObject3D)rest[name]={rotation:bone.rotation.clone(),position:bone.position.clone(),scale:bone.scale.clone()};
  }
  for(const bind of Object.values(rest))bind.target=bind.rotation.clone();
  return {anchor,rig,rest,span,memberId:p.id,key:p.key,signature:p.signature||'',yaw:p.direction*.45,
    activity:'',changedAt:-Infinity,offsetY:0,eyeOpen:1,console:null};
}

// Build a single instanced mesh when an actor first takes out a handheld.
function handheld(actor) {
  const parts=[
    [0,0,0,6.8,3.45,.85,0x353247], [0,.05,.48,4.52,2.83,.2,0x222b39],
    [0,.07,.62,3.99,2.18,.12,0x8fcbd1],[-.66,-.38,.7,2.64,.32,.12,0x40777b],
    [.88,-.07,.7,.83,.36,.12,0x40777b], [.76,.56,.7,.56,.38,.12,0xffdc89],
    [-2.96,0,.32,1.32,3.02,.63,0x78b9b9],[2.96,0,.32,1.32,3.02,.63,0xdd817a],
    [-2.91,.17,.71,.74,.23,.16,0x3c4650],[-2.91,.17,.71,.24,.77,.16,0x3c4650],
    [2.73,-.12,.71,.34,.34,.17,0xffe1ac],[3.13,.34,.71,.34,.34,.17,0x54536d]
  ];
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),
    new THREE.MeshBasicMaterial({toneMapped:false}),parts.length);
  const block=new THREE.Object3D(),color=new THREE.Color();
  parts.forEach(([x,y,z,w,h,d,c],index)=>{
    block.position.set(x,y,z);block.scale.set(w,h,d);block.updateMatrix();
    mesh.setMatrixAt(index,block.matrix);mesh.setColorAt(index,color.setHex(c));
  });
  mesh.name='Handheld';mesh.rotation.x=-.9;
  actor.rig.bones.spine.add(mesh);
  return {mesh,left:new THREE.Vector3(),right:new THREE.Vector3(),grip:new THREE.Vector3(.56,-3.28,.44)};
}

function updateHandheld(actor,active,elapsed,reduced) {
  if(active && !actor.console)actor.console=handheld(actor);
  const prop=actor.console;
  if(!prop)return;
  prop.mesh.visible=active;
  if(!active)return;
  const {mesh,left,right,grip}=prop,{bones}=actor.rig;
  left.copy(grip);right.set(-grip.x,grip.y,grip.z);
  bones.spine.worldToLocal(bones.forearmL.localToWorld(left));
  bones.spine.worldToLocal(bones.forearmR.localToWorld(right));
  mesh.position.addVectors(left,right).multiplyScalar(.5);
  mesh.position.z=Math.max(4.1,mesh.position.z+.55);
  const reveal=reduced?1:clamp(elapsed/.19,.035,1);
  mesh.scale.set(clamp(Math.abs(left.x-right.x)/6.45,.72,1.58)*reveal,reveal,reveal);
}

// Rotations are local to the rig. A signed side chooses the shoulder nearest the other actor.
function activityPose(kind,turn,p,sec,reduced) {
  const dir=p.direction<0?-1:1;
  const near=dir>0?'L':'R',far=dir>0?'R':'L';
  const tap=reduced?0:Math.sin(sec*11.5);
  const scan=reduced?0:Math.sin(sec*1.75);
  const pulse=reduced?.80:(1-Math.cos(sec*4.4))*.5;
  const reach=(side,upper,elbow,spread,curl=0)=>{
    const sign=side==='L'?1:-1;
    turn('upperArm'+side,upper,0,sign*spread);
    turn('forearm'+side,elbow,0,sign*curl);
  };
  switch(kind) {
    case 'sleep':
      // Cheek on folded hands, knees forward and feet tucked under the seat.
      turn('hips',-.09,0,-dir*.05);turn('spine',.16,0,-dir*.17);
      turn('head',.32+scan*.026,dir*.12,-dir*.32);
      reach(near,-.72,-1.60,.22,-.36);reach(far,-.88,-1.39,-.24,-.25);
      turn('legL',-.91,0,.06);turn('legR',-.86,0,-.04);
      turn('shinL',1.30);turn('shinR',1.21);return -.075;
    case 'game':
      turn('spine',.14);turn('head',.28+scan*.018);
      reach('L',-1.04+tap*.026,-.86,-.14,-.31);
      reach('R',-1.04-tap*.026,-.86,-.14,-.31);
      turn('legL',-.13,0,.07);turn('legR',-.1,0,-.07);return 0;
    case 'window':
      // Both forearms rest on the sill, eyes scanning across the glass.
      turn('hips',.11);turn('spine',.29);turn('head',-.18,dir*(.32+scan*.19));
      reach('L',-1.15,-.66,.16,-.12);reach('R',-1.19,-.69,.18,-.13);
      turn('legL',-.17);turn('shinL',.28);return -.025;
    case 'door':
      // One high hand braces the jamb while the head peers around its edge.
      turn('spine',.10,dir*.14,-dir*.27);turn('head',-.08,dir*(.43+scan*.12),-dir*.24);
      reach(near,-.65,-1.16,.98,.18);reach(far,-.19,-.36,-.17);
      turn('leg'+near,-.20,0,dir*.16);turn('shin'+near,.32);return -.012;
    case 'whisper':
      turn('spine',.13,dir*.09,-dir*(p.initiator?.20:.15));
      if(p.initiator) {
        turn('head',.07,dir*(.36+scan*.035),-dir*.10);
        reach(near,-1.05,-1.69,-.04,-.37);reach(far,-.13,-.40,.06);
      } else {
        // Turn the ear, with the near hand cupped behind it.
        turn('head',-.11,-dir*.36,-dir*.23);
        reach(near,-.42,-1.14,1.18,.69);reach(far,-.15,-.35,.11);
      }
      return 0;
    case 'tease':
      if(p.initiator) {
        turn('spine',.08,dir*.12,-dir*(.13+pulse*.075));
        turn('head',-.10,dir*.21,dir*.17);
        reach(near,-.68-pulse*.31,-.54,.83+pulse*.20,-.10);
        reach(far,-.14,-.77,.13);
      } else {
        turn('spine',-.12,0,dir*(.14+pulse*.15));
        turn('head',-.18,-dir*.16,dir*.22);
        reach(near,-.97,-1.14,.30,.13);reach(far,-.89,-.98,.22,-.14);
      }
      return 0;
    case 'roughhouse': {
      // One shared clock: as one player reaches, the other raises a guard.
      const attack=p.initiator?pulse:1-pulse;
      turn('hips',.09,dir*(attack-.5)*.23);
      turn('spine',.13,dir*(attack-.5)*.28,dir*(.14-attack*.31));
      turn('head',-.09,dir*.18,dir*(.10-attack*.14));
      reach(near,-.87-attack*.57,-1.14+attack*.77,.34+attack*.48,.12);
      reach(far,-.73,-1.06,.30);
      turn('leg'+near,-.37-attack*.11);turn('shin'+near,.48);
      turn('leg'+far,-.19);turn('shin'+far,.44);
      return -.042;
    }
    default:return 0;
  }
}
// Eyelid aperture and tilt use the same eye joints on authored and generated rigs.
const speechEyes={
  agree:[.81,-.035],disagree:[.78,.10],thanks:[.60,-.06],sorry:[.65,-.17],
  surprise:[1.24,0],sad:[.58,-.22],angry:[.64,.25],cheer:[.54,-.09]
};
function speechGesture(kind,add,dir,nearLeft,phase,reduced) {
  // A short line still has one complete beat. Longer lines settle after the accent.
  const accent=reduced?.62:Math.sin(Math.PI*phase)**2;
  const near=nearLeft?'L':'R',far=nearLeft?'R':'L';
  function arm(side,shoulder,elbow,spread,curl=0){
    const sign=side==='L'?1:-1,amplitude=1;
    add('upperArm'+side,shoulder*amplitude,0,sign*spread*amplitude);
    add('forearm'+side,elbow*amplitude,0,sign*curl*amplitude);
  }
  switch(kind) {
    case 'agree': {
      const nod=reduced?.21:.06+.29*Math.sin(phase*2*Math.PI)**2*(1-phase);
      add('neck',nod*.36);add('head',nod);add('spine',.07);
      arm(near,-.16,-.37,.13);break;
    }
    case 'disagree': {
      const shake=reduced?.27:Math.sin(phase*Math.PI*3)*(1-phase)*.59;
      add('head',-.055,dir*(.09+shake),-dir*.08);
      arm(near,-.62,-.72,.48,.12);break;
    }
    case 'thanks':
      add('spine',.12+.41*accent);add('head',.04+.27*accent);
      arm(near,-.62,-1.10,-.12,-.38);arm(far,-.24,-.36,-.09);break;
    case 'sorry':
      add('spine',.19);add('head',.29+.10*accent,-dir*.21,-dir*.12);
      arm('L',-.33,-.64,-.23,-.20);arm('R',-.33,-.64,-.23,-.20);break;
    case 'surprise':
      add('spine',-.12-.23*accent);add('head',-.12-.16*accent);
      arm('L',-.65,-.96,.30+accent*.19);arm('R',-.59,-.81,.37+accent*.19);break;
    case 'sad':
      add('neck',.15);add('head',.31,-dir*.08,dir*.17);add('spine',.21);
      arm(near,-.19,-.37,-.18);arm(far,-.08,-.16,-.09);break;
    case 'angry':
      add('spine',.19+accent*.10);add('head',.10,dir*.15,-dir*.08);
      arm('L',-.70,-1.12,-.46,-.43);arm('R',-.61,-.93,-.38,-.45);break;
    case 'cheer':
      add('spine',-.08-.08*accent);add('head',-.15,dir*.10,dir*.12);
      arm(near,-.62,-.70,1.39+.43*accent,.58);arm(far,-.46,-.70,.89+.28*accent,.30);break;
  }
}
function pose(actor,p,time,dt,reduced,impact) {
  const {bones}=actor.rig,base=actor.rest;
  bones.upperArmL.position.copy(base.upperArmL.position);
  bones.upperArmR.position.copy(base.upperArmR.position);
  const salt=(p.salt>>>0)%997;
  const motionTime=time+(p.motionOffset||0);
  const newTake=p.take!=null && p.take!==actor.take;
  actor.take=p.take;
  const seconds=motionTime/1000, age=Math.max(0,time-(p.started || 0));
  const elapsed=Math.max(0,age);
  const text=p.voiceText??String(p.spoken?.text || '');
  const performing=p.spoken && p.lineActive!==false;
  const talk=performing && (p.voiceEnds!=null?time<p.voiceEnds:elapsed<clamp(text.length*108,680,8500));
  const tempo=p.walk?10.6:1.75;
  const beat=(seconds*tempo+salt*.017),gait=reduced?0:Math.sin(beat);
  const breathe=reduced?0:Math.sin(seconds*2.1+salt*.11);
  const laugh=Boolean(talk&&p.react==='laugh');
  const face=performing && speechEyes[p.react];
  const wave=Boolean(performing && (p.react==='wave' || (!face && p.phase==='entering'&&age<1300)) && age<2400);
  const ask=Boolean(talk&&p.react==='ask'), show=Boolean(performing&&p.react==='show'&&age<3900);
  const emphasis=talk && !reduced ? Math.sin(age*.010+salt)*.055 : 0;
  const roleAction=p.walk?'walk':wave?'wave':laugh?'laugh':ask?'ask':show?'show':face?p.react:talk?'speak':'idle';
  const intent=samplePoke(p,time,impact);
  const poke=intent?.role==='target' && !intent.hit?null:intent;
  const activity=poke?'poke-'+poke.role:(!p.walk && !performing && p.activity)||'';
  // Keep the speaker's current line as the base pose while the touched joints recoil.
  const speakingTarget=performing && poke?.role==='target';
  const baseActivity=speakingTarget?'':activity;
  if(actor.activity!==baseActivity) {actor.activity=baseActivity;actor.changedAt=time;}
  const activitySec=Math.max(0,(time-(p.activityStarted??time))/1000);
  const blend=newTake || reduced || (!baseActivity && time-actor.changedAt>420)?1:1-Math.exp(-dt*14);
  let targetYaw=p.direction*(p.walk?1.06:(profileYaw[activity]??.37));
  if(poke && !speakingTarget)targetYaw=pokeYaw(p,poke);
  if(p.phase==='leaving')targetYaw=p.direction*1.69;
  actor.yaw=(newTake || reduced)?targetYaw:actor.yaw+(targetYaw-actor.yaw)*(1-Math.exp(-dt*10));
  actor.anchor.rotation.set(.10,actor.yaw,0,'YXZ');
  function turn(name,x=0,y=0,z=0) {
    const bind=base[name];
    if(bind)bind.target.set(bind.rotation.x+x,bind.rotation.y+y,bind.rotation.z+z,bind.rotation.order);
  }
  const leg=p.walk?gait*.61:0;
  const arm=p.walk&&!reduced ? Math.sin(beat)*.48 : 0;
  const waveShoulder=1.54, waveElbow=1.06;
  const lift=-.78;
  const breatheZ=breathe*.016;
  turn('hips',p.walk?.06:0,-leg*.11,leg*.052);
  turn('spine',laugh&&!reduced?-.06+Math.sin(age*.018)*.076:breathe*.018,-leg*.11,ask?.045:breatheZ);
  turn('neck',emphasis*.4,0,0);
  turn('head',laugh?-.085:ask?-.07:breathe*.018, (p.walk?-.065:.11)*p.direction+emphasis, ask?.17:wave?-.085:emphasis*.6);
  const handOsc=reduced?0:Math.sin(age*.018);
  // Use the near arm: a far-side wave can disappear behind a long-haired head.
  const waveL=wave && actor.yaw<=0,waveR=wave && !waveL;
  turn('upperArmL',waveL?-.46:-arm+(show?lift:0),0,waveL?waveShoulder+handOsc*.08:show?.29:talk?.19+emphasis:.075+breatheZ);
  turn('upperArmR',waveR?-.46:arm+(show?lift:0),0,waveR?-waveShoulder-handOsc*.08:laugh?-.28:show?-.29:talk?-.19+emphasis:-.075-breatheZ);
  turn('forearmL',waveL?-.50:show?-.65:talk?-.19:-.08,0,waveL?waveElbow+handOsc*.31:0);
  turn('forearmR',waveR?-.50:show?-.65:laugh?-.66:talk?-.26:-.08,0,waveR?-waveElbow-handOsc*.31:0);
  turn('legL',leg);turn('legR',-leg);
  turn('shinL',Math.max(0,-leg)*.75);turn('shinR',Math.max(0,leg)*.75);
  turn('hair',breathe*.026+(p.walk?gait*.061:0),0,-emphasis*.65);
  turn('tail',0,breathe*.09+(p.walk?gait*.12:0),breathe*.06);
  function addRotation(name,x=0,y=0,z=0) {
    const target=base[name]?.target;
    if(target)target.set(target.x+x,target.y+y,target.z+z,target.order);
  }
  let eyeScale=1,eyeTilt=0;
  if(face && (!poke || speakingTarget)){
    const duration=Math.max(1,(p.lineEnds??p.voiceEnds??(p.started+clamp(text.length*108,680,8500)))-p.started);
    const weight=clamp(age/140,0,1)*clamp((duration-age)/180,0,1);
    const phase=clamp(age/Math.min(1200,duration),0,1);
    const add=(name,x=0,y=0,z=0)=>addRotation(name,x*weight,y*weight,z*weight);
    speechGesture(p.react,add,p.direction,actor.yaw<=0,phase,reduced);
    eyeScale=1+(face[0]-1)*weight;eyeTilt=face[1]*weight;
  }
  const offset=poke?posePoke(p,poke,speakingTarget?addRotation:turn,reduced):activity?activityPose(activity,turn,p,activitySec,reduced):0;
  const tapped=poseTouch(p.touchReaction,p.direction,time,reduced,addRotation);
  if(tapped)eyeTilt+=(tapped.tilt-eyeTilt)*tapped.weight;
  turn('eyeL',0,0,eyeTilt);turn('eyeR',0,0,-eyeTilt);
  actor.offsetY+=(offset-actor.offsetY)*blend;
  for(const name in base) {
    const rotation=bones[name].rotation,t=base[name].target;
    rotation.set(rotation.x+(t.x-rotation.x)*blend,rotation.y+(t.y-rotation.y)*blend,
      rotation.z+(t.z-rotation.z)*blend,t.order);
  }
  updateHandheld(actor,activity==='game',activitySec,reduced);
  const blinkPeriod=2750+salt%700,blinkPhase=(motionTime+salt)%blinkPeriod;
  const blink=reduced?1:blinkPhase<135 ? 1-.89*Math.sin(Math.PI*blinkPhase/135) : 1;
  const eyeTarget=poke && poke.role!=='actor'?1-poke.react*.69:activity==='sleep'?.075:1;
  actor.eyeOpen+=(eyeTarget-actor.eyeOpen)*blend;
  const normalEye=eyeScale*Math.min(actor.eyeOpen,laugh?.46:1,blink);
  for(const key of ['eyeL','eyeR'])if(bones[key] && base[key]){
    const aperture=tapped?normalEye+((key==='eyeL'?tapped.left:tapped.right)*blink-normalEye)*tapped.weight:normalEye;
    bones[key].scale.y=base[key].scale.y*aperture;
  }
  if(bones.jaw && base.jaw) {
    const glyph=text[Math.min(text.length-1,Math.floor(age/106))]||'';
    const voice=talk && !/[\s，、。,.!！？?]/u.test(glyph) ? reduced?.23:Math.abs(Math.sin(age*.0185)) : 0;
    const mouth=performing?voice:tapped?tapped.jaw*tapped.weight:0;
    bones.jaw.scale.y=base.jaw.scale.y*(1+mouth*1.35);
    bones.jaw.position.y=base.jaw.position.y-actor.span*(.006*mouth);
  }
  const rise=reduced?0:p.walk ? Math.abs(gait)*.018 : laugh?Math.abs(Math.sin(age*.016))*.018:breathe*.002;
  actor.poke=intent;actor.person=p;
  return {rise:rise+actor.offsetY,action:activity||roleAction};
}
export function createPixelCast(canvas) {
  const actors=new Map();
  let lastW=0,lastH=0,lastT=0,disposed=false;
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:false,depth:true,stencil:false,
    powerPreference:'low-power',preserveDrawingBuffer:false});
  renderer.setClearColor(0x000000,0);
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.NoToneMapping;
  const scene=new THREE.Scene();
  let picker=null,contact=null,impact=null;
  const contactWorld=new THREE.Vector3();
  const camera=new THREE.OrthographicCamera(0,1,1,0,.1,50000);
  // A pitched orthographic camera projects a single world-space floor. The
  // painted backdrop uses the same foot points; neighbours can touch in depth.
  const pitch=13*Math.PI/180,depthSlope=Math.sin(pitch);
  camera.position.set(0,20000*depthSlope,20000*Math.cos(pitch));
  camera.lookAt(0,0,0);camera.updateMatrixWorld();
  scene.add(new THREE.HemisphereLight(0xfff7e9,0xb0a0b8,1.55));
  const keyLight=new THREE.DirectionalLight(0xffe5c6,1.65);keyLight.position.set(-3,6,7);scene.add(keyLight);
  const edgeLight=new THREE.DirectionalLight(0xc8dfff,.86);edgeLight.position.set(4,3,-5);scene.add(edgeLight);
  function draw(people,{width,height,time,reduced=false}) {
    if(disposed || width<=0 || height<=0 || renderer.getContext().isContextLost())return false;
    if(width!==lastW || height!==lastH) {
      lastW=width;lastH=height;
      camera.right=width;camera.top=height;camera.updateProjectionMatrix();
      // Render the whole room at a pixel-art resolution using one transparent surface.
      renderer.setPixelRatio(Math.min(1,960/width,670/height));
      renderer.setSize(width,height,false);
    }
    const dt=lastT?clamp((time-lastT)/1000,.001,.15):1/30;
    lastT=time;
    const included=new Set();
    for(const p of people) {
      const id=p.id;
      included.add(id);
      let actor=actors.get(id);
      if(!actor || actor.signature!==p.signature) {
        const next=createActor(scene,p);
        if(actor){next.yaw=actor.yaw;disposeActor(actor);}
        actors.set(id,next);actor=next;
      }
      if(p.node && p.node.dataset.geometry!==(actor.rig.source||'procedural'))
        p.node.dataset.geometry=actor.rig.source||'procedural';
      const {rise,action}=pose(actor,p,time,dt,reduced,impact);
      const s=p.height/actor.span;
      actor.anchor.scale.setScalar(s);
      actor.anchor.position.set(p.x,rise*p.height,(p.y-height)/depthSlope);
      if(p.node && p.node.dataset.action!==action)p.node.dataset.action=action;
    }
    for(const [id,actor] of actors)if(!included.has(id)){disposeActor(actor);actors.delete(id);}
    contact=null;
    // Position both bodies before solving the reaching arm against its partner.
    for(const actor of actors.values())if(actor.poke && actor.poke.role!=='target'){
      const peer=actors.get(actor.poke.data.partnerId);
      const reach=actor.poke,started=reach.data.started;
      if(peer?.poke && peer.poke.data.started===started){
        const gap=aimPoke(actor,actor.person,peer,peer.person,reach);
        const touching=gap<=Math.max(.25,peer.anchor.scale.x*.20);
        if(touching && reach.reach>=.99 && !reach.hit){
          const side=reach.side || (peer.person.direction<0?'right':'left');
          impact={started,at:time,from:actor.memberId,to:peer.memberId,side};
        }
        if(touching && impact?.started===started && time-impact.at<360){
          bodyPoint(peer,peer.person,reach,contactWorld);
          contactWorld.project(camera);
          contact={x:(contactWorld.x+1)*width*.5,y:(1-contactWorld.y)*height*.5};
        }
      }
    }
    renderer.render(scene,camera);
    if(canvas.dataset.actors!==String(actors.size))canvas.dataset.actors=String(actors.size);
    if(canvas.dataset.renderer!=='webgl2')canvas.dataset.renderer='webgl2';
    return true;
  }
  function dispose(){
    if(disposed)return;disposed=true;
    for(const actor of actors.values())disposeActor(actor);
    actors.clear();scene.clear();
    picker?.dispose();renderer.dispose();renderer.forceContextLoss();canvas.width=canvas.height=1;
  }
  function hitTest(x,y){
    if(disposed || lastW<=0 || lastH<=0 || renderer.getContext().isContextLost())return null;
    picker??=createBodyPicker(renderer,scene);
    return picker.hit(x,y,lastW,lastH,camera,actors);
  }
  return {draw,dispose,hitTest,contactPoint:()=>contact,
    contactTime:started=>impact?.started===started?impact.at:null};
}
