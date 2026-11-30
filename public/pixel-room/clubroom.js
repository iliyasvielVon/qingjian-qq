/* Floor coordinates refer to the illustrated clubroom before its cover crop. */
(() => {
  'use strict';
  const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const landmarks=[['window',.55,.51,.46,.72],['door',.13,.69,.07,.21],['bench',.74,.62,.67,.83]];
  const social=new Set(['whisper','tease','roughhouse']);
  function backEdge(u) {
    if(u<.22)return .90-u*1.3;
    if(u<.47)return .59;
    if(u<.88)return .65;
    return u<.93?.68:.84;
  }
  function floorPlan(w,h,image,count) {
    const art=image||{x:0,y:0,w,h};
    const required=Math.max(5,count+2);
    let size=Math.min(237,h*.30,w*.33);
    for(;;size*=.91) {
      const seats=[], margin=size*.37+3;
      const bottom=h-Math.min(h*.23,Math.max(62,h*.13));
      const top=Math.min(bottom,Math.max(h*.45,size+16));
      function place(key,x,y) {
        if(key.startsWith('floor') && size>=18) {
          const u=(x-art.x)/art.w,v=(y-art.y)/art.h;
          // The tall bookcase, tea bench and the plant each hide part of the back floor.
          if(v<backEdge(u))return;
        }
        if(x<margin || x>w-margin || y<top-2 || y>bottom+2)return;
        if(seats.some(s=>Math.abs(s.x-x)<size*.72+3 && Math.abs(s.y-y)<size+8))return;
        seats.push({key,x,y});
      }
      for(const [key,u,v,left,right] of landmarks) {
        const lo=Math.max(margin,art.x+art.w*left),hi=Math.min(w-margin,art.x+art.w*right);
        if(lo<=hi)place(key,clamp(art.x+art.w*u,lo,hi),clamp(art.y+art.h*v,top,bottom));
      }
      // Keep a row of neighbouring marks for two-person gestures.
      const spacing=size*.78+5;
      const columns=Math.max(1,Math.floor((w-2*margin)/spacing)+1);
      for(let row=0;row<3;row++) {
        const y=bottom-row*(size+10);
        for(let col=0;col<columns;col++) {
          const x=w/2+(col-(columns-1)/2)*spacing;
          place('floor-'+row+'-'+col,x,y);
        }
      }
      if(seats.length>=required)return {size,seats,w,h};
      if(size<12) {
        // Long active histories can outgrow three perspective rows on a narrow screen.
        const depth=Math.max(1,bottom-top);
        const cols=Math.min(required,Math.max(1,Math.ceil(Math.sqrt(required*w/depth))));
        const rows=Math.ceil(required/cols), cellW=w/cols, cellH=depth/rows;
        const packed=Array.from({length:required},(_,i)=>({
          key:'crowd-'+i,x:(i%cols+.5)*cellW,y:top+(Math.floor(i/cols)+.5)*cellH
        }));
        return {size:Math.min(size,cellW*.86,cellH*.86),seats:packed,w,h};
      }
    }
  }
  function speaking(p){return Boolean(p.spoken && p.lineActive!==false);}
  function cancel(p) {
    const plan=p.plan;
    if(!plan)return;
    for(const member of plan.members)if(member.plan===plan){
      member.plan=null;member.activity='';member.partner=null;member.activityHolds=null;member.activityPause=null;member.activityDelay=0;
    }
  }
  function shuffled(values,random) {
    const a=[...values];
    for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
    return a;
  }
  // The same historic cast and time must give the same unobserved scene on every visit.
  function randomFor(seed) {
    let state=seed>>>0;
    return ()=>{
      state=(Math.imul(1664525,state)+1013904223)>>>0;
      return state/4294967296;
    };
  }
  function fillSeats(people,layout) {
    const used=new Set(people.map(p=>p.seat));
    for(const p of people)if(!p.seat) {
      const open=layout.seats.filter(s=>!used.has(s));
      p.seat=(p.x!=null?open.sort((a,b)=>distance(p,a)-distance(p,b))[0]:open[(p.salt>>>0)%open.length])
        || {key:'overflow',x:layout.w*.5,y:layout.h*.72};
      used.add(p.seat);
    }
  }
  function remainingPath(p,w,h) {
    const enRoute=p.seat && distance(p,p.seat)>1.4;
    if(!p.walk && !((p.resumeSeat || p.activityHolds?.has('return') || (p.plan && !p.plan.started)) && enRoute) &&
       !(p.speakInPlace && (p.route?.length || enRoute)))return null;
    const via=[...(p.route||[])];
    if(!via.length && Number.isFinite(p.goalX) && Number.isFinite(p.goalY))via.push({x:p.goalX,y:p.goalY});
    // An entrance can still be travelling to the threshold before heading to its seat.
    if(!p.encounter && p.phase!=='leaving' && p.seat)via.push(p.seat);
    const speed=Math.max(160,w*.40), points=[{x:p.x/w,y:p.y/h,at:0}];
    let at=0,prev=p,direction=p.direction;
    for(const next of via) {
      if(!Number.isFinite(next?.x) || !Number.isFinite(next.y))continue;
      const length=distance(prev,next);
      if(length<.01)continue;
      at+=length/speed*1000;
      if(Math.abs(next.x-prev.x)>2)direction=next.x>prev.x?1:-1;
      points.push({x:next.x/w,y:next.y/h,at,direction});prev=next;
    }
    return points.length>1?points:null;
  }
  function capture(people,w,h,frameTime) {
    if(w<=0 || h<=0)return null;
    return people.filter(p=>Number.isFinite(p.x) && Number.isFinite(p.y)).map(p=>{
      const plan=p.plan,path=remainingPath(p,w,h);
      const returning=plan?.started && path && !p.encounter;
      const partner=plan?plan.members.find(m=>m!==p)?.id:p.partner?.id;
      const initiator=plan?plan.members[0]===p:Boolean(p.initiator);
      const hold=p.speakInPlace && speaking(p)?Math.max(0,(p.lineEnds??frameTime)-frameTime):0;
      const age=plan?.started?(p.activityPause??frameTime)-plan.started-(p.activityDelay||0):
        frameTime-(p.activityStarted??frameTime);
      return {
        id:p.id,x:p.x/w,y:p.y/h,seat:p.seat?.key,direction:p.direction,walk:Boolean(p.walk),
        path,hold,
        arrival:plan && (!plan.started || returning)?{kind:plan.kind,partner,initiator,
          ...(returning?{age:Math.max(0,age)+(p.activityHolds?.has('return')?0:path.at(-1).at)}:{})}:null,
        activity:p.activity || '',age:Math.max(0,age),partner,initiator
      };
    });
  }
  function manager() {
    let layout=null,lastArt=null,lastW=0,lastH=0,lastCount=-1;
    const journeys=new WeakMap();
    function arrange(people,w,h,art) {
      // Visitors share the spare floor marks during a poke. Their arrival must
      // not resize everyone or invalidate a bystander's reserved destination.
      const residents=people.reduce((n,p)=>n+(p.visiting?0:1),0);
      if(!layout || lastArt!==art || lastCount!==residents || w!==lastW || h!==lastH) {
        layout=floorPlan(w,h,art,residents);lastArt=art;lastCount=residents;lastW=w;lastH=h;
        for(const p of people) {
          const prev=p.seat;
          p.seat=prev && layout.seats.find(s=>s.key===prev.key);
          if(prev && !p.seat)cancel(p);
          if(!p.seat || distance(p.seat,prev)>2)p.route=null;
        }
      }
      fillSeats(people,layout);
      return layout.size;
    }
    function available(p){return p.phase==='present' && !speaking(p) && !p.encounter && !p.resumeSeat && !p.activityHolds?.has('return');}
    function pauseActivity(p,now,reason='speech') {
      const plan=p.plan;
      if(!plan)return;
      const holds=p.activityHolds || (p.activityHolds=new Set());
      holds.add(reason);
      if(p.activityPause!=null)return;
      p.activityPause=now;p.lastHoldEnd=now;plan.interrupted=true;
      if(!plan.started && plan.waitSince==null){plan.waitSince=now;plan.lastHoldEnd=now;}
    }
    function resumeActivity(p,now,reason='speech') {
      const plan=p.plan,paused=p.activityPause,holds=p.activityHolds;
      if(!plan || paused==null || !holds?.delete(reason))return;
      p.lastHoldEnd=Math.max(p.lastHoldEnd??paused,now);
      if(!plan.started)plan.lastHoldEnd=Math.max(plan.lastHoldEnd??paused,p.lastHoldEnd);
      if(reason==='poke' && p.seat && p.x!=null && distance(p,p.seat)>=2)holds.add('return');
      // Speech may end halfway through a poke or a walk back to the window.
      // Count the union of those intervals exactly once for this member.
      if(holds.size)return;
      p.activityHolds=null;p.activityPause=null;
      if(plan.started)p.activityDelay=(p.activityDelay||0)+p.lastHoldEnd-paused;
      else if(plan.waitSince!=null && plan.members.every(m=>m.activityPause==null)){
        plan.booked+=plan.lastHoldEnd-plan.waitSince;plan.waitSince=null;
      }
      p.lastHoldEnd=null;
    }
    function appoint(kind,members,now,random) {
      const plan={kind,members,started:0,booked:now,duration:(social.has(kind)?6:11)*1000+random()*8500};
      for(const p of members){p.plan=plan;p.activityHolds=null;p.activityPause=null;p.activityDelay=0;}
    }
    function select(p,people,now,floor,random) {
      const free=floor.seats.filter(s=>s===p.seat || !people.some(q=>s===q.seat));
      if(!p.deck?.length)p.deck=shuffled(['sleep','game','window','door','whisper','tease','roughhouse'],random);
      const kind=p.deck.pop();
      if(social.has(kind)) {
        let best=null,cost=Infinity;
        for(const other of people) {
          if(other===p || !available(other) || (other.plan && (other.plan.members.length>1 || other.plan.interrupted || !other.plan.started || now-other.plan.started<4200)))continue;
          const places=[...free,other.seat];
          for(const a of places)for(const b of places) {
            const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
            if(a===b || dx<floor.size*.59 || dx>floor.size*.90+6 || dy>floor.size*.16)continue;
            const score=distance(p.seat,a)+distance(other.seat,b)+dy*2;
            if(score<cost){cost=score;best={a,b,other};}
          }
        }
        if(best){cancel(best.other);p.seat=best.a;best.other.seat=best.b;appoint(kind,[p,best.other],now,random);return;}
      } else {
        const mark=kind==='sleep'?'bench':kind;
        const preferred=free.find(s=>s.key===mark);
        if(preferred || kind==='sleep' || kind==='game') {
          if(preferred)p.seat=preferred;
          else if(!p.seat.key.startsWith('floor')) {
            const openFloor=free.filter(s=>s.key.startsWith('floor'));
            if(openFloor.length)p.seat=openFloor.sort((a,b)=>distance(p.seat,a)-distance(p.seat,b))[0];
          }
          appoint(kind,[p],now,random);return;
        }
      }
      // A missing partner or an occupied window leaves a useful solo activity.
      appoint(random()<.5?'sleep':'game',[p],now,random);
    }
    function startPlan(plan,now) {
      const ages=plan.resumeAges;
      plan.started=ages?Math.max(.001,now-Math.max(...ages)):now;
      if(ages){
        plan.members.forEach((p,i)=>{p.activityDelay=now-plan.started-ages[i];});
        delete plan.resumeAges;
      }
    }
    function saveTasks(people,w,h,now) {
      if(w<=0 || h<=0)return null;
      const states=capture(people,w,h,now),plans=[];
      for(const p of people){
        const plan=p.plan;
        if(!plan || plan.members[0]!==p)continue;
        plans.push({kind:plan.kind,duration:plan.duration,ids:plan.members.map(m=>m.id),
          bookedAge:Math.max(0,(plan.waitSince??now)-plan.booked),
          ages:plan.started?plan.members.map(m=>Math.max(0,(m.activityPause??now)-plan.started-(m.activityDelay||0))):
            plan.resumeAges?.slice()});
      }
      return {states,plans};
    }
    function restoreTasks(people,save,w,h,art,now,eligible=()=>true) {
      if(!save || w<=0 || h<=0)return;
      arrange(people,w,h,art);
      const roster=new Map(people.filter(p=>eligible(p.id) && !p.encounter && p.phase!=='leaving').map(p=>[p.id,p]));
      const states=new Map(save.states.map(v=>[v.id,v])), seats=new Map(layout.seats.map(v=>[v.key,v]));
      const assigned=new Map(), used=new Set(), planned=new Set(), displaced=new Set();
      function reserve(id) {
        const seat=seats.get(states.get(id)?.seat);
        assigned.set(roster.get(id),seat);used.add(seat);
      }
      const appointments=[];
      for(const saved of save.plans){
        for(const id of saved.ids)planned.add(id);
        if(!saved.ids.every(id=>roster.has(id) && seats.has(states.get(id)?.seat)))continue;
        for(const id of saved.ids)reserve(id);
        appointments.push(saved);
      }
      for(const id of roster.keys()){
        const before=states.get(id),seat=seats.get(before?.seat);
        if(!planned.has(id) && before?.path && seat && !used.has(seat))reserve(id);
      }
      // Previously scheduled members have first claim on the logical seats.
      // Everyone else still participates in the same floor layout and routing.
      for(const p of people) {
        if(assigned.has(p))p.seat=assigned.get(p);
        else if(used.has(p.seat))p.seat=null;
      }
      fillSeats(people,layout);
      for(const [p,seat] of assigned){
        const before=states.get(p.id),path=before.path,wasHere=Number.isFinite(p.x) &&
          Math.hypot(p.x-before.x*w,p.y-before.y*h)<2;
        if(!wasHere)displaced.add(p);
        p.route=null;
        if(wasHere && path?.length>1){
          const end=path[path.length-1];
          if(Math.hypot(end.x*w-seat.x,end.y*h-seat.y)<2){
            p.route=path.slice(1).map(q=>({x:q.x*w,y:q.y*h}));
            p.goalX=seat.x;p.goalY=seat.y;
          }
        }
        p.resumeSeat=!planned.has(p.id) && (p.x==null || distance(p,seat)>1.4);
      }
      for(const saved of appointments){
        const members=saved.ids.map(id=>roster.get(id));
        const atSeats=members.every(p=>p.x!=null && distance(p,p.seat)<2);
        const plan={kind:saved.kind,members,duration:saved.duration,interrupted:true,started:0,
          booked:now-(saved.ages || members.some(p=>displaced.has(p))?0:saved.bookedAge),resumeAges:saved.ages};
        for(const p of members){p.plan=plan;p.activityHolds=null;p.activityDelay=0;p.activityPause=null;}
        if(saved.ages && atSeats)startPlan(plan,now);
        for(const p of members)if(speaking(p))pauseActivity(p,now);
      }
    }
    function tick(people,now) {
      for(const p of people) {
        const plan=p.plan;
        if(!plan)continue;
        if(p.phase==='leaving' || (p.phase!=='present' && !p.encounter)){cancel(p);continue;}
        if(p.encounter)pauseActivity(p,now,p.encounter.actor===p?'poke':'reaction');
        if(speaking(p))pauseActivity(p,now);else resumeActivity(p,now);
        if(!p.encounter && p.activityHolds?.has('return') && p.seat && p.x!=null && distance(p,p.seat)<2)
          resumeActivity(p,now,'return');
      }
      for(const p of people){
        const plan=p.plan;
        if(!plan || plan.members[0]!==p || plan.members.some(m=>m.activityPause!=null))continue;
        const expired=plan.started
          ? plan.members.every(m=>now-plan.started-(m.activityDelay||0)>plan.duration)
          : now-plan.booked>10000;
        if(expired)cancel(p);
      }
      for(const p of people)if(available(p) && !p.plan)select(p,people,now,layout,Math.random);
      for(const p of people) {
        const plan=p.plan;
        if(plan && !plan.started && plan.members.every(m=>available(m) && m.x!=null && distance(m,m.seat)<2))startPlan(plan,now);
        const away=p.encounter || p.activityHolds?.has('poke') || p.activityHolds?.has('return');
        p.activity=plan?.started && !away?plan.kind:'';
        if(!plan?.started)continue;
        p.activityStarted=plan.started+(p.activityDelay||0)+(p.activityPause==null?0:Math.max(0,now-p.activityPause));
        p.partner=plan.members.length===2?plan.members.find(q=>q!==p):null;
        p.initiator=plan.members[0]===p;
      }
    }
    function sample(people,w,h,art,atMs,frameTime,captured) {
      const floor=floorPlan(w,h,art,people.length), byId=new Map(people.map(p=>[p.id,p]));
      const saved=new Map((captured||[]).map(state=>[state.id,state]));
      const interval=16_000, period=Math.floor(atMs/interval);
      // Plan on separate objects so a history seek never cancels a live appointment
      // or recruits someone whose actual live pose is already known.
      const actors=people.map(p=>{
        const state=saved.get(p.id);
        return {id:p.id,salt:p.salt,phase:state?'observed':'present',spoken:speaking(p),
          seat:state && floor.seats.find(s=>s.key===state.seat),
          x:state?state.x*w:null,y:state?state.y*h:null};
      }).sort((a,b)=>(a.salt>>>0)-(b.salt>>>0) || (a.id<b.id?-1:a.id>b.id?1:0));
      fillSeats(actors,floor);
      for(const actor of actors)if(available(actor) && !actor.plan) {
        const random=randomFor(Math.imul(period,2654435761)^(actor.salt>>>0));
        select(actor,actors,1,floor,random);
      }
      for(const actor of actors) {
        const p=byId.get(actor.id), state=saved.get(p.id), plan=actor.plan;
        const mate=state?byId.get(state.partner):byId.get(plan?.members.find(q=>q!==actor)?.id);
        const kind=state?state.activity:plan?.kind;
        journeys.delete(p);
        if(state?.path?.length || state?.arrival) {
          const path=state.path, arrival=state.arrival;
          const partner=byId.get(arrival?.partner), other=saved.get(arrival?.partner);
          const hold=state.hold||0, end=path?.at(-1)?.at||0;
          const ready=arrival?.age!=null?hold+end:Math.max(hold+end,(other?.hold||0)+(other?.path?.at(-1)?.at||0));
          journeys.set(p,{path,hold,end,arrival,partner,ready,direction:state.direction,
            movingActivity:state.walk?state.activity:''});
        }
        p.seat=actor.seat;p.x=actor.x??actor.seat.x;p.y=actor.y??actor.seat.y;
        p.walk=Boolean(state?.path?.length && !state.hold);
        p.activity=social.has(kind) && !mate?'':kind||'';
        p.partner=p.activity && mate || null;
        p.initiator=state?state.initiator:plan?.members[0]===actor;
        p.activityStarted=frameTime-(state?state.age-(state.hold||0):atMs-period*interval);
      }
      for(const p of people){
        const state=saved.get(p.id);
        p.direction=state?.direction || (p.partner?(p.partner.x>=p.x?1:-1):
          p.activity==='door'?-1:p.activity==='window'?1:p.x<w*.55?1:-1);
      }
      return floor.size;
    }
    function advanceSample(people,w,h,elapsedMs,frameTime) {
      const elapsed=Math.max(0,elapsedMs);
      const interacting=p=>p.encounter || (p.pokePose && frameTime-p.pokePose.started<1450);
      const occupied=p=>speaking(p) || interacting(p);
      for(const p of people) {
        const trip=journeys.get(p);
        if(!trip)continue;
        if(interacting(p)){p.walk=false;continue;}
        if(trip.path) {
          const path=trip.path, travel=elapsed-trip.hold;
          if(travel<0){
            p.x=path[0].x*w;p.y=path[0].y*h;p.direction=trip.direction;p.walk=false;continue;
          }
          p.walk=travel<trip.end;
          if(p.walk) {
            const i=path.findIndex(point=>point.at>travel);
            const from=path[i-1],to=path[i],f=(travel-from.at)/(to.at-from.at);
            p.x=(from.x+(to.x-from.x)*f)*w;p.y=(from.y+(to.y-from.y)*f)*h;
            p.direction=to.direction||p.direction;
            p.activity=trip.movingActivity||'';p.partner=null;continue;
          }
          const end=path[path.length-1];p.x=end.x*w;p.y=end.y*h;p.direction=end.direction||p.direction;
        }else p.walk=false;
        const {arrival,partner}=trip;
        if(speaking(p) || !arrival)continue;
        if(elapsed<trip.ready || (social.has(arrival.kind) && (!partner || (arrival.age==null && occupied(partner))))){
          p.activity='';p.partner=null;continue;
        }
        p.activity=arrival.kind;p.partner=partner||null;p.initiator=arrival.initiator;
        p.activityStarted=frameTime-(elapsed-trip.ready)-(arrival.age||0);
        if(p.partner){
          const end=journeys.get(p.partner)?.path?.at(-1);
          p.direction=(end?end.x*w:p.partner.x)>=p.x?1:-1;
        }
        else if(p.activity==='door')p.direction=-1;
        else if(p.activity==='window')p.direction=1;
      }
    }
    return {arrange,tick,capture,sample,advanceSample,pauseActivity,resumeActivity,saveTasks,restoreTasks};
  }
  // Pick a short path with the least time spent in another actor's silhouette.
  function route(p,goal,people,size,h,art) {
    if(p.x==null || distance(p,goal)<size*.48)return [goal];
    const occupied=people.filter(q=>q!==p && q.x!=null);
    if(!occupied.length && !art)return [goal];
    const offset=size*.76;
    const candidates=[[goal],[{x:goal.x,y:p.y},goal],[{x:p.x,y:goal.y},goal]];
    const bounds=(n,max)=>clamp(n,max*.055,max*.87);
    for(const sign of [-1,1]){
      const y=bounds((sign<0?Math.min(p.y,goal.y):Math.max(p.y,goal.y))+sign*offset,h);
      candidates.push([{x:p.x,y},{x:goal.x,y},goal]);
    }
    function score(path) {
      let cost=0,a=p;
      for(const b of path) {
        const len=distance(a,b);
        if(len<1)continue;
        cost+=len;
        const steps=Math.ceil(len/Math.max(10,size*.33));
        for(let j=1;j<=steps;j++) {
          const f=j/steps,x=a.x+(b.x-a.x)*f,y=a.y+(b.y-a.y)*f;
          if(art) {
            const depth=(y-art.y)/art.h,edge=backEdge((x-art.x)/art.w);
            if(depth+.04<edge && Math.hypot(x-p.x,y-p.y)>size*.35 && Math.hypot(x-goal.x,y-goal.y)>size*.35)
              cost+=len/steps*(2+8*(edge-depth));
          }
          for(const q of occupied) {
            const overlap=(1-Math.abs(q.x-x)/(size*.69))*(1-Math.abs(q.y-y)/size);
            if(Math.abs(q.x-x)<size*.69 && Math.abs(q.y-y)<size)cost+=4*overlap*len/steps;
          }
        }
        a=b;
      }
      return cost;
    }
    let best=candidates[0],low=score(best);
    for(const path of candidates.slice(1)){const n=score(path);if(n<low){best=path;low=n;}}
    return best.filter((v,i)=>distance(i?best[i-1]:p,v)>1.4 || v===goal);
  }
  window.QingjianClubroom={manager,cancel,route};
})();
