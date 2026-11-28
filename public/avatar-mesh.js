// Dimensions are in model units. The eyes define a common reference for projecting the
// original portrait onto the front of the head and for keeping the profile independent.
const TAU = 2*Math.PI;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const blend=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,x){const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);}
function newCanvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}

function readPortrait(image) {
  const width=image.naturalWidth || image.width, height=image.naturalHeight || image.height;
  if (!width || !height) throw Error('立绘尚未加载完成');
  const scale=Math.min(1,1000/Math.max(width,height));
  const canvas=newCanvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return ctx.getImageData(0,0,canvas.width,canvas.height);
}
function pixel(photo,u,v) {
  const i=4*(clamp(Math.floor(v*photo.height),0,photo.height-1)*photo.width+clamp(Math.floor(u*photo.width),0,photo.width-1));
  return [photo.data[i],photo.data[i+1],photo.data[i+2],photo.data[i+3]];
}
function colorHex(rgb){return '#'+rgb.slice(0,3).map(x=>Math.round(clamp(x,0,255)).toString(16).padStart(2,'0')).join('');}
function sampleZone(photo,box,criteria,fallback) {
  const channels=[[],[],[]];
  for(let y=box[1];y<=box[3];y+=.007) for(let x=box[0];x<=box[2];x+=.007){
    const p=pixel(photo,x,y);
    if(p[3]<190 || !criteria(p)) continue;
    p.slice(0,3).forEach((c,i)=>channels[i].push(c));
  }
  if(!channels[0].length) return fallback;
  return colorHex(channels.map(c=>c.sort((a,b)=>a-b)[Math.floor(c.length/2)]));
}
function inferDesign(photo) {
  // Locate the largest contiguous area of warm skin in the upper portrait. The
  // cheek bounds work for face-only avatars as well as transparent standing art.
  const side=64, rows=46, skinMask=new Uint8Array(side*rows);
  const skin=([r,g,b,a])=>a>180 && r>125 && r>g*1.045 && r>b*1.035 && g>b*.83 && r-g<90;
  for(let y=0;y<rows;y++)for(let x=5;x<side-5;x++) skinMask[y*side+x]=+skin(pixel(photo,x/side,y/side));
  let region=null, best=0;
  for(let i=0;i<skinMask.length;i++) {
    if (!skinMask[i]) continue;
    skinMask[i]=0;
    const queue=[i];let loX=64,hiX=0,loY=64,hiY=0;
    for(let h=0;h<queue.length;h++){
      const q=queue[h],x=q%side,y=Math.floor(q/side);
      loX=Math.min(loX,x);hiX=Math.max(hiX,x);loY=Math.min(loY,y);hiY=Math.max(hiY,y);
      for(const k of [q-1,q+1,q-side,q+side])if(k>=0&&k<skinMask.length&&skinMask[k]){skinMask[k]=0;queue.push(k);}
    }
    const w=hiX-loX+1,cx=(loX+hiX+1)/128,cy=(loY+hiY+1)/128;
    const score=queue.length*(1-Math.min(.85,Math.abs(cx-.5)*2))*(1-.8*cy);
    if(w>=6&&score>best){best=score;region={cx,cy,top:loY/64,w:w/64,h:(hiY-loY+1)/64};}
  }
  const head=region||{cx:.5,cy:.32,top:.19,w:.36,h:.27};
  const eyeY=head.top+.38*head.h, eyeGap=clamp(head.w*.45,.075,.32);
  const eyes=[head.cx-eyeGap/2,eyeY,head.cx+eyeGap/2,eyeY];
  const hair=sampleZone(photo,[head.cx-eyeGap,Math.max(0,eyeY-.95*head.h),head.cx+eyeGap,Math.max(.02,eyeY-.38*head.h)],p=>!skin(p),'#837085');
  const cloth=sampleZone(photo,[.33,.58,.67,.85],p=>!skin(p),'#736883');
  return {eyes,hair,sheen:hair,cloth,trim:'#dbc6a6',accent:sampleZone(photo,[.2,.48,.8,.77],p=>!skin(p)&&Math.max(...p.slice(0,3))-Math.min(...p.slice(0,3))>58,'#ac8597'),
    white:'#f1e9e2',skin:sampleZone(photo,[head.cx-.05,head.cy,head.cx+.05,head.cy+.04],skin,'#ffe3d7')};
}

// Closed horizontal rings; theta=0 is the front, +/-pi meet at the back.
function ringGeometry(T, profile, point, around=48){
  const pos=[],uv=[],indices=[];
  for(let j=0;j<profile.length;j++){
    const row=profile[j];
    for(let i=0;i<=around;i++){
      const angle=TAU*(i/around-.5), p=point(row,angle,j);
      pos.push(...p);uv.push(i/around,j/(profile.length-1));
      if(j<profile.length-1 && i<around){
        const a=j*(around+1)+i,b=a+around+1;
        indices.push(a,a+1,b,b,a+1,b+1);
      }
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(indices);geo.computeVertexNormals();
  const normals=geo.attributes.normal;
  for(let row=0;row<profile.length;row++){
    const a=row*(around+1),b=a+around;
    const x=(normals.getX(a)+normals.getX(b))/2,y=(normals.getY(a)+normals.getY(b))/2,z=(normals.getZ(a)+normals.getZ(b))/2;
    normals.setXYZ(a,x,y,z);normals.setXYZ(b,x,y,z);
  }
  return geo;
}
const faceProfile=[[-.307,.009,.014,.058],[-.281,.095,.105,.048],[-.236,.17,.16,.039],[-.184,.231,.205,.030],[-.11,.28,.236,.017],[-.025,.303,.265,.001],[.06,.309,.276,-.013],[.15,.314,.282,-.023],[.24,.303,.275,-.032],[.33,.259,.24,-.04],[.403,.173,.184,-.045],[.443,.012,.015,-.05]];
function facePoint([y,rx,rz,zc],a){
  const x=rx*Math.sin(a), c=Math.cos(a);
  const nose=.068*Math.exp(-((x/.046)**2)-((y+.085)/.045)**2)+.028*Math.exp(-((x/.041)**2)-((y+.025)/.10)**2);
  const lips=.016*Math.exp(-((x/.074)**2)-((y+.163)/.045)**2);
  return [x,y,zc+rz*c+(nose+lips)*Math.max(0,c)**4];
}
function faceMap(T,photo,design){
  const c=newCanvas(512,384),ctx=c.getContext('2d'),dest=ctx.createImageData(c.width,c.height);
  const [u1,v1,u2,v2]=design.eyes, dx=(u2-u1)*photo.width,dy=(v2-v1)*photo.height;
  const span=Math.hypot(dx,dy),cx=(u1+u2)*photo.width/2,cy=(v1+v2)*photo.height/2;
  const scale=span/.268, co=dx/span, si=dy/span, base=design.skin.match(/[a-f\d]{2}/gi).map(n=>parseInt(n,16));
  for(let yy=0;yy<c.height;yy++){
    const f=(1-(yy+.5)/c.height)*(faceProfile.length-1),j=Math.min(faceProfile.length-2,Math.floor(f));
    const y=blend(faceProfile[j][0],faceProfile[j+1][0],f-j),rx=blend(faceProfile[j][1],faceProfile[j+1][1],f-j);
    for(let xx=0;xx<c.width;xx++){
      const a=((xx+.5)/c.width-.5)*TAU,x=rx*Math.sin(a);
      const p=pixel(photo,(cx+scale*(co*x+si*y))/photo.width,(cy+scale*(si*x-co*y))/photo.height);
      const weight=(1-smooth(.97,1.46,Math.abs(a)))*p[3]/255;
      const k=(yy*c.width+xx)*4;
      for(let n=0;n<3;n++) dest.data[k+n]=blend(base[n],p[n],weight);
      dest.data[k+3]=255;
    }
  }
  ctx.putImageData(dest,0,0);
  const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;tex.name='Portrait · frontal face';return tex;
}

// Satin locks and folded ribbons use elliptical cross sections, including the
// underside. Radius may taper to a point without requiring transparent textures.
function strandGeometry(T,points,widths,depths,color,reference=[1,0,0]){
  const path=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));
  const edges=10,steps=Math.max(12,(points.length-1)*8),pos=[],colors=[],idx=[],uv=[];
  const base=new T.Color(color), axis=new T.Vector3(...reference);
  for(let j=0;j<=steps;j++){
    const t=j/steps, center=path.getPoint(t), tangent=path.getTangent(t);
    const across=axis.clone().addScaledVector(tangent,-axis.dot(tangent));
    if(across.lengthSq()<.015)across.set(0,0,1).addScaledVector(tangent,-tangent.z);
    across.normalize();const normal=new T.Vector3().crossVectors(tangent,across).normalize();
    const f=t*(points.length-1),k=Math.min(points.length-2,Math.floor(f));
    const w=blend(widths[k],widths[k+1],f-k),d=blend(depths[k],depths[k+1],f-k);
    for(let i=0;i<=edges;i++){
      const a=TAU*i/edges, cs=Math.cos(a),sn=Math.sin(a);
      const p=center.clone().addScaledVector(across,w*cs).addScaledVector(normal,d*sn);
      pos.push(p.x,p.y,p.z);
      const light=.80+.20*Math.abs(sn)+.055*(1-t)+.08*Math.exp(-(((cs+.38)/.18)**2));
      colors.push(base.r*light,base.g*light,base.b*light);uv.push(i/edges,t);
      if(j<steps&&i<edges){const a=j*(edges+1)+i,b=a+edges+1;idx.push(a,a+1,b,b,a+1,b+1);}
    }
  }
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();return geo;
}
function fabricTexture(T,type,colors){
  const c=newCanvas(512,256),ctx=c.getContext('2d');ctx.fillStyle=colors.cloth;ctx.fillRect(0,0,512,256);
  if(type==='winter'){
    ctx.fillStyle=colors.accent;ctx.fillRect(0,0,512,256);
    for(let i=-4;i<512;i+=32){ctx.fillStyle='rgba(102,65,113,.16)';ctx.fillRect(i,0,8,256);ctx.fillRect(0,i,512,8);ctx.fillStyle='rgba(255,242,240,.63)';ctx.fillRect(i+16,0,2,256);ctx.fillRect(0,i+16,512,2);}
  } else {
    const flower=(x,y,r)=>{
      for(let k=0;k<5;k++){
        const a=k*TAU/5;ctx.save();ctx.translate(x,y);ctx.rotate(a);
        ctx.beginPath();ctx.moveTo(0,0);ctx.bezierCurveTo(-r*.80,-r*.57,-r*.42,-r*1.25,0,-r);ctx.bezierCurveTo(r*.56,-r*1.20,r*.74,-r*.48,0,0);ctx.stroke();ctx.restore();
      }
      ctx.beginPath();ctx.arc(x,y,r*.17,0,TAU);ctx.fill();
    };
    ctx.strokeStyle='rgba(251,218,160,.64)';ctx.fillStyle='rgba(255,228,168,.76)';ctx.lineWidth=1.7;
    for(let i=0;i<11;i++){const x=i*51-6;flower(x,189+Math.sin(i*1.7)*18,12+i%3*5);flower(x+22,202+Math.cos(i)*13,6);}
    ctx.fillStyle=colors.trim;ctx.fillRect(0,232,512,3);ctx.fillRect(0,241,512,1);
  }
  const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;tex.wrapS=T.RepeatWrapping;tex.name='Woven textile pattern';return tex;
}

export async function buildAvatarMesh(T, image, preset='custom') {
  if(!image)throw Error('请先选择一张立绘');
  if(image.decode && !image.complete)await image.decode();
  const source=readPortrait(image), d=inferDesign(source);
  const winter=preset==='winter', shrine=preset==='shrine', short=preset==='short';
  const root=new T.Group();root.name='Qingjian · '+(preset||'custom');
  const torso=new T.Group(),head=new T.Group(),headY=1.88;root.add(torso,head);head.position.y=headY;
  const materials=new Map(),textures=new Set();
  function mat(color,rough=.83){
    const key=color+'/'+rough;
    if(!materials.has(key))materials.set(key,new T.MeshStandardMaterial({name:color,color,roughness:rough,metalness:0}));
    return materials.get(key);
  }
  function mixed(a,b,f){return '#'+new T.Color(a).lerp(new T.Color(b),f).getHexString();}
  function mesh(parent,name,geo,m){
    const obj=new T.Mesh(geo,m);obj.name=name;parent.add(obj);return obj;
  }
  function egg(parent,name,xyz,sz,color){
    const o=mesh(parent,name,new T.SphereGeometry(1,24,16),mat(color));
    o.position.set(...xyz);o.scale.set(...sz);return o;
  }
  function pipe(parent,name,points,r,color){
    const curve=new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));
    return mesh(parent,name,new T.TubeGeometry(curve,Math.max(8,(points.length-1)*7),r,7,false),mat(color,.61));
  }
  const vertexM=new T.MeshStandardMaterial({name:'Silk and hair · strand tint',vertexColors:true,roughness:.64});
  function strand(parent,name,pts,widths,depths,color,axis){
    return mesh(parent,name,strandGeometry(T,pts,widths,depths,color,axis),vertexM);
  }
  function ring(parent,name,rows,m,pleats=0){
    return mesh(parent,name,ringGeometry(T,rows,([y,rx,rz,cz=0],a)=>{
      const fold=pleats ? 1+.027*Math.cos(pleats*a):1;
      return [rx*Math.sin(a)*fold,y,cz+rz*Math.cos(a)*fold];
    },pleats?80:48),m);
  }
  function circ(parent,name,y,rx,rz,cz,r,color){
    const path=[];
    for(let i=0;i<=32;i++){const a=i*TAU/32;path.push([rx*Math.sin(a),y,cz+rz*Math.cos(a)]);}
    return pipe(parent,name,path,r,color);
  }
  function flower(parent,name,x,y,z,r){
    const g=new T.Group();g.name=name;parent.add(g);g.position.set(x,y,z);
    for(let k=0;k<5;k++){
      const a=k*TAU/5;
      const edge=egg(g,'Gold petal',[Math.sin(a)*r*.50,Math.cos(a)*r*.50,0],[r*.39,r*.57,r*.22],d.trim);edge.rotation.z=-a;
      const fill=egg(g,'Enamel',[Math.sin(a)*r*.53,Math.cos(a)*r*.53,r*.12],[r*.29,r*.43,r*.16],d.accent);fill.rotation.z=-a;
    }
    egg(g,'Centre',[0,0,r*.21],[r*.21,r*.21,r*.18],d.trim);return g;
  }
  function bow(parent,name,x,y,z,sz,color) {
    const node=new T.Group();node.name=name;node.position.set(x,y,z);node.scale.setScalar(sz);parent.add(node);
    for(const s of [-1,1]){
      strand(node,'Folded bow',[[s*.012,0,0],[s*.077,.025,-.014],[s*.139,.042,-.029],[s*.157,.045,-.035]],[.020,.049,.066,.006],[.013,.024,.030,.008],color,[0,1,0]);
      strand(node,'Ribbon tail',[[s*.020,-.010,0],[s*.077,-.107,-.009],[s*.109,-.205,-.014]],[.020,.043,.035],[.012,.012,.008],color);
    }
    egg(node,'Ribbon knot',[0,0,.011],[.030,.034,.026],mixed(color,'#ffffff',.07));return node;
  }
  const faceTex=faceMap(T,source,d);textures.add(faceTex);
  const faceM=new T.MeshStandardMaterial({name:'AI portrait face',map:faceTex,roughness:1,emissive:0xffffff,emissiveMap:faceTex,emissiveIntensity:.18});
  const neckRows=[[1.29,.108,.098,-.012],[1.54,.104,.09,.003],[1.65,.104,.090,0]];
  ring(torso,'Neck',neckRows,mat(d.skin));
  mesh(head,'Sculpted face',ringGeometry(T,faceProfile,facePoint,72),faceM);
  for(const s of [-1,1]) {
    const o=egg(head,'Ear',[s*.293,-.033,-.008],[.067,.105,.044],d.skin);o.rotation.z=-s*.19;
    egg(head,'Inner ear',[s*.325,-.025,.024],[.028,.057,.010],mixed(d.skin,'#d58b85',.38));
  }

  const hair=d.hair,hairDark=mixed(hair,'#392438',winter?.23:.19),highlight=mixed(hair,d.sheen,winter?.32:.36);
  function capPoint(theta,f) {
    const front=Math.max(0,Math.cos(theta));
    const end=2.46-.99*Math.pow(front,1.0), ang=.014+(end-.014)*f;
    return [.355*Math.sin(ang)*Math.sin(theta),.078+.390*Math.cos(ang),-.040+.320*Math.sin(ang)*Math.cos(theta)];
  }
  const capRows=Array.from({length:27},(_,j)=>j/26);
  mesh(head,'Hair crown',ringGeometry(T,capRows,(f,a)=>capPoint(a,1-f),72),mat(hair,.64));
  // Combed channels follow the skull all the way around, with sparser highlights.
  for(let k=0;k<28;k++){
    const theta=(k/28-.5)*TAU;
    const path=Array.from({length:8},(_,j)=>{
      const f=.06+j*.126,p=capPoint(theta+.22*(1-f),f);
      return [p[0]*1.006,p[1]+.001,p[2]*1.012];
    });
    pipe(head,'Crown strand',path,k%3===0?.0025:.0013,k%3===0?highlight:hairDark);
  }
  // Overlapping tapered bangs frame the original, textured eyes. The sides curl
  // around the temples, well outside the eye silhouettes.
  const fringe=winter?[-.29,-.223,-.150,-.078,.0,.078,.15,.225,.286]:[-.286,-.214,-.139,-.072,0,.073,.141,.22,.286];
  fringe.forEach((x,i)=>{
    const t=Math.abs(x)/.31,endY=winter?(.062+.055*t+.012*Math.sin(i*2)):(.044+.062*t-.049*Math.cos(i*.91));
    const tipX=x+(winter?.008*Math.sin(i):-.034+.012*Math.sin(i*2)), tipZ=.273-.115*t*t;
    const points=[[x*.22,.448,.030],[x*.58,.374,.158-.05*t],[x*.89,.229,.258-.087*t*t],[x,.133,tipZ+.014],[tipX,endY,tipZ]];
    strand(head,'Fringe lock '+i,points,[.014,.047,.060,.048,.001],[.009,.021,.023,.016,.001],i%3===0?highlight:hair);
  });
  for(const s of [-1,1]) {
    const pts=[[s*.156,.401,.061],[s*.269,.250,.133],[s*.301,.023,.153],[s*.282,-.160,.194],[s*.217,-.220,.216]];
    strand(head,'Cheek framing lock',pts,[.032,.055,.052,.043,.002],[.016,.028,.027,.021,.002],highlight);
  }
  // A sealed rear hair mass anchors the independent locks in silhouette.
  const back=egg(head,'Back hair volume',[0,-.16,-.195],[.328,.421,.161],hairDark);
  if(short)back.scale.y=.276;
  const longLength=winter?1.06:(short?.27:1.43);
  for(let i=0;i<11;i++){
    const s=(i-5)/5,rad=Math.sqrt(Math.max(0,1-s*s)),w=.100-.026*Math.abs(s),z=-.120-.165*rad;
    const tipY=-longLength+.090*Math.cos(i*1.27)+.09*Math.abs(s);
    const pts=[[s*.272,.255,z+.03],[s*.309,-.080,z-.045],[s*.341,-.36,z-.055],[s*(.319+(short?0:.15)),tipY*.72,z+.024],[s*.368+.034*Math.sin(i*2),tipY,z+.057]];
    if(short) {pts[2][1]=-.157;pts[3][1]=-.24;pts[4][1]=-.335+.028*Math.sin(i);}
    strand(head,'Rear hair lock '+i,pts,[.048,w,w*.94,w*.70,.002],[.034,.060,.061,.045,.002],i%3===1?hairDark:hair);
  }
  if(winter){
    for(const s of [-1,1]){
      const ear=earGeo(T,s);
      mesh(head,'Outer cat ear',ear,mat(hair));
      mesh(head,'Inner cat ear',earGeo(T,s,true),mat('#e9b7c5'));
      const bowNode=bow(head,'Cat ribbon',s*.311,.226,.083,.78,d.accent);
      egg(bowNode,'Cat badge',[0,.004,.042],[.050,.045,.026],d.white);
      for(const side of [-1,1]){egg(bowNode,'Cat badge eye',[side*.019,.010,.065],[.004,.005,.003],'#775365');egg(bowNode,'Badge ear',[side*.035,.039,.043],[.011,.016,.009],d.white);}
      for(let j=0;j<4;j++){
        const x=s*(.278+j*.034),z=.018-j*.048;
        const pts=[[x,.210,z],[x+s*.043,-.055,z-.026],[x+s*.078,-.38,z+.012],[x+s*(.144+.020*Math.sin(j)),-.65,z+.044],[x+s*.156,-.91,z+.066],[x+s*.080,-1.065+j*.029,z+.059],[x+s*.121,-1.115+j*.031,z+.053]];
        strand(head,'Wavy twin tail',pts,[.039,.061,.059,.053,.037,.020,.002],[.027,.040,.044,.037,.026,.014,.001],j%2?hair:highlight);
      }
    }
    for(let j=0;j<3;j++){const clip=bow(head,'Fringe bow clip',.207+.008*j,.15+.048*j,.195,.205,d.accent);clip.rotation.z=-.14;}
  } else if(shrine){
    const crown=bow(head,'Crown ribbon',.030,.413,-.159,1.62,d.accent);crown.rotation.z=-.07;
    for(const s of [-1,1]){
      const node=bow(head,'Temple ribbon',s*.315,-.030,.023,.96,d.cloth);
      flower(node,'Gold plum blossom',0,0,.040,.052);
      pipe(node,'Gold tassel string',[[s*.023,-.020,.042],[s*.044,-.110,.044],[s*.048,-.150,.041]],.006,d.trim);
      strand(node,'Tassel',[[s*.048,-.146,.043],[s*.048,-.19,.045],[s*.052,-.25,.047]],[.009,.019,.027],[.006,.012,.012],d.cloth);
    }
    const long=[[-.245,.046,.136],[-.310,-.20,.169],[-.337,-.60,.216],[-.383,-1.04,.246],[-.42,-1.37,.217],[-.361,-1.54,.222]];
    strand(head,'Long front fall',long,[.050,.070,.076,.061,.040,.002],[.030,.040,.043,.029,.020,.002],hair);
  } else {
    const at=preset==='floral'?.31:.280;
    bow(head,'Hair ribbon',at,.055,.118,.72,d.accent);
    if(preset==='floral')flower(head,'Plum hairpin',.294,.103,.155,.067);
  }
  const trim=d.trim, cream=d.white;
  const fitted=[[.012,.344,.205,0],[.13,.352,.211,0],[.38,.289,.173,.002],[.64,.254,.157,.006],[.85,.276,.170,.009],[1.03,.332,.21,.007],[1.17,.350,.194,0],[1.29,.321,.139,-.008],[1.386,.13,.109,-.009]];
  ring(torso,'Bodice',fitted,mat(winter?cream:d.cloth));
  if(shrine){
    const shoulders=[[1.13,.347,.191,.002],[1.22,.375,.162,-.002],[1.286,.345,.139,-.007],[1.332,.276,.125,-.009],[1.389,.120,.106,-.010]];
    ring(torso,'Shoulders',shoulders,mat(d.skin));
    ring(torso,'High collar',[[1.321,.164,.130,.001],[1.39,.124,.115,.002],[1.495,.113,.106,.002]],mat(cream));
    circ(torso,'Gold collar piping',1.493,.114,.107,.002,.007,trim);
    for(const s of [-1,1]){
      strand(torso,'Crossed ivory silk',[[s*.095,1.358,.098],[s*.037,1.306,.140],[-s*.095,1.211,.169],[-s*.219,1.113,.155]],[.032,.032,.038,.033],[.010,.010,.009,.009],cream,[1,1,0]);
      pipe(torso,'Carmine strap',[[s*.136,1.362,.027],[s*.208,1.287,.109],[s*.265,1.148,.129]],.011,d.cloth);
      flower(torso,'Strap brooch',s*.259,1.145,.133,.040);
      pipe(torso,'Bodice edging',[[s*.27,1.137,.126],[s*.224,1.082,.170],[s*.145,1.008,.205],[0,.956,.205]],.008,trim);
    }
    flower(torso,'Collar brooch',0,1.349,.136,.041);
    ring(torso,'Embroidered obi',[[.53,.272,.175,.006],[.55,.273,.174,.007],[.68,.265,.169,.007],[.81,.276,.177,.007],[.837,.279,.179,.007]],mat('#463348'));
    for(const y of [.548,.818])circ(torso,'Obi piping',y,.275,.177,.007,.009,'#684052');
    circ(torso,'Braided scarlet cord',.677,.274,.178,.009,.015,d.cloth);
    const kx=.144,ky=.674,kz=.176;
    for(let i=0;i<4;i++){
      const theta=.16+i*Math.PI/2, ux=Math.cos(theta),uy=Math.sin(theta);
      const knots=[];
      for(let j=0;j<=20;j++){
        const a=TAU*j/20,along=(1-Math.cos(a))*.047,side=Math.sin(a)*.032;
        knots.push([kx+along*ux-side*uy,ky+along*uy+side*ux,kz+.007*Math.sin(a)]);
      }
      pipe(torso,'Gold mizuhiki loop',knots,.012,trim);
    }
    egg(torso,'Turquoise bead',[kx,ky-.132,kz+.015],[.023,.030,.022],'#66c7be');
    pipe(torso,'Tassel cord',[[kx,ky-.079,kz],[kx,ky-.119,kz],[kx,ky-.165,kz]],.006,trim);
    strand(torso,'Obi tassel',[[kx,ky-.157,kz],[kx,ky-.202,kz+.009],[kx+.006,ky-.268,kz+.012]],[.009,.018,.024],[.006,.012,.014],trim);
    for(const s of [-1,1]){
      const pts=[[s*.155,.538,.148],[s*.188,.430,.153],[s*.255,.257,.143],[s*.324,.030,.110]];
      strand(torso,'Ivory underskirt panel',pts,[.026,.040,.052,.058],[.012,.010,.009,.008],cream);
      pipe(torso,'Gold skirt edging',pts.map(([x,y,z])=>[x-s*.032,y,z+.006]),.006,trim);
    }
  } else if(winter){
    const coat=[[.11,.407,.231,-.005],[.15,.412,.237,-.005],[.42,.346,.207,-.003],[.75,.294,.184,.008],[.98,.34,.21,.005],[1.17,.362,.210,0],[1.29,.321,.145,0],[1.365,.176,.108,-.006]];
    ring(torso,'Lavender duffle coat',coat,mat(d.cloth));
    const front=[[0,.12,.235],[0,.44,.210],[0,.78,.198],[0,1.04,.218],[0,1.25,.166]];
    strand(torso,'Cable-knit sweater',front,[.127,.096,.087,.092,.075],[.010,.008,.008,.008,.008],cream);
    for(let i=0;i<3;i++){
      const pts=Array.from({length:14},(_,j)=>[.036*(i-1)+.013*Math.sin(j*1.3),.22+j*.055,.235-.028*Math.sin(j/14*Math.PI)]);
      pipe(torso,'Cable stitch',pts,.003,'#ddcfc6');
    }
    for(let i=0;i<3;i++){
      const y=.39+i*.228,z=i===0?.213:.207;
      pipe(torso,'Duffle closure',[[-.114,y,z-.006],[0,y+.009,z+.011],[.102,y,z-.003]],.012,cream);
      const toggle=egg(torso,'Horn toggle',[.023,y,z+.027],[.046,.014,.012],'#a37b62');toggle.rotation.z=.77;
    }
    for(const s of [-1,1]){
      const pocket=egg(torso,'Rounded coat pocket',[s*.264,.319,.144],[.079,.096,.014],mixed(d.cloth,'#756982',.15));pocket.rotation.z=s*.12;
      egg(torso,'Pocket stitch',[s*.266,.357,.158],[.075,.013,.006],'#e2d5e9');
    }
    circ(torso,'Shearling hem',.137,.40,.230,-.005,.028,cream);
    const plaid=fabricTexture(T,'winter',d);textures.add(plaid);
    const skirtM=new T.MeshStandardMaterial({map:plaid,roughness:1});
    ring(torso,'Pleated tartan hem',[[-.012,.376,.217,-.01],[.015,.389,.224,-.008],[.112,.352,.209,-.007],[.16,.334,.203,-.008]],skirtM,24);
    const scarf=[[1.232,.342,.18,-.006],[1.254,.358,.193,-.006],[1.31,.343,.197,-.006],[1.37,.29,.181,-.008],[1.443,.207,.15,-.007],[1.464,.18,.127,-.008]];
    ring(torso,'Wrapped pink scarf',scarf,mat(d.accent));
    pipe(torso,'Scarf fold',[[-.304,1.314,.078],[-.14,1.300,.177],[.020,1.281,.194],[.18,1.313,.164],[.315,1.365,.056]],.011,mixed(d.accent,'#ffffff',.24));
    egg(torso,'White scarf brooch',[0,1.308,.204],[.057,.044,.018],cream);
    for(const s of [-1,1]){
      egg(torso,'Brooch ear',[s*.041,1.342,.206],[.013,.020,.011],cream);
      egg(torso,'Brooch eye',[s*.021,1.312,.221],[.004,.006,.004],'#655665');
      const x=s*.183;
      strand(torso,'Scarf fringe panel',[[x*.8,1.315,.174],[x,1.088,.216],[x*1.07,.826,.222],[x*1.16,.530,.211],[x*1.29,.307,.196]],[.079,.073,.071,.065,.072],[.022,.023,.020,.020,.020],d.accent);
      for(let k=-3;k<=3;k++){
        const a=x*1.29+k*.018;
        pipe(torso,'Scarf fringe',[[a,.312,.197],[a+s*.004,.271,.198],[a+s*.01,.226,.197]],.006,d.accent);
      }
      egg(torso,'Scarf pompom',[x*1.19,.426,.227],[.049,.049,.040],cream);
    }
  } else {
    ring(torso,'Collar',[[1.283,.199,.142,0],[1.352,.144,.116,0],[1.407,.119,.107,0]],mat(cream));
    for(const s of [-1,1]){
      const front=[[s*.102,1.352,.086],[s*.170,1.204,.155],[s*.105,1.06,.203],[s*.039,.951,.207]];
      strand(torso,'Lapel',front,[.027,.053,.039,.008],[.009,.013,.009,.004],cream);
      pipe(torso,'Lapel trim',front.map(([x,y,z])=>[x+s*.023,y,z+.007]),.006,trim);
    }
    if(preset==='short'){
      strand(torso,'Orange necktie',[[0,1.292,.137],[.011,1.15,.199],[.020,.89,.194],[.018,.696,.177]],[.034,.026,.043,.005],[.013,.010,.008,.005],d.accent);
    } else {
      bow(torso,'Chest bow',0,1.242,.172,.66,d.accent);
      for(let j=0;j<3;j++)egg(torso,'Brass button',[.026,1.05-.147*j,.208-.013*j],[.014,.014,.008],trim);
    }
  }
  // Clothed upper arms and articulated hand silhouettes. Both left and right
  // have an elbow, a cuff opening and separate fingers, also visible from behind.
  const sleeveTex=shrine?fabricTexture(T,'brocade',d):null;
  if(sleeveTex)textures.add(sleeveTex);
  const sleeveM=sleeveTex?new T.MeshStandardMaterial({name:'Floral brocade',map:sleeveTex,roughness:.88}):mat(d.cloth);
  for(const s of [-1,1]){
    const shoulder=[s*.309,1.21,-.012],elbow=[s*.455,.83,.011],wrist=winter?[s*.239,.937,.257]:[s*.411,.587,.229];
    if(shrine && s<0){elbow[0]=-.484;elbow[1]=.927;wrist[0]=-.576;wrist[1]=1.175;wrist[2]=.174;}
    const pts=[shoulder,[s*.382,1.07,-.005],elbow,wrist];
    if(shrine){
      strand(torso,'Upper arm',pts.slice(0,3),[.068,.075,.061],[.063,.068,.055],d.skin);
      const center=[s*.43,.89,.004],length=s<0?.51:.44;
      const g=new T.Group();g.name='Detached embroidered bell sleeve';g.position.set(...center);torso.add(g);g.rotation.z=s*.165;
      const r=[[ -length,.072,.071,.014],[-length+.055,.144,.127,.010],[-length+.15,.161,.126,.006],[-.19,.136,.105,.005],[.05,.105,.091,.003],[.16,.086,.071,.0],[.184,.073,.065,.0]];
      ring(g,'Brocade sleeve',r,sleeveM,8);
      circ(g,'Cuff gold edge',-length+.044,.134,.120,.011,.010,trim);
      ring(g,'Ivory gathered band',[[.115,.085,.075,.001],[.143,.099,.087,.001],[.170,.091,.080,.001],[.208,.100,.083,.0]],mat(cream),12);
      bow(g,'Sleeve tied bow',0,.117,.083,.39,d.accent);
      pipe(g,'Tassel cord',[[0,-length+.001,.025],[0,-length-.065,.021]],.005,trim);
      strand(g,'Gold sleeve tassel',[[0,-length-.047,.021],[0,-length-.085,.021],[0,-length-.131,.026]],[.007,.015,.022],[.006,.009,.013],trim);
      strand(torso,'Forearm',[[...elbow],[blend(elbow[0],wrist[0],.5),blend(elbow[1],wrist[1],.5),blend(elbow[2],wrist[2],.5)],wrist],[.066,.061,.041],[.057,.047,.036],d.skin);
    }else{
      strand(torso,'Coat sleeve',pts,[.077,.117,.113,.072],[.073,.109,.105,.071],d.cloth);
      const cuff=egg(torso,'Cuff',wrist,[.078,.069,.074],cream);cuff.rotation.z=s*.18;
    }
    const hand=new T.Group();torso.add(hand);hand.name='Hand';hand.position.set(...wrist);
    if(winter){hand.rotation.z=-s*.14;hand.rotation.x=.57;}
    else if(shrine&&s<0){hand.rotation.z=.94;hand.rotation.x=.50;}
    else{hand.rotation.z=s*.47;hand.rotation.x=2.07;}
    egg(hand,'Palm',[0,.054,.004],[.051,.071,.028],d.skin);
    for(let k=0;k<4;k++){
      const x=(k-1.5)*.0235,len=[.062,.083,.087,.072][k];
      const finger=[[x,.084,.010],[x*1.06,.114+len*.18,.016],[x*1.14,.104+len,.032]];
      strand(hand,'Finger',finger,[.014,.013,.005],[.012,.011,.005],d.skin);
    }
    strand(hand,'Thumb',[[s*.032,.042,.012],[s*.058,.058,.023],[s*.071,.093,.038]],[.018,.015,.006],[.015,.012,.005],d.skin);
  }
  // Give the bust a real, finished base for orbiting beneath the garment.
  const baseR=winter?.376:.344,baseD=winter?.217:.205,baseY=winter?-.013:.012;
  const bottom=egg(torso,'Garment underside',[0,baseY,0],[baseR,.012,baseD],mixed(d.cloth,'#302637',.30));
  bottom.name='Garment underside';
  const subs=new Set();
  root.traverse(o=>{if(o.isMesh){subs.add(o.material);o.castShadow=true;o.receiveShadow=true;}});
  const baseTilt=shrine?-.027:0;
  head.rotation.z=baseTilt;
  let released=false;
  return {root,update(time=0){
    if(!Number.isFinite(time)) return;
    head.rotation.z=baseTilt+.008*Math.sin(time*.66);
    torso.scale.y=1+.0025*Math.sin(time*1.42);
  },dispose(){
    if(released)return;released=true;
    const geos=new Set();
    root.traverse(o=>{if(o.geometry)geos.add(o.geometry);});
    geos.forEach(g=>g.dispose());subs.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());
  }};
}

function earGeo(T,side,inner=false){
  const x=side, p=inner?[
    [x*.194,.294,.021],[x*.312,.273,.035],[x*.368,.473,-.031],[x*.287,.327,.050]
  ]:[
    [x*.132,.289,-.009],[x*.346,.237,-.023],[x*.387,.525,-.055],[x*.289,.324,.082],
    [x*.282,.315,-.11]
  ];
  const geo=new T.BufferGeometry();
  const faces=inner?[[0,1,3],[1,2,3],[2,0,3]]:[[0,1,3],[1,2,3],[2,0,3],[1,0,4],[2,1,4],[0,2,4]];
  geo.setAttribute('position',new T.Float32BufferAttribute(p.flat(),3));geo.setIndex(faces.flatMap(f=>side<0?f.slice().reverse():f));
  geo.computeVertexNormals();return geo;
}
