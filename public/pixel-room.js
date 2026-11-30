(() => {
  'use strict';
  const base = new URL('./pixel-room/', document.currentScript.src);
  const scenes = Object.freeze([
    {id:'clubroom',name:'放学后的活动室'},
    {id:'clubroom-rain',name:'雨夜的活动室'}
  ]);
  const presenceMs = 5 * 60_000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const cap = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const hash = text => Array.from(text).reduce((n,ch)=>(Math.imul(n,31)+ch.codePointAt(0))>>>0,0);
  const byTime = (a,b) => a.time-b.time || ((a.sequence||0)-(b.sequence||0));
  const lifetime = msg => cap(5600 + Array.from(msg.text || '').length * 65, 6400, 14500);
  // Ordered speech acts for one clause. Short acknowledgements must stand on their own.
  const reactionCues=[
    ['sorry',/对不起|不好意思|抱歉|我(?:的错|错了)|是我(?:错了|不好)|\bsorry\b/iu],
    ['thanks',/谢谢|多谢|谢啦|感谢|感激不尽|辛苦你了|🙏|\bthanks?\b/iu],
    ['disagree',/不(?:太)?(?:同意|赞成|赞同|认同)|我反对|^(?:不行|不可以|不对|不同意|拒绝|不太行|摇头)[啦了啊呀哦吧~!.\s]*$|🙅/u],
    ['angry',/气死(?:我|人)了|气坏我了|气炸了|火大|(?:^|我)(?:真的?|有点|很|好|太|特别|非常)?生气|[😠😡🤬]/u],
    ['sad',/难过|伤心|好委屈|好难受|不开心|不高兴|好失落|想哭|哭死|呜{2,}|\[大哭\]|[😢😭😞😔💔]/u],
    ['surprise',/没想到|好意外|很惊讶|好惊讶|吓(?:我一跳|死我了)|居然|竟然|震惊|惊呆|不会吧|天[哪呐]|[😮😲😱🤯]/u],
    ['laugh',/哈{2,}|笑死|笑喷|笑出声|\[呲牙\]|[😂🤣😆😁😄]/u],
    ['cheer',/太(?:好|棒|赞|厉害)了|好耶|芜湖|(?:太|好|真|很|特别|非常)(?:开心|高兴)|真棒|好棒|万岁|耶[!～~]|[🥳🎉🙌]/u],
    ['agree',/说得对|有道理|(?:^|我)(?:也|完全|非常)?(?:同意|赞成|赞同|认同)|^(?:好[的呀哇嘞啊]|好|行|行啊|可以|(?:当然)?没(?:有)?问题|收到了?|明白了|嗯+|对[的呀]|没错|确实|ok(?:ay)?)[啦呀啊哦呢~!.\s]*$|\[赞\]|👍/iu],
    ['wave',/早上好|上午好|晚上好|大家好|早安|晚安|再见|拜拜|^(?:你好|你们好|嗨)(?=$|[\s!~啊呀哦哇])|👋|\b(?:hi|hello|bye)\b/iu]
  ];
  // Quoted or negated words are not affirmative cues for the speaker.
  const negatedCue=/(?:不是|并非|没有|并不|从没|没|不再|不要|不用|不必|不太|别|不)(?:觉得|感到|真的?|很|那么|这么|特别|再|太|怎么|会)*(?:不(?:太)?(?:同意|赞成|赞同|认同)|不开心|不高兴|生气|伤心|难过|委屈|难受|开心|高兴|好笑|想哭|惊讶|震惊|感谢|谢谢|道歉|反对|好意思说|笑死|笑了)|不用谢|不客气|别客气|谈不上(?:开心|难过|生气)/gu;
  const aboutSomeoneElse=/^(?:他|她|你|对方|群友)(?:们)?(?:看起来|好像|今天|现在|有点|真的?|很|也|非常|特别|太)*(?:生气|难过|伤心|委屈|开心|高兴|惊讶)/u;
  const awayLabel=/^(?:\[引用\]\s*)?【托管回复】\s*/u;
  function messageReaction(msg){
    if(msg.pokeLine)return 'speak';
    const parts=Array.isArray(msg.parts)?msg.parts:null;
    const media=parts?.some(p=>['image','mface','video','forward'].includes(p.type));
    const ownText=parts?parts.filter(p=>!p.mentionId && (p.type==='text' || p.type==='markdown')).map(p=>p.text||'').join(' '):String(msg.text||'');
    const text=ownText.normalize('NFKC').replace(awayLabel,'')
      .replace(/“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|"[^"\n]*"|`[^`\n]*`/gu,' ')
      .replace(/https?:\/\/[^\s,，。！？、]+|@[0-9]+|@[^\s,，。！？、:：@]+/giu,' ');
    // Prefer the final stance in “本来…但是…”. Within it, a neutral trailing clause
    // leaves the last clear cue intact, e.g. “谢谢，你帮了我大忙”.
    const stance=text.split(/但是|不过|可是|然而/u).at(-1);
    const clauses=stance.match(/[^,，。.!?！？;；、\n]+[?？!！]*|[?？]+/gu)||[];
    for(let i=clauses.length-1;i>=0;i--){
      const clause=clauses[i].trim();
      if(!clause)continue;
      if(/[?？]|吗[啊呀呢]?[!~\s]*$|^(?:请问|为什么|什么时候|几点|能不能|可不可以|是不是)|^(?:你们?)?怎么(?:了|回事|办|样)/u.test(clause))return 'ask';
      if(aboutSomeoneElse.test(clause))continue;
      const cue=clause.replace(negatedCue,words=>words==='不开心' || words==='不高兴'?words:' ');
      for(const [kind,pattern] of reactionCues)if(pattern.test(cue.trim()))return kind;
      if(cue!==clause)return 'speak';
    }
    return media?'show':'speak';
  }
  function node(tag, name, parent) {
    const el = document.createElement(tag);
    el.className = name;
    parent?.append(el);
    return el;
  }
  function attach(surface) {
    const canvas = node('canvas','qpr-canvas',surface);
    canvas.setAttribute('aria-hidden','true');
    const labels = node('div','qpr-labels',surface);
    const notice = node('div','qpr-notice',surface);
    notice.setAttribute('role','status');
    const pokeStatus=node('div','qpr-poke-status',surface);
    pokeStatus.setAttribute('role','status');pokeStatus.hidden=true;
    const touch=node('span','qpr-contact',surface);touch.setAttribute('aria-hidden','true');touch.hidden=true;
    const retry3D=node('button','qpr-retry-3d',surface);
    retry3D.type='button';retry3D.textContent='重新加载 3D 角色';retry3D.hidden=true;
    retry3D.addEventListener('click',()=>{if(isAwake()){failed3D=false;retryCount=0;retry3D.hidden=true;schedule();}});
    let retryTimer=0,retryCount=0;
    const pokeQueue=[];
    let encounter=null,feedbackUntil=0,pressed=null,sending=null,roomRevision=0;
    const backToLive=node('button','qpr-back-live',surface);
    backToLive.type='button';backToLive.textContent='回到实时';backToLive.hidden=true;
    backToLive.addEventListener('click',()=>returnToLive());
    const ctx2 = canvas.getContext('2d', {alpha:false});
    const cast = new Map();
    let volumetric=null, actorCanvas=null, preparing3D=null, castLibrary=null, castGeneration=0, failed3D=false;
    const clubroom=window.QingjianClubroom.manager();
    let floorSize=0;
    const frames = new ResizeObserver(entries=>{
      for(const {target,contentRect} of entries) {
        const person = target.ownerPerson;
        if(!person)continue;
        person.bw = target.offsetWidth || contentRect.width;
        person.bh = target.offsetHeight || contentRect.height;
      }
    });
    let scope = null, scene = 'clubroom', active = false, gone = false;
    let rows = [], previousRows = null, options = {}, seen = new Set(), lastLive = null;
    let needSnapshot = true, focus = null, lastReadable = null;
    let animation = 0, timer = 0, lastFrame = 0, stops = 0, hiddenAt = 0;
    let width = 0, height = 0, background = null, sceneImage = null;
    let history=null, pendingCapture=null;
    const captures=new Map(), observedPokes=[];
    const isAwake = () => active && scope && !document.hidden && !gone;

    const palettes = [
      ['#52384b','#547c83','#efa368'], ['#85634d','#644e72','#f0bc73'],
      ['#554d6b','#60816d','#edab91'], ['#62413d','#6d83a4','#dfad61'],
      ['#4f4547','#a25f61','#c3d69b'], ['#8a655b','#75809a','#efc68a']
    ];
    function updateIdentity(p,msg) {
      const label = window.qingjianPortraits?.memberName?.(p.id,msg.senderName) || msg.senderName || '群成员';
      p.nickname.textContent = label;p.name.setAttribute('aria-label','戳一戳 '+label);
      const [hair, coat, accent] = palettes[p.salt % palettes.length];
      p.key = 'member';
      p.palette = {hair, coat, accent};
      p.signature = [hair, coat, accent].join('/');
      p.node.dataset.sprite = p.key;
      p.node.dataset.sender = p.id;
      if(!p.avatar && /^[1-9]\d{0,15}$/.test(p.id)) {
        p.avatar = node('img','qpr-avatar');
        p.avatar.alt = '';p.avatar.referrerPolicy='no-referrer';p.avatar.decoding='async';
        p.avatar.addEventListener('error',()=>p.avatar.hidden=true,{once:true});
        p.avatar.src = 'https://q1.qlogo.cn/g?b=qq&nk='+p.id+'&s=100';
        p.name.prepend(p.avatar);
      }
    }
    function refreshLooks() {
      if(!isAwake())return;
      for(const p of cast.values())updateIdentity(p,p.last);
      schedule();
    }
    function createPerson(id,msg,slot,enter) {
      const holder = node('div','qpr-person',labels), name = node('button','qpr-name',holder);
      name.type='button';
      const nickname = node('span','qpr-nickname',name), bubble = node('div','qpr-bubble',holder);
      const prop=node('span','qpr-activity-mark',holder);
      prop.hidden=true;prop.setAttribute('aria-hidden','true');
      holder.dataset.presence = enter ? 'entering' : 'present';
      bubble.hidden = true;
      const p = {id,last:msg,slot,node:holder,name,nickname,bubble,prop,avatar:null,key:'guest',
        x:null,y:null,phase:enter?'entering':'present',doorstep:false,
        direction:1,spoken:null,speakInPlace:false,until:0,react:'idle',salt:hash(id),bw:0,bh:0,bubbleShift:0};
      name.addEventListener('click',e=>{if(e.isTrusted)sendPoke({id:p.id,part:'shoulder',side:''});});
      bubble.ownerPerson=p;
      frames.observe(bubble);
      bubble.addEventListener('contextmenu',event=>{
        if(p.spoken && typeof options.onMessageMenu==='function') {
          event.preventDefault();options.onMessageMenu(p.spoken,event);
        }
      });
      updateIdentity(p,msg);
      return p;
    }
    function remove(p){
      window.QingjianClubroom.cancel(p);
      frames.unobserve(p.bubble);
      p.bubble.ownerPerson=null;
      p.node.remove();
    }
    function clearActors() {
      resetPokes();
      for(const p of cast.values())remove(p);
      cast.clear();
      closeHistory();pendingCapture=null;
      focus=null;lastReadable=null;
    }
    function readable() {
      if(!isAwake() || history)return null;
      return focus?.spoken && !focus.bubble.hidden ? String(focus.spoken.id) : null;
    }
    function reportReadable() {
      const id = readable();
      if(id!==lastReadable) {
        lastReadable=id;
        window.dispatchEvent(new Event('qingjian-read-view'));
      }
    }
    function resumeEntranceWhenReady(p){
      if(!p.resumeEntrance || p.lineActive || p.encounter)return;
      if(p.phase==='present'){
        p.phase='entering';p.node.dataset.presence='entering';
      }
      p.resumeEntrance=false;
    }
    function finishPerformance(p,t){
      if(!p.lineActive)return;
      p.lineActive=false;p.speakInPlace=false;
      if(!history){
        const ended=Math.min(t,p.lineEnds);
        const job=p.encounter;
        if(job?.actor===p)job.waitingForSpeech=false;
        clubroom.resumeActivity(p,ended);
        resumeEntranceWhenReady(p);
      }
    }
    function say(p,msg,until,isReplay=false,started=performance.now()) {
      const t=performance.now();
      if(p.lineActive && t>=p.lineEnds)finishPerformance(p,t);
      if(history)window.QingjianClubroom.cancel(p);
      const text=String(msg.text||'').replace(awayLabel,'');
      p.voiceText=text;
      p.react=messageReaction(msg);
      const voiceEnds=started+cap(text.length*108,680,8500);
      const gesture=p.react==='wave'?2400:p.react==='show'?3900:0;
      const lineEnds=Math.max(voiceEnds,started+gesture);
      const performing=t<lineEnds;
      if(!performing)finishPerformance(p,t);
      const job=p.encounter;
      if(job?.actor===p && String(job.event.messageId??'')!==String(msg.id)){
        if(job.contacted==null && performing){
          job.waitingForSpeech=true;
          if(job.started){
            for(const member of job.members)clearPokePose(member);
            job.started=0;
          }
        }else if(job.contacted!=null && job.actor===job.target)endEncounter(t);
      }
      p.voiceEnds=voiceEnds;p.lineEnds=lineEnds;p.lineActive=performing;
      p.speakInPlace=performing && !history && Number.isFinite(p.x) && Number.isFinite(p.y);
      if(p.speakInPlace){
        if(p.phase==='entering')p.resumeEntrance=true;
        else if(p.walk && !p.plan && !p.encounter && p.route?.length)p.resumeSeat=true;
        p.phase='present';p.node.dataset.presence='present';p.walk=false;
        // Leave the destination, unvisited waypoints and partner reservations intact.
        clubroom.pauseActivity(p,t);
      }
      p.spoken=msg;p.until=until;p.started=started;focus=p;
      p.bubble.dataset.messageId=String(msg.id);
      p.bubble.dataset.context=isReplay?'replay':p.react;
      p.bubble.setAttribute('aria-label',(isReplay?'回看 ':'')+p.nickname.textContent+'的消息');
      p.bubble.replaceChildren(typeof options.messageBubble==='function' ? options.messageBubble(msg) : document.createTextNode(text));
      p.bubble.hidden=false;
      p.bw=p.bh=0;
      reportReadable();
    }
    function clearSpeech(p) {
      finishPerformance(p,performance.now());
      p.spoken=null;p.until=0;p.react='idle';
      p.bubble.hidden=true;p.bubble.replaceChildren();delete p.bubble.dataset.messageId;
      if(focus===p)focus=null;
      reportReadable();
    }
    function closeHistory(){
      if(!history)return;
      history=null;backToLive.hidden=true;delete surface.dataset.replayId;
      options.onReplayWindow?.(null);
    }
    function returnToLive(){
      if(!history)return;
      sync(true,true);
    }
    function owner(msg) {return String(msg?.senderId || (msg?.own && scope?.selfId) || '');}
    function nextSlot() {
      const used=new Set([...cast.values()].map(p=>p.slot));
      let slot=0;while(used.has(slot))slot++;
      return slot;
    }
    function sync(restore=false,returning=false) {
      if(!isAwake())return;
      const livePositions=history?.livePositions, liveTasks=history?.liveTasks;
      if(livePositions){
        const arrival=!restore && !options.restoring && options.liveId!=null && String(options.liveId)!==String(lastLive);
        if(!returning && !arrival){
          if(previousRows!==rows)restoreHistory();
          previousRows=rows;lastLive=options.liveId;needSnapshot=false;schedule();return;
        }
        closeHistory();resetPokes();
        // Keep the same actors and rendered feet. Historical seats, poses and
        // bubbles belong to the selected record and must leave with its clock.
        for(const p of cast.values()){
          window.QingjianClubroom.cancel(p);
          if(p.spoken)clearSpeech(p);
          p.take=null;p.motionOffset=0;p.seat=null;p.route=null;p.walk=false;p.resumeEntrance=p.resumeSeat=false;
          p.activity='';p.partner=null;p.pokePose=null;p.pokeMark=null;
        }
        focus=null;
      }
      // Two socket messages can arrive before the next animation frame. Save
      // the first room's existing poses before the second line changes them.
      if(pendingCapture && options.liveId!=null && String(options.liveId)!==pendingCapture)
        captureFrame(performance.now(),[...cast.values()]);
      const now = Date.now(), cutoff=now-presenceMs;
      const live=restore || options.restoring || options.liveId==null ? '' : String(options.liveId);
      const settle=restore || Boolean(livePositions) || needSnapshot || !previousRows?.length || options.restoring;
      const latest=new Map(), ids=new Set(), fresh=new Map();
      for(let i=rows.length-1;i>=0;i--) {
        const msg=rows[i], id=owner(msg), mid=String(msg.id);
        if(!Number.isFinite(msg.time))continue;
        if(msg.time<=cutoff)break;
        if(!id || msg.time>now+60000)continue;
        ids.add(mid);
        if(!latest.has(id) || byTime(latest.get(id),msg)<0)latest.set(id,msg);
        if(live && !seen.has(mid) && (mid===live || (!settle && now-msg.time<10000)) && !fresh.has(id))
          fresh.set(id,msg);
      }
      const displayed=[...latest].sort((a,b)=>byTime(b[1],a[1]));
      // Open the door only for a new message. A reconnect/history page seats
      // people at their destination instead of replaying old entrances.
      for(const [id,p] of cast) {
        if(latest.has(id) || p.encounter || encounter?.target===p)continue;
        if(restore || livePositions){if(focus===p)focus=null;remove(p);cast.delete(id);}
        else if(p.phase!=='leaving'){p.phase='leaving';p.doorstep=false;p.node.dataset.presence='leaving';}
      }
      for(const [id,msg] of displayed.reverse()) {
        let p=cast.get(id);
        if(!p){
          // A past record may omit someone who was already in the live room.
          const last=livePositions?.get(id), resident=last && last.time>cutoff;
          p=createPerson(id,msg,nextSlot(),fresh.has(id) && !resident);
          if(resident){p.x=last.x*width;p.y=last.y*height;p.direction=last.direction;}
          cast.set(id,p);
        }else {
          p.visiting=false;
          if(p.phase==='leaving' || (livePositions && fresh.has(id) && p.x==null)){
            p.phase=p.x==null?'entering':'present';p.node.dataset.presence=p.phase;
            p.doorstep=false;p.route=null;
          }
          if(p.last.senderName!==msg.senderName)updateIdentity(p,msg);
          p.last=msg;
        }
        const speaking=fresh.get(id);
        if(speaking && (!p.spoken || String(p.spoken.id)!==String(speaking.id))) {
          say(p,speaking,now+lifetime(speaking));
        } else if(settle && String(p.spoken?.id)!==String(msg.id) && msg.time+lifetime(msg)>now) {
          say(p,msg,msg.time+lifetime(msg),false,performance.now()-Math.max(0,now-msg.time));
        }
      }
      if(liveTasks?.scene===scene && width>0 && height>0){
        const eligible=id=>latest.has(id) && livePositions.get(id)?.time>cutoff;
        clubroom.restoreTasks([...cast.values()],liveTasks.tasks,width,height,sceneImage,performance.now(),eligible);
      }
      if(live && ids.has(live) && !seen.has(live))pendingCapture=live;
      seen=ids;previousRows=rows;lastLive=options.liveId;
      needSnapshot=false;
      reportReadable();schedule();
    }
    function captureFrame(t,people){
      if(!pendingCapture || history || !width || !height)return;
      const key=scene+'/'+pendingCapture;
      const recorded=clubroom.capture(people,width,height,t);
      for(const member of encounter?.members || []){
        const state=recorded.find(s=>s.id===member.id);
        if(state && member.pokeTrip?.origin)state.beforePoke=member.pokeTrip.origin;
      }
      captures.set(key,{clock:t,people:recorded});pendingCapture=null;
      if(captures.size>180)captures.delete(captures.keys().next().value);
    }
    function replay(msg){
      if(!isAwake() || !owner(msg) || !Number.isFinite(msg.time))return;
      captureFrame(performance.now(),[...cast.values()]);resetPokes();
      const livePositions=history?.livePositions || new Map();
      if(!history && width>0 && height>0){
        for(const p of cast.values())if(!p.visiting && Number.isFinite(p.x) && Number.isFinite(p.y)){
          livePositions.set(p.id,{x:p.x/width,y:p.y/height,direction:p.direction,time:p.last.time});
        }
      }
      const opened=performance.now();
      const liveTasks=history?history.liveTasks:{scene,tasks:clubroom.saveTasks([...cast.values()],width,height,opened)};
      history={anchor:msg,opened,layout:true,initial:true,livePositions,liveTasks};
      surface.dataset.replayId=String(msg.id);backToLive.hidden=false;
      restoreHistory();options.onReplayWindow?.(msg);schedule();
    }
    function restoreHistory(){
      const h=history,anchor=h.anchor,at=anchor.time;
      const index=rows.findIndex(m=>String(m.id)===String(anchor.id));
      if(index<0){returnToLive();return;}
      // QQ timestamps are often second-precision. Stop at the actual selected row.
      const roster=new Map(),until=at-presenceMs;
      let action=null;
      for(let i=index;i>=0;i--){
        const m=rows[i],id=owner(m);
        if(!Number.isFinite(m.time) || m.time>at)continue;
        if(m.time<=until)break;
        if(id && !roster.has(id))roster.set(id,m);
        if(!action && m.pokeLine && at-m.time<1450){
          const event=options.historyPoke?.(m);
          if(event && ![event.actorId,event.targetId].some(id=>roster.has(id) && roster.get(id)!==m))
            action={event,time:m.time};
        }
      }
      const observed=observedPokes.findLast(a=>a.time<=at && at-a.time<1450);
      if(observed && (!action || observed.time>action.time) &&
        ![observed.event.actorId,observed.event.targetId].some(id=>(roster.get(id)?.time??0)>observed.time))action=observed;
      if(action)for(const [id,name] of [[action.event.actorId,action.event.actorName],[action.event.targetId,action.event.targetName]]){
        if(!roster.has(id))roster.set(id,{senderId:id,senderName:name,time:action.time});
      }
      const elapsed=performance.now()-h.opened,now=Date.now();
      let changed=h.initial || h.action?.event.messageId!==action?.event.messageId || h.action?.time!==action?.time;
      h.action=action;
      for(const [id,p] of cast)if(!roster.has(id)){
        if(focus===p)focus=null;
        remove(p);cast.delete(id);changed=true;
      }
      let slot=0;
      for(const [id,msg] of [...roster].reverse()){
        let p=cast.get(id);
        if(!p){p=createPerson(id,msg,slot,false);cast.set(id,p);changed=true;}
        if(h.initial || p.last.id!==msg.id){
          window.QingjianClubroom.cancel(p);p.route=null;p.pokePose=null;p.pokeMark=null;
          p.resumeEntrance=p.resumeSeat=false;
          if(p.spoken)clearSpeech(p);
          changed=true;
        }
        p.slot=slot++;p.take=h.opened;p.last=msg;p.phase='present';p.visiting=false;p.node.dataset.presence='present';
        const age=at-msg.time,remaining=lifetime(msg)-age-elapsed;
        if(msg.id!=null && remaining>0 && String(p.spoken?.id)!==String(msg.id)){
          say(p,msg,now+remaining,String(msg.id)===String(anchor.id),h.opened-age);
        }
      }
      focus=cast.get(owner(anchor))||null;
      h.initial=false;if(changed)h.layout=true;
      reportReadable();schedule();
    }
    function historyReturnState(p,state,people,hold){
      const start=p.pokeMark,origin={x:state.x*width,y:state.y*height};
      const path=[{x:start.x/width,y:start.y/height,at:0}];
      let prev=start,at=0,dir=state.direction;
      for(const point of window.QingjianClubroom.route({...p,...start},origin,people.filter(q=>q!==p),floorSize,height,sceneImage)){
        const length=Math.hypot(point.x-prev.x,point.y-prev.y);
        if(length<.01)continue;
        at+=length/Math.max(160,width*.40)*1000;
        if(Math.abs(point.x-prev.x)>2)dir=Math.sign(point.x-prev.x);
        path.push({x:point.x/width,y:point.y/height,at,direction:dir});prev=point;
      }
      for(const point of state.path?.slice(1)||[])path.push({...point,at:at+point.at});
      const arrival=state.arrival || (state.activity?{kind:state.activity,partner:state.partner,
        initiator:state.initiator,age:state.age}:null);
      return {...state,x:path[0].x,y:path[0].y,hold:Math.max(hold,state.hold||0),arrival,
        path:path.length>1?path:null};
    }
    function sampleHistory(people,t){
      const h=history,start=h.frameStart??(h.frameStart=Math.min(h.opened,t));
      if(h.pokeEnd && t>=h.pokeEnd){
        h.pokeEnd=0;
        for(const p of people){p.pokePose=null;p.pokeMark=null;}
      }
      if(!h.layout && h.w===width && h.h===height && h.art===sceneImage)return;
      h.layout=false;h.w=width;h.h=height;h.art=sceneImage;h.pokeEnd=0;
      for(const p of people){p.pokePose=null;p.pokeMark=null;}
      const saved=captures.get(scene+'/'+h.anchor.id),action=h.action,clock=saved?.clock??h.anchor.time%86400000;
      for(const p of people)p.motionOffset=clock-start;
      if(!action){
        floorSize=clubroom.sample(people,width,height,sceneImage,h.anchor.time,start,saved?.people);
        return;
      }
      const {actorId,targetId,part,side}=action.event;
      const involved=p=>p.id===actorId || p.id===targetId;
      const records=new Map((saved?.people||[]).map(s=>[s.id,(involved(s) && s.beforePoke)||s]));
      // Sample the unbroken scene separately so finding the two original marks
      // preserves everybody else's destinations and animation phases.
      const original=people.map(p=>({...p,...(involved(p)?{spoken:null,lineActive:false}:{}),pokeMark:null}));
      floorSize=clubroom.sample(original,width,height,sceneImage,h.anchor.time,start,[...records.values()]);
      const actor=original.find(p=>p.id===actorId),target=original.find(p=>p.id===targetId);
      if(!actor || !target){
        clubroom.sample(people,width,height,sceneImage,h.anchor.time,start,saved?.people);
        return;
      }
      marks({actor,target},original,floorSize);
      const began=start-(h.anchor.time-action.time),end=began+1450,hold=Math.max(0,end-start);
      const states=original.map(p=>{
        const state=records.get(p.id) || {id:p.id,x:p.x/width,y:p.y/height,seat:p.seat?.key,
          direction:p.direction,activity:p.activity,age:Math.max(0,start-p.activityStarted),
          partner:p.partner?.id,initiator:p.initiator};
        return involved(p)?historyReturnState(p,state,original,hold):state;
      });
      clubroom.sample(people,width,height,sceneImage,h.anchor.time,start,states);
      if(t>=end)return;
      h.pokeEnd=end;
      for(const p of people.filter(involved)){
        const other=p.id===actorId?target:actor,mark=p.id===actorId?actor.pokeMark:target.pokeMark;
        p.x=mark.x;p.y=mark.y;p.walk=false;p.pokeMark=mark;
        if(p.id===actorId){
          p.activity='';
          if(other.id!==p.id)p.direction=other.pokeMark.x>mark.x?1:-1;
        }
        p.pokePose={role:actor===target?'self':p.id===actorId?'actor':'target',part:part||'shoulder',
          side:side||'',partnerId:other.id,started:began};
      }
    }
    function update(messages,opts={}) {
      const changed=previousRows!==messages || lastLive!==opts.liveId;
      rows = Array.isArray(messages) ? messages : [];
      options=opts;
      if(isAwake() && (changed || needSnapshot || opts.restoring))sync();
    }

    function feedback(text,ms=2000) {
      pokeStatus.textContent=text;pokeStatus.hidden=false;feedbackUntil=performance.now()+ms;schedule();
    }
    function interruptForPoke(p,t){
      const project=point=>({x:point.x/width,y:point.y/height});
      const routed=width>0 && height>0 && p.route?.length && Number.isFinite(p.goalX) && Number.isFinite(p.goalY);
      const origin=p.x!=null?clubroom.capture([p],width,height,t)?.[0]:null;
      p.pokeTrip={seat:p.seat?.key,direction:p.direction,origin,
        route:routed?p.route.map(project):null,goal:routed?project({x:p.goalX,y:p.goalY}):null};
      clubroom.pauseActivity(p,t,'poke');
      if(p.phase==='leaving' || (p.phase==='entering' && p.x!=null)){
        p.phase='present';p.node.dataset.presence='present';
      }
      p.resumeEntrance=p.resumeSeat=false;p.route=null;
    }
    function resumeAfterPoke(p,t,people){
      const trip=p.pokeTrip,approached=p.encounter.actor===p;
      clearPokePose(p);
      p.encounter=null;p.pokeMark=null;p.pokeTrip=null;p.walk=false;
      if(approached)p.route=null;
      if(trip)p.direction=trip.direction;
      const expired=p.visiting || p.last.time+presenceMs<=Date.now();
      if(expired){
        p.phase='leaving';p.doorstep=false;p.node.dataset.presence='leaving';
      }else if(!approached){
        resumeEntranceWhenReady(p);
      }else if(trip){
        const seat=p.seat;
        // A visible member who had been entering has now reached the room.
        // Finish the trip to the seat without walking back through the door.
        const away=seat && p.x!=null && Math.hypot(seat.x-p.x,seat.y-p.y)>1.4;
        p.resumeSeat=Boolean(!p.plan && away);
        if(away && trip.route && trip.seat===seat.key &&
           Math.hypot(trip.goal.x*width-seat.x,trip.goal.y*height-seat.y)<2){
          const path=trip.route.map(q=>({x:q.x*width,y:q.y*height}));
          path[path.length-1]=seat;
          const join=window.QingjianClubroom.route(p,path[0],people,floorSize,height,sceneImage);
          p.route=join.concat(path.slice(1));p.goalX=seat.x;p.goalY=seat.y;
        }
      }
      clubroom.resumeActivity(p,t,approached?'poke':'reaction');
    }
    function endEncounter(t=performance.now()) {
      if(!encounter)return;
      const job=encounter;encounter=null;
      const people=[...cast.values()];
      for(const p of job.members){
        if(p.encounter===job)resumeAfterPoke(p,t,people);
        else if(p.pokePose?.started===job.started)p.pokePose=null;
      }
      touch.hidden=true;pokeStatus.hidden=true;feedbackUntil=0;
    }
    function resetPokes() {
      touch.hidden=true;roomRevision++;pressed=sending=null;pokeQueue.length=0;endEncounter();
      for(const p of cast.values())p.touchReaction=null;
      pokeStatus.hidden=true;feedbackUntil=0;
    }
    function poke(event) {
      if(!isAwake() || String(event.group)!==String(scope.group) || !event.actorId || !event.targetId)return false;
      if(history){
        if(event.source!=='text')rememberPoke(event,event.time||Date.now());
        return true;
      }
      if(pokeQueue.length>=8)pokeQueue.shift();
      pokeQueue.push({event,received:performance.now()});schedule();return true;
    }
    function rememberPoke(event,time){
      observedPokes.push({event,time});
      if(observedPokes.length>128)observedPokes.shift();
    }
    function participant(id,name) {
      let p=cast.get(id);
      if(!p){
        p=createPerson(id,{time:0,senderName:name || id},nextSlot(),true);
        p.visiting=true;cast.set(id,p);
      }
      return p;
    }
    function nextEncounter(t) {
      if(encounter){
        const job=encounter;
        const over=job.contacted!=null?t-job.contacted>=1030:
          job.started?t-job.started>8000:job.approachTime>8;
        if(over)endEncounter(t);
      }
      if(encounter || !pokeQueue.length)return;
      const {event,received}=pokeQueue.shift();
      const actor=participant(event.actorId,event.actorName),target=participant(event.targetId,event.targetName);
      const members=actor===target?[actor]:[actor,target];
      const waiting=actor.lineActive && actor.started>=received && String(actor.spoken?.id)!==String(event.messageId);
      encounter={event,actor,target,members,approachTime:0,started:0,contacted:null,waitingForSpeech:waiting};
      interruptForPoke(actor,t);actor.encounter=encounter;
      if(target.phase==='leaving'){
        target.phase='present';target.node.dataset.presence='present';target.doorstep=false;target.route=null;
      }
    }
    function marks(job,people,size,live=false) {
      const {actor,target}=job;
      const standing=target.phase!=='entering' && Number.isFinite(target.x) && Number.isFinite(target.y);
      const at=standing?{x:target.x,y:target.y}:target.seat || {x:width*.5,y:height*.75};
      if(live && job.at?.x===at.x && job.at.y===at.y && job.w===width && job.h===height && job.size===size)return;
      job.at=at;job.w=width;job.h=height;job.size=size;
      if(!live || actor===target)target.pokeMark=at;
      if(actor===target)return;
      const gap=size*.53,pad=size*.34;
      let best=null,cost=Infinity,side=0;
      for(const dir of [-1,1]){
        const x=at.x+dir*gap;
        let score=Math.hypot(x-(actor.x??x),at.y-(actor.y??at.y));
        score+=(Math.max(0,pad-x)+Math.max(0,x+pad-width))*24;
        if(job.side && job.side!==dir)score+=size*2;
        for(const p of people){
          if(p===actor || p===target || p.phase==='leaving' || p.x==null)continue;
          const dx=Math.abs(x-p.x);
          if(dx<size*.67 && Math.abs(at.y-p.y)<size*.90)score+=(size*.67-dx)*6;
        }
        if(score<cost){cost=score;best={x,y:at.y};side=dir;}
      }
      actor.pokeMark=best;job.side=side;
    }
    function clearPokePose(p){
      p.pokePose=null;
      delete p.node.dataset.pokeRole;delete p.node.dataset.pokePart;delete p.node.dataset.pokeSide;
    }
    function showPokeRole(p){
      const {role,part,side}=p.pokePose;
      p.node.dataset.pokeRole=role;p.node.dataset.pokePart=part;p.node.dataset.pokeSide=side;
    }
    function beginReach(t) {
      const job=encounter;
      if(!job || job.started || job.waitingForSpeech)return;
      const {actor,target}=job,mark=actor.pokeMark;
      if(!mark || actor.phase!=='present' || target.phase!=='present' || actor.x==null || target.x==null ||
        Math.hypot(actor.x-mark.x,actor.y-mark.y)>=2)return;
      job.started=t;
      for(const p of job.members){
        const role=actor===target?'self':p===actor?'actor':'target';
        const other=p===actor?target:actor;
        p.pokePose={role,part:job.event.part||'shoulder',side:job.event.side||'',started:t,partnerId:other.id};
      }
      if(actor!==target)actor.direction=target.x>actor.x?1:-1;
      showPokeRole(actor);
    }
    function registerContact(t) {
      const job=encounter;
      if(!job?.started || job.contacted!=null)return;
      const hit=volumetric.contactTime(job.started);
      if(hit==null)return;
      const {actor,target}=job;
      job.contacted=hit;
      if(actor!==target){
        // The recipient stays on their route. Only the approaching member takes a detour.
        target.pokeTrip={direction:target.direction,origin:clubroom.capture([target],width,height,hit)?.[0]};
        if(target.walk && !target.plan && target.route?.length)target.resumeSeat=true;
        target.encounter=job;target.walk=false;
        clubroom.pauseActivity(target,hit,'reaction');
        if(!target.lineActive)target.direction=actor.x>target.x?1:-1;
        showPokeRole(target);
      }
      if(job.event.source!=='text')rememberPoke(job.event,Date.now()-(t-job.started));
      feedback(job.event.caption,1030);
    }
    function hit(e) {
      if(e.target.closest('.qpr-bubble,.qpr-name,.qpr-retry-3d,.qpr-back-live') || !isAwake())return null;
      const rect=surface.getBoundingClientRect(),x=(e.clientX-rect.left)*width/rect.width,y=(e.clientY-rect.top)*height/rect.height;
      return volumetric && !actorCanvas?.hidden ? volumetric.hitTest?.(x,y) : null;
    }
    function press(e) {
      pressed=null;
      if(!e.isTrusted || e.button!==0 || !e.isPrimary)return;
      const pick=hit(e);
      if(pick)pressed={pick,id:e.pointerId,x:e.clientX,y:e.clientY};
    }
    function release(e) {
      const before=pressed;pressed=null;
      if(!before || !e.isTrusted || before.id!==e.pointerId || Math.hypot(before.x-e.clientX,before.y-e.clientY)>8)return;
      const pick=hit(e);
      if(!pick || pick.id!==before.pick.id || pick.part!==before.pick.part)return;
      if(history)returnToLive();
      const person=cast.get(pick.id);
      if(!person)return;
      const started=performance.now();
      person.touchReaction={part:pick.part,side:pick.side,started,ends:started+1120};
      schedule();
      sendPoke(pick);
    }
    async function sendPoke(pick) {
      if(!isAwake() || !scope?.onPoke || sending || !cast.has(pick.id))return;
      if(history)returnToLive();
      const revision=roomRevision,request={};sending=request;
      try{
        const result=await scope.onPoke(pick.id,pick.part,pick.side||'');
        if(revision!==roomRevision || !isAwake() || result?.handled)return;
        if(result?.sent || result?.local) {
          const event={group:scope.group,actorId:String(scope.selfId),targetId:pick.id,part:pick.part,side:pick.side};
          window.qingjianStage?.poke(event);
        }else feedback('QQ 尚未确认这次戳一戳');
      }catch(error){if(revision===roomRevision && isAwake())feedback(error.message||'这次戳一戳没有送达');}
      finally{if(sending===request)sending=null;}
    }
    function cancelPress(){pressed=null;}
    surface.addEventListener('pointerdown',press);
    surface.addEventListener('pointerup',release);
    surface.addEventListener('pointercancel',cancelPress);
    surface.addEventListener('pointerleave',cancelPress);

    function dimensions(){
      const rect=surface.getBoundingClientRect();
      const w=Math.round(rect.width),h=Math.round(rect.height);
      if(w!==width || h!==height) {
        const sx=width ? w/width:1,sy=height ? h/height:1;
        for(const p of [...cast.values()])if(p.x!=null){p.x*=sx;p.y*=sy;}
        width=w;height=h;
        canvas.width=Math.max(1,w);canvas.height=Math.max(1,h);
        sceneImage=null;
      }
    }
    const resize=new ResizeObserver(()=>{if(isAwake()){dimensions();schedule();}});
    resize.observe(surface);
    function composeBackground() {
      const image = window.QingjianRoomArt.draw(scene);
      const scale = Math.max(width/image.width, height/image.height);
      const w = image.width*scale, h = image.height*scale;
      const x = (width-w)*.12, y = (height-h)*.60;
      if (!background) background = document.createElement('canvas');
      background.width = width;
      background.height = height;
      const context = background.getContext('2d', {alpha:false});
      context.imageSmoothingEnabled = false;
      context.drawImage(image, x, y, w, h);
      sceneImage = {x,y,w,h};
    }
    function door(){
      if(!sceneImage)return {x:width*.08,y:height*.72};
      const {x,y,w,h}=sceneImage;
      return {x:cap(x+w*.13,-width*.09,width*.20),y:cap(y+h*.70,height*.56,height*.76)};
    }
    function spot(p) {
      if(p.pokeMark)return p.pokeMark;
      return p.seat || {x:width*.5,y:height*.75};
    }
    function step(p,dt,people){
      // A reaction and a line can independently hold the recipient at the same waypoint.
      const receiving=p.encounter && p.encounter.target===p && p.encounter.actor!==p;
      if(receiving || (p.speakInPlace && p.spoken && p.phase==='present' && (!p.encounter || p.encounter.waitingForSpeech))){
        p.walk=false;return true;
      }
      const entry=door(),dest=spot(p);
      if(p.x==null) {
        const start=p.phase==='entering'?entry:dest;
        p.x=start.x;p.y=start.y;
      }
      const threshold={x:Math.max(width*.25,entry.x+width*.065),y:entry.y+height*.025};
      let goal=dest;
      if(p.phase==='leaving')goal=p.doorstep?entry:threshold;
      else if(p.phase==='entering'&&!p.doorstep)goal=threshold;
      const pursuing=p.encounter?.actor===p && p.encounter.target!==p && p.encounter.contacted==null;
      let waypoint=goal;
      if(!reduced.matches) {
        if(p.goalX!==goal.x || p.goalY!==goal.y || !p.route) {
          const previous=pursuing && goal===p.pokeMark && p.encounter.routeEnd;
          if(previous && p.route?.length && Math.hypot(previous.x-goal.x,previous.y-goal.y)<floorSize*.25){
            p.route[p.route.length-1]=goal;
          }else{
            p.route=window.QingjianClubroom.route(p,goal,people,floorSize,height,sceneImage);
            if(pursuing)p.encounter.routeEnd=goal;
          }
          p.goalX=goal.x;p.goalY=goal.y;
        }
        waypoint=p.route[0]||goal;
      }
      const dx=waypoint.x-p.x,dy=waypoint.y-p.y,dist=Math.hypot(dx,dy);
      const travel=Math.max(160,width*.40)*dt*(pursuing?1.35:1);
      p.walk=dist>1.4&&!reduced.matches;
      if(dist<=Math.max(1.4,travel) || reduced.matches) {
        p.x=waypoint.x;p.y=waypoint.y;
        if(p.route?.length>1){p.route.shift();return true;}
        p.walk=false;p.resumeSeat=false;
        if(p.phase==='entering'||p.phase==='leaving') {
          if(!p.doorstep)p.doorstep=true;
          else if(p.phase==='leaving')return false;
          else {p.phase='present';p.node.dataset.presence='present';}
        }
      } else {p.x+=dx/dist*travel;p.y+=dy/dist*travel;}
      if(p.walk && Math.abs(dx)>2 && !(pursuing && p.encounter.started))p.direction=Math.sign(dx);
      else if(p.encounter && p.encounter.actor!==p.encounter.target){
        const other=p===p.encounter.actor?p.encounter.target:p.encounter.actor;
        if(other.x!=null)p.direction=other.x>p.x?1:-1;
      }
      else if(p.activity && !p.walk && p.partner)p.direction=p.partner.x>=p.x?1:-1;
      else if(!p.walk && p.activity==='door')p.direction=-1;
      else if(!p.walk && p.activity==='window')p.direction=1;
      else if(!p.walk && !p.activity){
        if(focus && focus!==p && focus.x!=null && Math.abs(focus.x-p.x)>14)p.direction=focus.x>p.x?1:-1;
        else p.direction=p.x<width*.55?1:-1;
      }
      return true;
    }
    function placeFigure(p) {
      const h=Math.round(floorSize);
      const x=Math.round(p.x),y=Math.round(p.y);
      p.height=h;p.top=y-h;
      if(ctx2 && !failed3D){
        ctx2.fillStyle='rgba(42,33,45,.21)';ctx2.beginPath();
        ctx2.ellipse(x,y-1,Math.max(5,h*.19),Math.max(2,h*.028),0,0,Math.PI*2);ctx2.fill();
      }
      showActivity(p,!p.walk && !p.lineActive?p.activity:'',x,y,h);
      p.name.style.transform='translate('+x+'px,'+Math.round(y+2)+'px) translateX(-50%)';
    }
    const activityNames={sleep:'打瞌睡',game:'玩掌机',window:'趴在窗边张望',door:'从门边探头',whisper:'说悄悄话',tease:'逗群友',roughhouse:'和群友打闹'};
    function showActivity(p,kind,x,y,h) {
      kind=kind||'';
      if(p.node.dataset.activity!==kind){
        p.node.dataset.activity=kind;
        p.name.title=activityNames[kind]||p.nickname.textContent;
      }
      const mark=kind==='sleep'?'Zz':kind==='whisper' && p.initiator?'···':kind==='tease' && !p.initiator?'!':'';
      if(!mark){p.prop.hidden=true;return;}
      p.prop.hidden=false;
      if(p.prop.textContent!==mark)p.prop.textContent=mark;
      const px=x+p.direction*h*.22,py=y-h*.87;
      p.prop.style.transform='translate('+Math.round(px)+'px,'+Math.round(py)+'px) translate(-50%,-100%)';
    }
    function positionBubbles(people) {
      const placed=[];
      const ordered=people.filter(p=>p.spoken).sort((a,b)=>(a===focus?-1:b===focus?1:b.started-a.started));
      for(const p of ordered){
        const w=p.bw||p.bubble.offsetWidth,h=p.bh||p.bubble.offsetHeight;
        let x=cap(Math.round(p.x-w*.42),5,Math.max(5,width-w-5));
        let y=cap(Math.round(p.top-h+7),8,Math.max(8,height-h-50));
        for(const q of placed){
          if(x<q.x+q.w+4 && x+w+4>q.x && y<q.y+q.h+5 && y+h+5>q.y) {
            if(q.y-h>7)y=q.y-h-5;
            else if(q.x+q.w+5+w<width)x=q.x+q.w+5;
            else if(q.x-w-5>=0)x=q.x-w-5;
          }
        }
        placed.push({x,y,w,h});
        p.bubble.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px)';
        p.bubble.style.setProperty('--qpr-tail',cap(p.x-x,10,Math.max(10,w-14))+'px');
        p.node.style.zIndex=p===focus?'3':'2';
      }
    }
    function release3D() {
      castGeneration++;preparing3D=null;
      if(actorCanvas)actorCanvas.removeEventListener('webglcontextlost',lostContext);
      volumetric?.dispose();volumetric=null;
      actorCanvas?.remove();actorCanvas=null;
      surface.dataset.renderer=failed3D?'unavailable-3d':'idle';
    }
    function lostContext(event) {
      event.preventDefault();
      failRenderer();
    }
    function failRenderer(error){
      failed3D=true;release3D();
      if(error)console.warn('3D 角色渲染中断',error.message);
      clearTimeout(retryTimer);
      if(isAwake() && window.WebGL2RenderingContext && retryCount<2){
        retryCount++;
        retryTimer=setTimeout(()=>{retryTimer=0;if(isAwake()){failed3D=false;schedule();}},retryCount*800);
      }
      schedule();
    }
    function start3D() {
      if(volumetric || preparing3D || failed3D)return;
      if(!window.WebGL2RenderingContext) {
        failRenderer();return;
      }
      const generation=castGeneration;
      surface.dataset.renderer='loading-3d';
      if(!castLibrary)castLibrary=import(new URL('cast3d.js',base)).catch(err=>{castLibrary=null;throw err;});
      const job=castLibrary.then(module=>{
        if(generation!==castGeneration || !isAwake())return;
        actorCanvas=node('canvas','qpr-actors-3d');
        actorCanvas.setAttribute('aria-hidden','true');actorCanvas.hidden=true;canvas.after(actorCanvas);
        actorCanvas.addEventListener('webglcontextlost',lostContext);
        volumetric=module.createPixelCast(actorCanvas);
      }).catch(error=>{
        if(generation!==castGeneration)return;
        failRenderer(error);
      }).finally(()=>{
        if(preparing3D===job)preparing3D=null;
        schedule();
      });
      preparing3D=job;
    }
    function ambient(t) {
      if(!ctx2 || !sceneImage || reduced.matches)return;
      const {x,y,w,h}=sceneImage, rain=scene==='clubroom-rain';
      ctx2.save();
      if(rain) {
        ctx2.beginPath();ctx2.rect(x+w*.425,y+h*.056,w*.218,h*.238);ctx2.clip();
        ctx2.fillStyle='rgba(190,219,226,.36)';
        for(let i=0;i<13;i++) {
          const progress=(t/1050+i*.339)%1;
          ctx2.fillRect(Math.round(x+w*(.426+((i*.061+progress*.016)%.218))),Math.round(y+h*(.045+.255*progress)),1,3+i%3);
        }
      } else {
        for(let i=0;i<5;i++) {
          const phase=(t/8200+i*.237)%1;
          ctx2.fillStyle='rgba(255,243,187,'+(Math.sin(phase*Math.PI)*.5).toFixed(2)+')';
          ctx2.fillRect(Math.round(x+w*(.46+(i%3)*.052+phase*.09)),Math.round(y+h*(.41+phase*.19+(i%2)*.026)),2,2);
        }
      }
      ctx2.restore();
    }
    function playing(p) {
      const media=p?.bubble.querySelector('video,audio');
      return media && !media.paused && !media.ended;
    }
    function paint(t) {
      animation=0;
      if(!isAwake())return;
      if(!width || !height)dimensions();
      if(!width||!height)return;
      const now=Date.now(),dt=Math.min(.10,(t-(lastFrame||t))/1000);
      lastFrame=t;
      if(ctx2 && !sceneImage)composeBackground();
      if(ctx2){
        ctx2.imageSmoothingEnabled=false;
        if(sceneImage)ctx2.drawImage(background,0,0);
        else {ctx2.fillStyle=scene==='clubroom-rain'?'#283b4b':'#bba47e';ctx2.fillRect(0,0,width,height);}
      }
      ambient(t);
      if(feedbackUntil && t>=feedbackUntil){feedbackUntil=0;pokeStatus.hidden=true;}
      const folks=[];
      if(history){
        const people=[...cast.values()];
        for(const p of people){
          if(p.lineActive && t>=p.lineEnds){finishPerformance(p,t);history.layout=true;}
          if(p.spoken && p.until<=now && !playing(p)){clearSpeech(p);history.layout=true;}
        }
        sampleHistory(people,t);
        clubroom.advanceSample(people,width,height,Math.max(0,t-history.frameStart),t);
        folks.push(...people);
      }else{
        nextEncounter(t);
        // An interaction can bring previously absent members into the room.
        const livePeople=[...cast.values()];
        for(const p of livePeople){
          if(p.lineActive && t>=p.lineEnds)finishPerformance(p,t);
          if(p.spoken && p.until<=now && !playing(p))clearSpeech(p);
          if(!p.encounter && encounter?.target!==p && p.phase!=='leaving' && p.last.time+presenceMs<=now){
            p.phase='leaving';p.doorstep=false;p.node.dataset.presence='leaving';
          }
        }
        floorSize=clubroom.arrange(livePeople,width,height,sceneImage);
        clubroom.tick(livePeople,t);
        const movingTarget=encounter && encounter.target!==encounter.actor && encounter.contacted==null?encounter.target:null;
        if(movingTarget)step(movingTarget,dt,livePeople);
        if(encounter && encounter.contacted==null){
          if(!encounter.started && !encounter.waitingForSpeech)encounter.approachTime+=dt;
          marks(encounter,livePeople,floorSize,true);
        }
        for(const p of livePeople){
          if(p!==movingTarget && !step(p,dt,livePeople)){remove(p);cast.delete(p.id);if(focus===p)focus=null;continue;}
          folks.push(p);
        }
        beginReach(t);
        captureFrame(t,folks);
      }
      folks.sort((a,b)=>a.y-b.y);
      if(folks.length)start3D();
      else if(volumetric || preparing3D)release3D();
      for(const p of folks){
        if(p.touchReaction && t>=p.touchReaction.ends)p.touchReaction=null;
        placeFigure(p);
        if (ctx2 && !volumetric) window.QingjianRoomArt.drawFallback(ctx2,p,t);
      }
      if(volumetric) {
        try {
          if(!volumetric.draw(folks,{width,height,time:t,reduced:reduced.matches}))throw Error('WebGL 已暂停');
          if(!history)registerContact(t);
          actorCanvas.hidden=false;surface.dataset.renderer='mesh-3d';
        } catch(error) {
          failRenderer(error);
        }
      }
      const point=(encounter?.started || history?.pokeEnd) && volumetric?.contactPoint?.();
      touch.hidden=!point;
      if(point)touch.style.transform='translate('+Math.round(point.x)+'px,'+Math.round(point.y)+'px)';
      retry3D.hidden=!failed3D || !folks.length || Boolean(retryTimer);
      positionBubbles(folks);
      reportReadable();
      surface.dataset.occupants=String([...cast.values()].filter(p=>!p.visiting).length);
      const info=failed3D && folks.length?(retryTimer?'正在恢复 3D 角色…':'已切换为兼容像素角色'):!folks.length ? (options.loading?'正在查看最近发言…':'近 5 分钟暂无发言') : '';
      if(notice.textContent!==info)notice.textContent=info;
      notice.hidden=!info;
      // Background scenery is cached; an empty room only updates its tiny ambient overlay.
      if(folks.length || feedbackUntil || !reduced.matches) {
        const moving=Boolean(encounter) || folks.some(p=>p.touchReaction || p.walk || p.phase==='entering'||p.phase==='leaving'||p.spoken || ['roughhouse','tease','whisper','game'].includes(p.activity));
        timer=setTimeout(()=>{timer=0;schedule();},reduced.matches?240:moving?32:folks.length?120:260);
      }
    }
    function schedule(){
      if(!isAwake()||animation)return;
      clearTimeout(timer);timer=0;
      animation=requestAnimationFrame(paint);
    }
    function pause(){
      cancelAnimationFrame(animation);clearTimeout(timer);animation=timer=0;lastFrame=0;
    }
    function releasePictures(){
      clearTimeout(retryTimer);retryTimer=retryCount=0;failed3D=false;retry3D.hidden=true;release3D();sceneImage=null;background=null;
      canvas.width=canvas.height=1;width=height=0;
    }
    function setActive(value) {
      value=Boolean(value);
      if(active===value)return;
      active=value;surface.hidden=!active;
      if(!value) {
        pause();clearActors();releasePictures();seen.clear();needSnapshot=true;
      } else if(isAwake()){dimensions();sync(true);}
    }
    function setContext(next){
      if(!next && !scope)return;
      if(next && scope && next.account===scope.account && next.group===scope.group) {
        const renewed=next.session!==scope.session;
        scope=next;
        if(renewed){resetPokes();needSnapshot=true;refreshLooks();}
        return;
      }
      pause();clearActors();releasePictures();scope=next || null;rows=[];previousRows=null;options={};seen.clear();
      lastLive=null;captures.clear();observedPokes.length=0;needSnapshot=true;
      if(scope)schedule();
    }
    function setScene(id) {
      const selected=scenes.some(s=>s.id===id)?id:scenes[0].id;
      if(selected!==scene){
        resetPokes();if(history)history.layout=true;
        sceneImage=null;background=null;
        for(const p of [...cast.values()]){
          window.QingjianClubroom.cancel(p);p.seat=null;p.route=null;p.activity='';p.partner=null;p.resumeEntrance=p.resumeSeat=false;
        }
      }
      scene=selected;surface.dataset.scene=scene;schedule();
    }
    function pageHide(event) {
      pause();if(!history || !event.persisted)clearActors();releasePictures();needSnapshot=true;
    }
    function pageShow() { if(isAwake()){dimensions();sync(true);} }
    function visibility(){
      clearTimeout(stops);stops=0;
      if(document.hidden){hiddenAt=Date.now();resetPokes();pause();stops=setTimeout(releasePictures,30000);}
      else if(isAwake()){
        if(!history && Date.now()-hiddenAt>=presenceMs)clearActors();
        needSnapshot=true;dimensions();sync(true);
      }
    }
    function destroy(){
      gone=true;pause();clearTimeout(stops);clearActors();releasePictures();resize.disconnect();frames.disconnect();
      window.removeEventListener('qingjian-member-names',refreshLooks);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',pageHide);
      window.removeEventListener('pageshow',pageShow);
      surface.removeEventListener('pointerdown',press);surface.removeEventListener('pointerup',release);
      surface.removeEventListener('pointercancel',cancelPress);surface.removeEventListener('pointerleave',cancelPress);
      backToLive.remove();canvas.remove();labels.remove();notice.remove();pokeStatus.remove();touch.remove();retry3D.remove();
    }
    window.addEventListener('qingjian-member-names',refreshLooks);
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',pageHide);
    window.addEventListener('pageshow',pageShow);
    surface.setAttribute('aria-label','像素活动室');surface.setAttribute('role','region');
    surface.hidden=true;setScene(scene);
    return {setContext,setActive,update,replay,poke,setScene,getScene:()=>scene,visibleMessageId:readable,destroy};
  }
  window.QingjianPixelRoom={attach,scenes};
})();