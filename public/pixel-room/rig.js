// Each figure is a single indexed, vertex-coloured skinned mesh. The geometry
// uses world-space rest coordinates; bone inverses bind it to a local pose.
export function buildPixelActor(THREE, profile = {}) {
  const kind = 'member';
  const avatar = profile.palette || {hair:'#533a44',coat:'#617d76',accent:'#efaf72'};
  let seed = Number(profile.seed) >>> 0;
  for (const ch of String(profile.signature || '')) seed = (Math.imul(seed,31) + ch.charCodeAt(0)) >>> 0;
  function tint(a,b,t) {
    const rgb=[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t));
    return '#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');
  }
  const root = new THREE.Group();
  root.name = 'PixelActor-' + kind;
  const bones = {}, skeletonBones = [], origins = {}, jointIds = {};
  function joint(name, parent, x, y, z) {
    const b = new THREE.Bone();
    const anchor = parent ? origins[parent] : [0, 0, 0];
    b.name = name;
    b.position.set(x-anchor[0], y-anchor[1], z-anchor[2]);
    if (parent) bones[parent].add(b);
    bones[name] = b; origins[name] = [x,y,z];
    jointIds[name] = skeletonBones.length; skeletonBones.push(b);
    return b;
  }
  joint('hips',null,0,9,0); joint('spine','hips',0,12,0);
  joint('neck','spine',0,17.2,0);
  joint('head','neck',0,18.3,0);
  joint('jaw','head',0,20.35,4.52);
  joint('hair','head',0,25.4,-3.2);
  joint('tail','hips',0,10,-3);
  for (const [side,k] of [['L',1],['R',-1]]) {
    joint('eye'+side,'head',k*(2.46),22.65,4.93);
    joint('upperArm'+side,'spine',k*4.05,15.9,0);
    joint('forearm'+side,'upperArm'+side,k*4.75,12.4,.4);
    joint('leg'+side,'hips',k*2.03,8.4,0);
    joint('shin'+side,'leg'+side,k*2.04,4.6,0);
  }

  function bind(geom,source) {
    geom.computeBoundingBox(); geom.computeBoundingSphere();
    const material=new THREE.MeshLambertMaterial({vertexColors:true,toneMapped:false});
    const mesh=new THREE.SkinnedMesh(geom,material);
    mesh.name=kind+'-skin';mesh.userData.source=source;mesh.add(bones.hips);root.add(mesh);
    root.updateMatrixWorld(true);
    const skeleton=new THREE.Skeleton(skeletonBones);
    mesh.bind(skeleton);
    mesh.frustumCulled=false;
    // SkinnedMesh.computeBoundingBox runs a skin transform on every vertex. The
    // rest bounds also describe the fixed footline and scale in a newly made rig.
    mesh.boundingBox=geom.boundingBox.clone();mesh.boundingSphere=geom.boundingSphere.clone();
    return {root,bones,source,dispose(){skeleton.dispose();geom.dispose();material.dispose();}};
  }
  const pos=[], colors=[], normals=[], indices=[], jointIndex=[], jointWeight=[];
  const normal = new THREE.Vector3(), edge = new THREE.Vector3();
  const cache = new Map();
  const colorOf = hex => {
    if(!cache.has(hex)) cache.set(hex,new THREE.Color(hex));
    return cache.get(hex);
  };
  function face(points, hex, weights, shade = true) {
    const [a,b,c]=points;
    normal.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    edge.set(c[0]-a[0],c[1]-a[1],c[2]-a[2]);
    normal.cross(edge);
    if(normal.lengthSq()<1e-8)return;
    normal.normalize();
    const light = shade ? .96 + Math.max(0,-normal.x*.25+normal.y*.72+normal.z*.65)*.04 : 1;
    const col=colorOf(hex), offset=pos.length/3;
    for(let i=0;i<points.length;i++) {
      const p=points[i], w=typeof weights==='function'?weights(p):weights;
      const blend=typeof w==='string' ? 0 : w[2];
      const first=typeof w==='string'?w:w[0], second=typeof w==='string'?w:w[1];
      pos.push(...p);colors.push(col.r*light,col.g*light,col.b*light);
      normals.push(normal.x,normal.y,normal.z);
      jointIndex.push(jointIds[first],jointIds[second],0,0);jointWeight.push(1-blend,blend,0,0);
    }
    for(let i=1;i<points.length-1;i++)indices.push(offset,offset+i,offset+i+1);
  }
  // Eight sides give hair, coats and shoes a continuous faceted silhouette.
  // Left/right and front/back stay distinct and readable when the person turns.
  const section=[[-.66,1],[.66,1],[1,.58],[1,-.57],[.65,-1],[-.65,-1],[-1,-.57],[-1,.58]];
  // Layer = [y, halfWidth, halfDepth, centerX, centerZ, optional side colour].
  function loft(w, layers, hex, top=hex, base=hex) {
    const rings=layers.map(([y,rx,rz,x=0,z=0])=>section.map(([u,v])=>[x+rx*u,y,z+rz*v]));
    face([...rings[0]].reverse(),base,w);
    for(let j=1;j<rings.length;j++){
      const lo=rings[j-1], hi=rings[j];
      for(let i=0;i<lo.length;i++) {
        const n=(i+1)%lo.length;
        face([lo[i],lo[n],hi[n],hi[i]],layers[j][5]||hex,w);
      }
    }
    face(rings.at(-1),top,w);
  }
  function box(w,x,y,z,dx,dy,dz,hex,shade=true) {
    const x0=x-dx/2,x1=x+dx/2,y0=y-dy/2,y1=y+dy/2,z0=z-dz/2,z1=z+dz/2;
    const front=[[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
    const back=[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0]];
    face(front,hex,w,shade);face([...back].reverse(),hex,w,shade);
    for(let i=0;i<4;i++){const n=(i+1)%4;face([front[n],front[i],back[i],back[n]],hex,w,shade);}
  }
  const hair = avatar.hair;
  const coat = avatar.coat;
  const accent = avatar.accent;
  const shadow = tint(coat, '#293845', .55);
  const shine = tint(hair, '#ffe7c9', .35);
  const skin = ['#edbd99','#f6d1ac','#d59c79','#bf896c'][(seed>>>8)%4];
  const ink = '#382e3c';
  // Local coordinates match the skeleton used by the gestures and body picker.
  for (const [side, sign] of [['L',1],['R',-1]]) {
    const leg='leg'+side, shin='shin'+side, knee=sign*2.04;
    loft(leg, [[4.3,1.25,1.23,knee],[8.7,1.57,1.55,knee]], shadow);
    loft(shin, [[1.6,1.05,1.13,knee],[4.7,1.20,1.22,knee]], shadow);
    loft(shin, [[0,1.46,1.85,knee,.4],[.55,1.60,1.97,knee,.47],[1.7,1.23,1.41,knee,.18]], ink);
    box(shin,knee,1.19,1.78,1.42,.34,.35,accent);
  }
  loft('hips',[[8.5,3.85,2.16],[9.1,4.02,2.4],[11.8,2.97,2.08]], coat);
  loft('spine',[[10.8,3.26,2.23],[14.5,3.75,2.52],[16.5,3.50,1.97],[17.0,2.31,1.56]],coat);
  loft('neck',[[16.4,1.4,1.28],[18.8,1.43,1.3]],skin);
  box('spine',0,13.2,2.36,.34,5.1,.42,accent);
  box('spine',-1.55,14.1,2.4,1.53,.53,.35,accent);
  for (const [side, sign] of [['L',1],['R',-1]]) {
    const arm='upperArm'+side, fore='forearm'+side;
    loft(arm,[[12,1.23,1.36,sign*4.68,.3],[14.1,1.39,1.56,sign*4.59,.13],[16.0,1.37,1.52,sign*3.96]],coat);
    loft(fore,[[9.28,1.14,1.25,sign*4.96,.63],[12.67,1.23,1.36,sign*4.70,.36]],coat);
    box(fore,sign*4.96,9.55,.68,2.21,.74,2.45,accent);
    loft(fore,[[7.65,.77,.95,sign*5.03,.94],[8.16,.99,1.17,sign*5.03,.9],[9.51,.91,1.08,sign*4.96,.70]],skin);
  }
  loft('head',[[18.25,2.48,2.68,0,.57],[19.0,4.35,3.56,0,.52],[21,5.4,4.48,0,.34],
    [25,5.72,4.51],[27.4,4.63,3.91],[28.5,2.6,2.54]], skin);
  loft('head',[[24.12,5.72,4.48,0,-.18],[26.45,5.95,4.76,0,-.14],[28.51,4.74,4.13],[29.23,2.65,2.6]],hair);
  loft('hair',[[19.05,4.03,2.11,0,-2.66],[21.1,5.25,2.82,0,-2.36],[25.4,5.64,3.04,0,-1.99]],hair);
  for (const [side,sign] of [['L',1],['R',-1]]) {
    box('head',sign*5.30,23.17,1.17,1.19,4.13,3.02,hair);
    box('head',sign*5.2,22.11,.55,1.22,1.98,1.90,skin);
    box('eye'+side,sign*2.27,22.49,4.78,1.46,1.68,.4,ink);
    box('eye'+side,sign*2.27-.2,22.87,5.02,.49,.48,.14,'#fff6db');
    box('head',sign*2.30,24.02,4.47,1.84,.35,.33,hair);
  }
  box('head',0,21.30,4.69,.65,.58,.45,tint(skin,'#bd7c74',.25));
  box('jaw',0,20.05,4.28,1.12,.37,.39,'#975f68');
  box('head',-2.7,25,4.61,2.7,1.3,.57,hair);
  box('head',-.48,25.4,4.7,2.38,1.92,.69,hair);
  box('head',1.8,25.62,4.51,2.50,1.11,.55,shine);
  if(seed%3===0)box('head',4.65,24.87,3.10,.75,.85,1.07,accent);
  if(seed%3===1)loft('hair',[[22.1,1.35,1.55,4.86,-3.18],[24.40,1.81,1.78,5.12,-3.46],[25.7,1.18,1.35,4.94,-3.39]],hair);
  if(seed%3===2)loft('head',[[28.91,.74,.72,0,-.40],[29.79,.85,.67,-.36,-.4],[30.31,.30,.34,-1.1,-.2]],shine);
  const geom=new THREE.BufferGeometry();
  geom.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geom.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geom.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geom.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(jointIndex,4));
  geom.setAttribute('skinWeight',new THREE.Float32BufferAttribute(jointWeight,4));
  geom.setIndex(indices);
  return bind(geom,'procedural');
}
