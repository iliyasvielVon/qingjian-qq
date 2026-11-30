import * as THREE from '../vendor/three-r180/three.module.min.js';

const clamp=(v,a,b)=>Math.min(Math.max(v,a),b);
const smooth=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
const parts=new Set(['hair','head','face','ear','nose','shoulder','arm','hand','chest','back','belly','waist','leg','foot']);
const partName=part=>parts.has(part)?part:(part==='torso' || part==='body'?'chest':'shoulder');
const lower=part=>part==='leg' || part==='foot';
const high=part=>['hair','head','face','nose','ear'].includes(part);
export function samplePoke(p,time,impact=null) {
  const data=p.pokePose;
  if(!data || !Number.isFinite(data.started) || !['actor','target','self'].includes(data.role))return null;
  const t=(time-data.started)/1000;
  const hit=impact?.started===data.started && (p.id===impact.from || p.id===impact.to);
  const after=hit?(time-impact.at)/1000:0;
  if(t<0 || after>=1.03)return null;
  // Hold the reach through delayed frames until the actual fingertip arrives.
  const reach=smooth(.08,.42,t)*(1-smooth(.20,.76,after));
  const react=smooth(0,.16,after)*(1-smooth(.27,.87,after));
  return {data,role:data.role,part:partName(data.part),side:data.side || (hit?impact.side:null),reach,react,hit,t};
}
function sideOf(p,pose){
  const side=pose.side || pose.data.side;
  return side==='left'?1:side==='right'?-1:p.direction<0?-1:1;
}
const suffix=dir=>dir>0?'L':'R';
function handTip(actor,dir,v){
  return v.set(dir*.29,-4.81,.84);
}
export function bodyPoint(actor,p,sample,out){
  const {bones}=actor.rig,{part}=sample,side=sideOf(p,sample),s=suffix(side);
  let bone=bones.head;
  switch(part){
    case 'head':out.set(side*2.9,5.4,3.75);break;
    case 'hair':out.set(side*3.5,7.1,1.75);break;
    case 'ear':out.set(side*5.5,4.4,.85);break;
    case 'nose':out.set(0,2.9,4.85);break;
    case 'face':out.set(side*2.9,2.7,4.6);break;
    case 'shoulder':bone=bones['upperArm'+s];out.set(side*.42,.14,.83);break;
    case 'arm':bone=bones['upperArm'+s];out.set(side*.73,-2.15,.81);break;
    case 'hand':bone=bones['forearm'+s];handTip(actor,side,out);break;
    case 'leg':bone=bones['leg'+s];out.set(side*.4,-2.55,.9);break;
    case 'foot':bone=bones['shin'+s];out.set(side*.35,-3.56,1.76);break;
    case 'waist':bone=bones.hips;out.set(side*2.7,1.35,1.0);break;
    case 'belly':bone=bones.spine;out.set(side*.7,-.35,2.7);break;
    case 'back':bone=bones.spine;out.set(side*1.5,1.6,-2.75);break;
    default:bone=bones.spine;out.set(side*.9,2.55,2.85);
  }
  return bone.localToWorld(out);
}
// A pointer on the skin is local contact. Its expression layers over dialogue and
// ordinary activities; it never changes the speaker clock, foot position or route.
const touchFaces={
  hair:[.56,.73,-.07,0], head:[.58,.58,-.06,.10], face:[.12,.98,-.05,.10],
  ear:[.80,1.16,-.04,0], nose:[.17,.25,.09,.32], shoulder:[1.16,1.08,.04,.17],
  arm:[.70,.96,.07,0], hand:[.64,.78,-.08,.14], chest:[1.20,1.21,.02,.32],
  back:[1.04,.80,.08,.12], waist:[.59,.88,.09,.08], belly:[.55,.70,.05,.12],
  leg:[.78,.91,.05,0], foot:[1.13,1.02,.05,.22]
};
export function poseTouch(touch,direction,time,reduced,add){
  if(!touch)return null;
  const age=(time-touch.started)/1000,part=touch.part,face=touchFaces[part];
  if(!face || age<0 || age>=1.12)return null;
  const weight=smooth(0,.11,age)*(1-smooth(.56,1.12,age));
  const side=touch.side==='left'?1:touch.side==='right'?-1:direction<0?-1:1;
  const near=suffix(side),far=suffix(-side);
  const amount=weight*(reduced?.62:1),beat=reduced?0:Math.sin(age*12)*Math.exp(-age*2);
  const joint=(name,x=0,y=0,z=0)=>add(name,x*amount,y*amount,z*amount);
  switch(part){
    case 'hair':
      joint('head',.10,side*.19,side*.14);joint('hair',-.08,0,-side*.12);
      joint('upperArm'+near,-.92,-side*.10,side*.64);joint('forearm'+near,-1.22,0,-side*.16);break;
    case 'head':
      joint('neck',.09);joint('head',.22+.13*beat,0,side*.05);joint('spine',.07);break;
    case 'face':
      joint('head',-.06,-side*.24,-side*.21);joint('neck',-.05);
      joint('upperArm'+near,-.62,0,side*.45);joint('forearm'+near,-1.12,0,-side*.20);break;
    case 'ear':
      joint('head',-.08,side*.45,side*.22);joint('upperArm'+near,-.67,0,side*.80);
      joint('forearm'+near,-1.28,0,-side*.23);break;
    case 'nose':
      joint('head',-.25+.08*beat,0,side*.07);joint('spine',-.12);
      joint('upperArm'+near,-.38,0,side*.20);joint('forearm'+near,-.88);break;
    case 'shoulder':
      joint('spine',-.07,side*.30,side*.08);joint('head',-.04,side*.48,-side*.05);
      joint('upperArm'+near,-.27,0,side*.40);break;
    case 'arm':
      joint('head',.13,side*.27);joint('upperArm'+near,-.52,-side*.21,-side*.20);
      joint('forearm'+near,-1.06,0,side*.11);break;
    case 'hand':
      joint('head',-.08,side*.16,side*.06);
      joint('upperArm'+near,-.53,0,side*1.08);joint('forearm'+near,-.61,0,side*(.57+.36*beat));break;
    case 'back':
      joint('spine',.11,side*.40);joint('neck',0,side*.16);
      joint('head',-.06,side*.59,side*.08);break;
    case 'chest':
      joint('spine',-.22);joint('head',-.12);
      joint('upperArmL',-.67,0,.34);joint('upperArmR',-.67,0,-.34);
      joint('forearmL',-.83);joint('forearmR',-.83);break;
    case 'belly': case 'waist':
      joint('hips',.10,-side*.16,-side*.13);joint('spine',part==='belly'?.32:.16,-side*.13,-side*.19);
      joint('head',.11,side*.20);joint('upperArm'+near,-.35,0,-side*.16);joint('forearm'+near,-.94);break;
    case 'leg': case 'foot':
      joint('hips',.07,0,-side*.12);joint('head',.24,side*.17);
      joint('leg'+near,part==='foot'?-.70:-.40,0,side*.10);
      joint('shin'+near,part==='foot'?1.12:.64);joint('upperArm'+far,-.19,0,-side*.46);break;
  }
  return {weight, left:side>0?face[0]:face[1],right:side<0?face[0]:face[1],tilt:face[2],jaw:face[3]};
}

export function pokeYaw(p,sample){
  if(sample.role==='target' && sample.part==='back')return -p.direction*1.92;
  return p.direction*(sample.role==='actor'?.77:sample.role==='self'?.24:.43);
}
// The different recoil joints make a tap on an elbow, cheek or foot readable
// even on the silhouettes with full sleeves. The contact clock is shared.
export function posePoke(p,sample,turn,reduced){
  const {role,part,reach,react}=sample,dir=p.direction<0?-1:1,side=sideOf(p,sample);
  const s=suffix(side),other=suffix(-side);
  const reaction=react*(reduced?.56:1);
  if(role==='actor' || role==='self'){
    const effort=reach;
    const crouch=part==='foot'?1.22:part==='leg'?.87:['belly','waist'].includes(part)?.38:.09;
    turn('hips',crouch*.22*effort,dir*.10*effort,-dir*.08*effort);
    turn('spine',(lower(part)?.70:.10)*effort,dir*.18*effort,-dir*.25*effort);
    turn('head',(lower(part)?.30:high(part)?-.17:.01)*effort,dir*.23*effort,dir*.06*effort);
    turn('legL',-crouch*effort);turn('shinL',crouch*1.40*effort);
    turn('legR',-(crouch+.06)*effort);turn('shinR',crouch*1.42*effort);
    if(role==='self'){
      // Bring the marked limb within reach of the other hand. A short arm
      // cannot touch its own shoe or crown using elbow rotation alone.
      if(lower(part)){
        turn('leg'+s,-2.03*effort,0,side*.10*effort);
        turn('shin'+s,1.62*effort);
        turn('spine',.91*effort,0,-side*.27*effort);
      }else if(high(part)){
        turn('neck',.21*effort,0,-side*.24*effort);
        turn('head',.31*effort,0,-side*.58*effort);
      }else if(part==='hand' || part==='arm'){
        turn('upperArm'+s,-.74*effort,0,-side*.91*effort);
        turn('forearm'+s,-.59*effort,0,-side*.65*effort);
      }
    }
    if(role==='actor' || !sample.hit)return (high(part)?.032:lower(part)?-crouch*.106:-.012)*effort;
  }
  const r=reaction;
  if(high(part)){
    turn('neck',-.16*r,side*.25*r);turn('head',-.23*r,-side*.38*r,side*.29*r);
    turn('spine',-.06*r,0,side*.11*r);
    turn('upperArm'+s,-.86*r,0,side*.81*r);turn('forearm'+s,-1.30*r,0,side*.43*r);
  }else if(part==='shoulder' || part==='arm' || part==='hand'){
    turn('spine',-.09*r,side*.23*r,side*.17*r);turn('head',.13*r,side*.36*r);
    const pull=part==='hand'?1:part==='arm'?.77:.53;
    turn('upperArm'+s,-pull*r,-side*.34*r,-side*.24*r);
    turn('forearm'+s,-(1.04+pull*.30)*r,0,-side*.48*r);
    turn('upperArm'+other,-.29*r,0,-side*.17*r);
  }else if(lower(part)){
    turn('hips',.08*r,side*.17*r,-side*.13*r);
    turn('leg'+s,-(part==='foot'?1.06:.70)*r,0,side*.23*r);turn('shin'+s,1.12*r);
    turn('head',.25*r,side*.21*r);turn('upperArm'+other,-.29*r,0,-side*.68*r);
  }else if(part==='back'){
    turn('spine',.31*r,-dir*.41*r);turn('head',-.06*r,-dir*.60*r);
    turn('upperArm'+s,-.68*r,0,side*.36*r);
  }else{
    const fold=part==='belly'?.45:part==='waist'?.29:-.19;
    turn('spine',fold*r,side*.20*r,side*(part==='waist'?.27:.10)*r);
    turn('head',.22*r,-side*.14*r);
    turn('upperArmL',-.62*r,0,-.28*r);turn('forearmL',-1.05*r,0,-.23*r);
    turn('upperArmR',-.55*r,0,.30*r);turn('forearmR',-.89*r,0,.22*r);
  }
  return role==='self' && lower(part)?-.085*reach:lower(part)?.015*r:0;
}

// A two-joint analytic reach keeps the actual sleeve/hand tip on the chosen
// body point in world space. Both people, the target and the reaching arm
// use the same floor and camera, including the depth of the cheek or sleeve.
const v=()=>new THREE.Vector3();
const mark=v(),shoulder=v(),aim=v(),unit=v(),pole=v(),bend=v(),tip=v(),localGoal=v(),from=v();
const quaternion=new THREE.Quaternion();
export function aimPoke(actor,p,peer,peerData,sample){
  if(!peer || !peerData || sample.role==='target' || sample.reach<=0)return Infinity;
  const touchingSelf=actor===peer,side=sideOf(peerData,sample);
  const dir=touchingSelf?(['hand','arm','shoulder'].includes(sample.part)?-side:side):(p.direction<0?-1:1);
  const s=suffix(dir),{bones}=actor.rig,upper=bones['upperArm'+s],elbow=bones['forearm'+s];
  bodyPoint(peer,peerData,sample,mark);
  upper.getWorldPosition(shoulder);
  const scale=actor.anchor.scale.x;
  const a=elbow.position.length(),b=handTip(actor,dir,tip).length(),reach=a+b-.03;
  if(!touchingSelf){
    const dx=mark.x-shoulder.x,dy=mark.y-shoulder.y,dz=mark.z-shoulder.z,span=Math.hypot(dx,dy,dz);
    const excess=Math.max(0,span-reach*scale*.94);
    if(span>1){
      // One short step and a small lift/crouch, timed with the reach.
      actor.anchor.position.x+=clamp(excess*dx/span,-actor.span*scale*.34,actor.span*scale*.34)*sample.reach;
      actor.anchor.position.z+=clamp(excess*dz/span,-actor.span*scale*.24,actor.span*scale*.24)*sample.reach;
      actor.anchor.position.y+=clamp(excess*dy/span,-actor.span*scale*.30,actor.span*scale*.22)*sample.reach;
    }
    upper.getWorldPosition(shoulder);
  }
  localGoal.copy(mark);upper.parent.worldToLocal(localGoal);
  aim.subVectors(localGoal,upper.position);
  // The clavicle advances with the shoulder, especially for the short,
  // already-curled arms of the authored volumes. Reset at the next pose.
  const distance=aim.length();
  if(distance>reach){
    upper.position.addScaledVector(aim,Math.min(distance-reach,2.4)*sample.reach/distance);
    aim.subVectors(localGoal,upper.position);
  }
  const length=clamp(aim.length(),Math.abs(a-b)+.001,reach);
  unit.copy(aim).normalize();
  const along=(a*a-b*b+length*length)/(2*length);
  pole.set(dir*.44,-1,-.24);
  pole.addScaledVector(unit,-pole.dot(unit)).normalize();
  bend.copy(unit).multiplyScalar(along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along))).normalize();
  quaternion.setFromUnitVectors(from.copy(elbow.position).normalize(),bend);
  upper.quaternion.slerp(quaternion,sample.reach);
  upper.worldToLocal(mark);
  const fore=aim.subVectors(mark,elbow.position).normalize();
  quaternion.setFromUnitVectors(handTip(actor,dir,tip).normalize(),fore);
  elbow.quaternion.slerp(quaternion,sample.reach);
  elbow.localToWorld(handTip(actor,dir,tip));
  return tip.distanceTo(bodyPoint(peer,peerData,sample,mark));
}
