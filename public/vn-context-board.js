(() => {
  'use strict';
  const mounted = new WeakMap();
  const clock = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'});
  const stamp = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const clamp = (v,min,max) => Math.min(max,Math.max(min,v));
  function make(tag, className, content) {
    const node=document.createElement(tag);
    if(className) node.className=className;
    if(content!=null) node.textContent=content;
    return node;
  }
  function button(className,label) {
    const control=make('button',className,label);
    control.type='button';
    return control;
  }
  function attach(chat) {
    if(mounted.has(chat)) return mounted.get(chat);
    const shell=make('div','vn-context-board');
    shell.hidden=true;
    shell.innerHTML=`
      <section class="qcb-dock" aria-label="立体聊天记录板">
        <div class="qcb-frame">
          <div class="qcb-pane">
            <div class="qcb-titlebar"><button type="button" class="qcb-grip" title="横向拖动或按左右键旋转，Home 复位">聊天记录<span aria-hidden="true">↔</span></button>
              <button type="button" class="qcb-pin" aria-label="固定聊天记录板" title="固定聊天记录板" aria-pressed="false"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8l-1.4 5.2 3.1 3.2v2.1H6.3v-2.1l3.1-3.2L8 3Z"/><path d="M12 13.5v7"/></svg></button>
            </div>
            <div class="vn-context-log" role="region" aria-label="滚动查看聊天记录" tabindex="0"></div>
          </div>
          <button type="button" class="qcb-lift" aria-label="调整画板高度，拖动或按上下键" title="上下拖动或按上下键升降，Home 复位">↕</button>
          <button type="button" class="qcb-wake" aria-label="展开聊天记录"></button>
        </div>
      </section>
      <button type="button" class="qcb-rail" aria-label="展开聊天记录">记录</button>
      <div class="qcb-archive-anchor"><button type="button" class="vn-context-archive-button" aria-haspopup="dialog" aria-controls="qcb-dialog" aria-expanded="false" title="合并转发的聊天记录">
        <svg aria-hidden="true" width="36" height="36" viewBox="0 0 64 64" fill="none" stroke-linejoin="round" stroke-width="2">
          <path d="m10 15 38-4 4 22-39 6z" fill="#ead1a1" stroke="#b69254"/><path d="m7 21 44-5 5 25-45 8z" fill="#fff0c9" stroke="#a98750"/>
          <path d="m8 22 23 10 19-15" stroke="#af8b50"/><rect x="6" y="29" width="51" height="25" rx="5" fill="#234b42" stroke="#c6a76f"/>
          <path d="M7 32q24 11 49 0l-2 8q-23 8-45-1z" fill="#406657" stroke="#bc9c66"/><path d="M16 31q4 10 14 13m4-2q5-3 6 2-1 4-7 2-6 4-7 0-1-3 5-3m3 4 5 5m-7-5-2 7" stroke="#d77962"/>
          <rect x="28" y="34" width="8" height="8" rx="2" fill="#dfbb77" stroke="#84643c"/>
        </svg><span>合并转发的聊天记录</span><span class="qcb-badge" hidden></span>
      </button></div>`;
    const dock=shell.querySelector('.qcb-dock'),frame=shell.querySelector('.qcb-frame');
    const grip=shell.querySelector('.qcb-grip'),lift=shell.querySelector('.qcb-lift');
    const rail=shell.querySelector('.qcb-rail'),wake=shell.querySelector('.qcb-wake');
    const log=shell.querySelector('.vn-context-log'),vault=shell.querySelector('.vn-context-archive-button');
    const badge=shell.querySelector('.qcb-badge'),pin=shell.querySelector('.qcb-pin');
    const archiveAnchor=shell.querySelector('.qcb-archive-anchor');
    vault.dataset.vnArchiveTrigger='';
    const folder=make('dialog','vn-context-folder');folder.id='qcb-dialog';
    folder.setAttribute('aria-labelledby','qcb-folder-title');
    folder.innerHTML='<header><h2 id="qcb-folder-title">合并转发的聊天记录</h2><button type="button" class="qcb-close" aria-label="收起合并转发的聊天记录">×</button></header><div class="qcb-index"></div><div class="qcb-launch" hidden></div>';
    const index=folder.querySelector('.qcb-index'),launch=folder.querySelector('.qcb-launch');
    archiveAnchor.append(folder);chat.append(shell);
    const rows=new Map(), archives=new Map(), seenRead=new Set(), nearRows=new Set();
    const historyBatch=40;
    let firstRow=0, historyFrame=0;
    let ctx=null,scope='',session=null,events={},source=null,reading=false,pinned=false,opened=false;
    let follow=true, topRatio=.33, yaw=-10, drag=null, maxTravel=0, boundsTop=0, frameId=0;
    let lastFolderKey=null, readPrefix='';
    const notify=()=>chat.dispatchEvent(new Event('qingjian-board-layout'));
    function storageGet(key) {try{return localStorage.getItem(key)}catch{return null}}
    function storageSet(key,value) {try{localStorage.setItem(key,value)}catch{}}
    function read(key) {return seenRead.has(key)||storageGet(readPrefix+key)==='1'}
    function rememberView() {
      if(scope) storageSet('qingjian.board.view.'+scope,JSON.stringify([yaw,topRatio]));
    }
    function restoreView() {
      yaw=-10;topRatio=.33;
      try {
        const saved=JSON.parse(storageGet('qingjian.board.view.'+scope));
        if(Array.isArray(saved)&&saved.length===2&&saved.every(Number.isFinite)){
          yaw=clamp(saved[0],-25,25);topRatio=clamp(saved[1],0,1);
        }
      }catch{}
    }
    function measure() {
      if(!ctx||!chat.clientWidth||!chat.clientHeight) return;
      const rect=chat.getBoundingClientRect(), header=chat.querySelector('.chat-head'),composer=chat.querySelector('.composer-area');
      const w=rect.width,h=rect.height,small=w<720;
      shell.dataset.compact=String(small);
      const archiveTop=Math.max(8,(header?.getBoundingClientRect().bottom || rect.top+45)-rect.top+8);
      shell.style.setProperty('--qcb-vault-top',archiveTop+'px');
      shell.style.setProperty('--qcb-folder-width',Math.max(0,w-2*(rect.right-vault.getBoundingClientRect().right))+'px');
      const listTop=archiveTop+vault.offsetHeight+6;
      boundsTop=small?listTop+6:archiveTop;
      const floor=Math.min(h-12,(composer?.getBoundingClientRect().top || rect.bottom)-rect.top-28);
      shell.style.setProperty('--qcb-folder-height',Math.max(0,floor-listTop+16)+'px');
      const usable=Math.max(50,floor-boundsTop),height=Math.min(465,usable,Math.max(140,h*(small?.47:.54)));
      maxTravel=Math.max(0,usable-height);
      shell.style.setProperty('--qcb-height',height+'px');
      shell.style.setProperty('--qcb-top',Math.round(boundsTop+maxTravel*topRatio)+'px');
      shell.style.setProperty('--qcb-yaw',yaw+'deg');
      notify();
    }
    function requestMeasure() {
      if(frameId) return;
      frameId=requestAnimationFrame(()=>{frameId=0;measure()});
    }
    const onResize=new ResizeObserver(requestMeasure);
    for(const node of [chat,chat.querySelector('.chat-head'),chat.querySelector('.composer-area')]) if(node)onResize.observe(node);
    function covers(node) {
      if(!ctx||!node||shell.hidden)return false;
      const target=node.getBoundingClientRect();
      const overlaps=element=>{
        const r=element.getBoundingClientRect();
        return r.width>0&&target.width>0&&r.left<target.right&&r.right>target.left&&r.top<target.bottom&&r.bottom>target.top;
      };
      return (reading&&overlaps(frame))||(folder.open&&overlaps(folder));
    }
    function syncPin() {
      shell.dataset.pinned=String(pinned);
      pin.setAttribute('aria-pressed',String(pinned));
      pin.title=pinned?'取消固定聊天记录板':'固定聊天记录板';
      pin.setAttribute('aria-label',pin.title);
    }
    function changeReading(next,focus=false) {
      reading=Boolean(ctx&&(next||pinned));shell.dataset.reading=String(reading);
      log.inert=!reading;grip.tabIndex=lift.tabIndex=reading?0:-1;
      if(reading) {
        measure();
        if(!opened){opened=true;follow=true;log.scrollTop=log.scrollHeight;}
        hydrateVisible();
        scheduleOlder();
        if(focus)grip.focus({preventScroll:true});
      } else {
        for(const media of log.querySelectorAll('video,audio')) media.pause();
        if(focus)(shell.dataset.compact==='true'?rail:wake).focus({preventScroll:true});
      }
      notify();
    }
    pin.addEventListener('click',()=>{
      if(!ctx)return;
      pinned=!pinned;storageSet('qingjian.board.pin.'+scope,pinned?'1':'0');syncPin();
      changeReading(true);
    });
    rail.addEventListener('click',()=>changeReading(true,true));
    function rowBehindWake(x,y) {
      for(const row of rows.values()){
        const rect=row.node.getBoundingClientRect();
        if(y>=rect.top&&y<rect.bottom&&x>=rect.left&&x<=rect.right)return row;
      }
      return null;
    }
    wake.addEventListener('click',event=>{
      const row=event.detail?rowBehindWake(event.clientX,event.clientY):null;
      changeReading(true,!row);
      if(row)replay(row);
    });
    chat.addEventListener('pointerdown',event=>{
      if(reading&&!pinned&&!dock.contains(event.target)&&!rail.contains(event.target)&&!event.target.closest('.actor-poke-target,.vn-poke-target')) changeReading(false);
    },true);
    chat.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.defaultPrevented&&reading&&!pinned&&!document.querySelector('dialog[open]')){event.preventDefault();changeReading(false,true)}
    });
    for(const [handle,angle] of [[grip,true],[lift,false]]) {
      handle.addEventListener('pointerdown',event=>{
        if(!event.isPrimary||event.button!==0||drag)return;
        changeReading(true);drag={id:event.pointerId,control:handle,x:event.clientX,y:event.clientY,yaw,height:topRatio};
        handle.setPointerCapture(event.pointerId);handle.focus({preventScroll:true});event.preventDefault();
      });
      handle.addEventListener('pointermove',event=>{
        if(drag?.control!==handle||drag.id!==event.pointerId)return;
        if(angle)yaw=clamp(drag.yaw+(event.clientX-drag.x)*.26,-25,25);
        else if(maxTravel)topRatio=clamp(drag.height+(event.clientY-drag.y)/maxTravel,0,1);
        measure();
      });
      const end=event=>{if(drag?.control===handle&&drag.id===event.pointerId){drag=null;rememberView()}};
      for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,end);
      handle.addEventListener('keydown',event=>{
        const dec=angle?'ArrowLeft':'ArrowUp',inc=angle?'ArrowRight':'ArrowDown';
        if(![dec,inc,'Home'].includes(event.key))return;
        event.preventDefault();
        if(angle)yaw=event.key==='Home'?-10:clamp(yaw+(event.key===inc?3:-3),-25,25);
        else topRatio=event.key==='Home'?.33:clamp(topRatio+(event.key===inc?1:-1)*12/Math.max(1,maxTravel),0,1);
        measure();rememberView();
      });
    }
    function isAtEnd(){return log.scrollHeight-log.clientHeight-log.scrollTop<28}
    function scrollEnd(){if(follow)log.scrollTop=log.scrollHeight}
    log.addEventListener('scroll',()=>{follow=isAtEnd();scheduleOlder()},{passive:true});
    log.addEventListener('keydown',event=>{
      if(event.key==='Home' && firstRow && reading){
        prependOlder(firstRow);
        log.scrollTop=0;
        follow=isAtEnd();
      }
    });
    log.addEventListener('load',()=>{if(reading)scrollEnd()},true);
    function hydrate(row) {
      if(!reading||row.full||!events.messageBubble)return;
      row.full=true;
      row.body.replaceChildren(events.messageBubble(row.msg));
    }
    const nearby=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const row=rows.get(entry.target.dataset.messageId);
        if(row?.node!==entry.target)continue;
        if(entry.isIntersecting){nearRows.add(row);hydrate(row)}
        else nearRows.delete(row);
      }
      if(reading)scrollEnd();
    },{root:log,rootMargin:'70px'});
    function hydrateVisible(){
      for(const row of nearRows)hydrate(row);
      scrollEnd();
    }
    function replay(row) {
      if(!ctx||rows.get(String(row.msg.id))!==row)return;
      if(!pinned&&shell.dataset.compact==='true')changeReading(false,true);
      events.onReplay?.(row.msg);
    }
    const popup=make('div','qcb-context-menu'),toast=make('div','qcb-toast');
    popup.hidden=true;popup.setAttribute('role','menu');popup.setAttribute('aria-label','消息操作');
    toast.hidden=true;toast.setAttribute('role','status');
    document.body.append(popup,toast);
    let menuOwner=null,press=null,suppressTap=null,toastTimer=0;
    const hiddenRows=new Set(),hiddenArchives=new Set();
    const hidePrefix=kind=>'qingjian.board.hidden.'+scope+'.'+kind+'.';
    function removed(kind,key) {
      return (kind==='row'?hiddenRows:hiddenArchives).has(key)||storageGet(hidePrefix(kind)+key)==='1';
    }
    function rebuild() {
      if(source)update(source,events,true);
    }
    function announce(text,undo) {
      clearTimeout(toastTimer);
      toast.replaceChildren(make('span','',text));toast.hidden=false;
      if(undo){
        const restore=button('qcb-undo','撤销');
        restore.addEventListener('click',()=>{clearTimeout(toastTimer);toast.hidden=true;undo()},{once:true});
        toast.append(restore);
      }
      toastTimer=setTimeout(()=>{toast.hidden=true;toast.replaceChildren()},undo?7500:3200);
    }
    function hideEntry(kind,key) {
      const id=hidePrefix(kind)+key,local=kind==='row'?hiddenRows:hiddenArchives,atScope=scope;
      let saved=false;
      try{localStorage.setItem(id,'1');saved=true}catch{}
      const sourceNode=kind==='row'?rows.get(key)?.node:archives.get(key)?.button?.parentElement;
      const shouldFocus=sourceNode?.contains(document.activeElement);
      const neighbor=sourceNode?.nextElementSibling||sourceNode?.previousElementSibling;
      const nextKey=kind==='row'?neighbor?.dataset.messageId:neighbor?.dataset.archiveKey;
      local.add(key);rebuild();
      if(shouldFocus){
        const next=kind==='row'?(rows.get(nextKey)?.head||grip):(archives.get(nextKey)?.more||folder.querySelector('.qcb-close'));
        next.focus({preventScroll:true});
      }
      const message=kind==='row'?'已从本机聊天记录板删除':'已从本机转发列表删除';
      announce(saved?message:'已在此页面移除，浏览器未能保存更改',()=>{
        if(scope!==atScope)return;
        try{localStorage.removeItem(id)}catch{if(saved){announce('浏览器未能恢复记录');return}}
        local.delete(key);rebuild();
      });
    }
    function closeMenu(restore=false) {
      if(!menuOwner)return;
      const owner=menuOwner;menuOwner=null;popup.hidden=true;popup.replaceChildren();
      if(restore){
        const focus=owner.opener||owner.row?.head||owner.record?.more||owner.record?.button;
        (focus?.isConnected?focus:owner.record?vault:grip).focus({preventScroll:true});
      }
    }
    function rowOwner(target) {
      const node=target.closest('.qcb-row,.qcb-archive-row');
      if(!node||!shell.contains(node))return null;
      if(log.contains(node)){
        const row=rows.get(node.dataset.messageId);
        return row?{row}:null;
      }
      const record=archives.get(node.dataset.archiveKey);
      return record?{record}:null;
    }
    async function copyText(value) {
      try{
        await navigator.clipboard.writeText(value);
        announce('已复制');
      }catch{
        const field=make('textarea','qcb-copy-field');
        field.value=value;document.body.append(field);
        const focus=document.activeElement;field.select();
        let copied=false;
        try{copied=document.execCommand('copy')}catch{}
        field.remove();if(focus?.isConnected)focus.focus({preventScroll:true});
        announce(copied?'已复制':'复制失败，请选中文字后复制');
      }
    }
    function openMenu(owner,x,y,target) {
      if(!ctx||!owner)return;
      closeMenu();
      menuOwner=owner;
      const {row,record}=owner, msg=row?.msg||record.msg;
      const add=(label,fn,danger=false)=>{
        const item=button(danger?'qcb-menu-danger':'',label);
        item.setAttribute('role','menuitem');
        item.addEventListener('click',()=>{
          if(menuOwner!==owner)return;
          closeMenu(true);
          if(owner.stage?source?.some(m=>String(m.id)===String(msg.id)):row?rows.get(String(msg.id))===row:archives.get(record.key)===record)fn();
        });
        popup.append(item);
      };
      if(row){
        if(!owner.stage)hydrate(row);
        add('查看消息',()=>owner.stage?events.onReplay?.(msg):replay(row));
        if(events.onReply)add('回复',()=>events.onReply(msg));
        if(events.onForward&&/^-?[1-9]\d*$/.test(String(msg.id))&&Number.isSafeInteger(Number(msg.id)))
          add('转发…',()=>events.onForward(msg));
        const uid=String(msg.senderId||(msg.own?ctx.selfId:'')||''),name=row.name.textContent;
        if(events.onMention&&/^[1-9]\d{0,15}$/.test(uid)&&uid!==String(ctx.selfId))
          add('@ '+name,()=>events.onMention(uid,name));
        const sel=window.getSelection();
        const selected=sel?.rangeCount&&row.node.contains(sel.anchorNode)&&row.node.contains(sel.focusNode)?sel.toString():'';
        const value=selected||(msg.parts?msg.parts.filter(p=>['text','markdown','at'].includes(p.type)).map(p=>p.content||p.text||'').join(''):msg.text);
        if(value?.trim())add(selected?'复制所选文字':'复制文字',()=>copyText(value));
        const body=owner.body||row.body;
        const link=target?.closest('a[href]')||body.querySelector('a.message-link[href]');
        if(link&&/^https?:/.test(link.protocol))add('复制链接',()=>copyText(link.href));
        const media=target?.closest('.photo-trigger,.forward-card')||body.querySelector('.photo-trigger,.forward-card');
        if(media&&!media.disabled)add(media.matches('.photo-trigger')?'查看原图':'查看合并转发',()=>media.click());
        if(!removed('row',String(msg.id)))add('从本机记录板删除',()=>hideEntry('row',String(msg.id)),true);
      }else{
        add('查看合并转发',()=>loadForward(record));
        add('从本机转发列表删除',()=>hideEntry('archive',record.key),true);
      }
      const inset=8;
      popup.style.left='0';popup.style.top='0';popup.hidden=false;
      popup.style.left=clamp(x,inset,innerWidth-popup.offsetWidth-inset)+'px';
      popup.style.top=clamp(y,inset,innerHeight-popup.offsetHeight-inset)+'px';
      popup.firstElementChild?.focus({preventScroll:true});
    }
    function openMessageMenu(msg,event) {
      if(!ctx||!msg||msg.id==null||!event?.target?.closest)return false;
      const id=String(msg.id),stored=source?.find(item=>String(item.id)===id);
      if(!stored)return false;
      const target=event.target,opener=target.closest('button,a,[tabindex]');
      const line=chat.querySelector('.vn-face-dialogue');
      const body=line?.dataset.messageId===id?line:null;
      const row=rows.get(id)||{msg:stored,node:target,body:body||target,head:opener,
        name:{textContent:window.qingjianPortraits?.memberName?.(stored.senderId,stored.senderName)||stored.senderName||'群成员'}};
      const rect=(opener||target).getBoundingClientRect(),positioned=Boolean(event.clientX||event.clientY);
      event.preventDefault();event.stopPropagation();
      openMenu({row,stage:true,body,opener},positioned?event.clientX:rect.left+8,positioned?event.clientY:rect.bottom,target);
      return true;
    }
    function contextAt(event) {
      let target=event.target,owner=null;
      if(target===wake){
        const row=rowBehindWake(event.clientX,event.clientY);
        changeReading(true);
        target=document.elementFromPoint(event.clientX,event.clientY)||target;
        if(row){owner={row};if(!row.node.contains(target))target=row.node}
      }
      owner=owner||rowOwner(target);
      if(!owner)return;
      event.preventDefault();event.stopPropagation();
      if(press||event.pointerType==='touch')suppressTap={x:event.clientX,y:event.clientY,when:performance.now()};
      cancelPress();openMenu(owner,event.clientX,event.clientY,target);
    }
    shell.addEventListener('contextmenu',contextAt);
    shell.addEventListener('keydown',event=>{
      if(event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10'))return;
      const owner=rowOwner(event.target);if(!owner)return;
      event.preventDefault();const rect=event.target.getBoundingClientRect();
      openMenu(owner,rect.left+8,rect.bottom,event.target);
    });
    function cancelPress() {if(press)clearTimeout(press.timer);press=null}
    shell.addEventListener('pointerdown',event=>{
      cancelPress();
      if(event.pointerType!=='touch'||!event.isPrimary)return;
      const owner=rowOwner(event.target);if(!owner)return;
      const {clientX:x,clientY:y,pointerId:id,target}=event;
      press={x,y,id,timer:setTimeout(()=>{
        press=null;suppressTap={x,y,when:performance.now()};
        openMenu(owner,x,y,target);
      },520)};
    });
    document.addEventListener('pointermove',event=>{
      if(press?.id===event.pointerId&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>9)cancelPress();
    },{passive:true});
    for(const type of ['pointerup','pointercancel'])document.addEventListener(type,cancelPress,{passive:true});
    document.addEventListener('click',event=>{
      if(!suppressTap)return;
      const tap=suppressTap;suppressTap=null;
      if(event.detail&&performance.now()-tap.when<850&&Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<18){
        event.preventDefault();event.stopImmediatePropagation();
      }
    },true);
    document.addEventListener('pointerdown',event=>{if(menuOwner&&!popup.contains(event.target))closeMenu()},true);
    document.addEventListener('focusin',event=>{
      if(!menuOwner||popup.contains(event.target))return;
      const origin=menuOwner.row?.node||menuOwner.record?.button?.parentElement;
      // Touch browsers may focus the pressed row on release after our menu has opened.
      if(suppressTap&&performance.now()-suppressTap.when<1200&&origin?.contains(event.target)){
        const owner=menuOwner;
        queueMicrotask(()=>{if(menuOwner===owner)popup.firstElementChild?.focus({preventScroll:true})});
        return;
      }
      closeMenu();
    },true);
    document.addEventListener('keydown',event=>{
      if(!menuOwner)return;
      if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeMenu(true);return}
      if(event.key==='Tab'){closeMenu(true);return}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      event.preventDefault();
      const items=Array.from(popup.children),at=items.indexOf(document.activeElement),end=items.length-1;
      const next=event.key==='Home'?0:event.key==='End'?end:(at+(event.key==='ArrowDown'?1:end)+items.length)%items.length;
      items[next]?.focus();
    },true);
    window.addEventListener('resize',()=>closeMenu());
    document.addEventListener('scroll',event=>{if(menuOwner&&!popup.contains(event.target))closeMenu()},true);
    function makeRow(msg) {
      const node=make('article','qcb-row'),head=button('qcb-replay',''),face=make('span','qcb-avatar');
      const name=make('strong'),identity=make('span','qcb-identity'),titles=make('span','qcb-titles');
      const time=make('time'),body=make('div','qcb-body');
      face.setAttribute('aria-hidden','true');identity.append(titles,name);head.append(face,identity,time);node.append(head,body);
      head.setAttribute('aria-keyshortcuts','Shift+F10');
      node.dataset.messageId=String(msg.id);
      const row={node,head,face,name,titles,time,body,msg:null,full:false};
      head.addEventListener('click',()=>replay(row));
      node.addEventListener('click',event=>{
        // A pointer click on the attachment selects its scene. Its original button
        // still opens the full attachment from the context menu or via the keyboard.
        if(event.detail>0&&event.target.closest('.photo-trigger,.forward-card')){
          event.preventDefault();event.stopPropagation();replay(row);
        }
      },true);
      node.addEventListener('click',event=>{
        if(event.target.closest('button,a,video,audio,input,select,textarea,[role="button"]')||window.getSelection()?.toString())return;
        replay(row);
      });
      nearby.observe(node);
      return row;
    }
    function updateRow(row,msg) {
      const uid=String(msg.senderId||(msg.own?ctx.selfId:'')||'');
      const sender=window.qingjianPortraits?.memberName?.(uid,msg.senderName)||msg.senderName||uid||'群成员';
      row.name.textContent=sender;row.head.title='回看 '+sender+' 的消息，右键查看操作';
      const profile=window.qingjianPortraits?.memberInfo?.(uid);
      const role=msg.senderRole===undefined?profile?.role:msg.senderRole;
      const title=msg.senderTitle===undefined?profile?.title:msg.senderTitle;
      const groupRole={owner:'群主',admin:'管理员',member:'成员'}[role];
      const labels=[title,groupRole].filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim());
      row.titles.replaceChildren(...[...new Set(labels)].map(text=>make('span','qcb-title',text)));
      row.titles.hidden=!labels.length;
      row.head.setAttribute('aria-label',['回看'+sender+'的消息',...labels].join('，'));
      row.time.textContent=Number.isFinite(msg.time)?clock.format(msg.time):'';
      if(row.face.dataset.uid!==uid){
        row.face.dataset.uid=uid;
        row.face.replaceChildren(document.createTextNode([...sender][0]||'·'));
        if(/^[1-9]\d{0,15}$/.test(uid)){
          const img=make('img');img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
          img.addEventListener('error',()=>img.remove(),{once:true});
          img.src='https://q1.qlogo.cn/g?b=qq&nk='+uid+'&s=100';row.face.append(img);
        }
      }
      const old=row.msg;
      row.msg=msg;
      if(!old||old.text!==msg.text||(old.parts!==msg.parts&&JSON.stringify(old.parts)!==JSON.stringify(msg.parts))) {
        row.full=false;
        row.body.replaceChildren(make('div','qcb-summary',msg.text||'消息'));
      }
    }
    function syncBadge() {
      let count=0;
      for(const [key,record] of archives) {
        const unread=!read(key);
        if(unread)count++;
        if(record.button){
          record.button.dataset.unread=String(unread);
          record.button.setAttribute('aria-label',record.title+'，'+(unread?'未读':'已读'));
        }
      }
      badge.textContent=count>99?'99+':String(count);badge.hidden=count===0;
      vault.setAttribute('aria-label','合并转发的聊天记录，'+count+'份未读');
    }
    function loadForward(record) {
      if(!ctx||archives.get(record.key)!==record||!events.messageBubble)return;
      lastFolderKey=record.key;
      launch.dataset.messageId=String(record.msg.id);
      launch.dataset.archiveKey=record.key;
      const bubble=events.messageBubble({...record.msg,parts:[record.part]});
      launch.replaceChildren(bubble);
      bubble.querySelector('.forward-card')?.click();
    }
    function listFolder() {
      const activeKey=document.activeElement?.closest('.qcb-entry')?.dataset.archiveKey;
      const fragment=document.createDocumentFragment();
      const data=[...archives.values()].sort((a,b)=>b.msg.time-a.msg.time);
      for(const record of data){
        const control=button('qcb-entry',''),main=make('span'),dot=make('i','qcb-dot');
        const date=Number.isFinite(record.msg.time)?stamp.format(record.msg.time):'';
        main.append(make('strong','',record.title),make('small','',[record.msg.senderName,date].filter(Boolean).join(' · ')));
        control.append(dot,main,make('span','qcb-arrow','›'));record.button=control;
        control.dataset.archiveKey=record.key;
        control.addEventListener('click',()=>loadForward(record));
        const entry=make('div','qcb-archive-row'),more=button('qcb-more','⋯');
        entry.dataset.archiveKey=record.key;record.more=more;
        more.setAttribute('aria-label',record.title+'的更多操作');more.setAttribute('aria-haspopup','menu');
        more.addEventListener('click',()=>{
          const rect=more.getBoundingClientRect();openMenu({record},rect.left,rect.bottom,more);
        });
        entry.append(control,more);fragment.append(entry);
      }
      if(!data.length)fragment.append(make('p','qcb-empty','这个群还没有合并转发记录。'));
      index.replaceChildren(fragment);syncBadge();
      if(activeKey&&folder.open)(archives.get(activeKey)?.button||folder.querySelector('.qcb-close')).focus({preventScroll:true});
    }
    function openArchive() {
      if(!ctx||folder.open)return;
      if(!pinned)changeReading(false);
      listFolder();folder.show();vault.setAttribute('aria-expanded','true');
      (index.querySelector('button')||folder.querySelector('.qcb-close')).focus({preventScroll:true});
      notify();
    }
    function closeArchive(restoreFocus=false) {
      if(!folder.open)return;
      folder.close();vault.setAttribute('aria-expanded','false');
      launch.replaceChildren();lastFolderKey=null;
      if(restoreFocus)vault.focus({preventScroll:true});
      notify();
    }
    vault.addEventListener('click',()=>folder.open?closeArchive(true):openArchive());
    folder.querySelector('.qcb-close').addEventListener('click',()=>closeArchive(true));
    function dismissOutside(event) {
      if(!folder.open||archiveAnchor.contains(event.target)||popup.contains(event.target)||toast.contains(event.target)||document.querySelector('dialog:modal'))return;
      closeArchive();
    }
    document.addEventListener('pointerdown',dismissOutside,true);
    document.addEventListener('focusin',dismissOutside,true);
    document.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||!folder.open||document.querySelector('dialog:modal'))return;
      event.preventDefault();closeArchive(true);
    },true);
    document.getElementById('forward-viewer')?.addEventListener('close',()=>{
      const previous=archives.get(lastFolderKey)?.button;
      if(folder.open&&previous?.isConnected)previous.focus({preventScroll:true});
    });
    document.addEventListener('qingjian-forward-read',({detail})=>{
      if(!ctx||!detail?.opener?.isConnected||detail.opener.closest('.record-page'))return;
      const owner=detail.opener.closest('[data-message-id]'),part=detail.part;
      if(!owner||(!chat.contains(owner)&&!folder.contains(owner)))return;
      const candidates=[...archives.values()].filter(item=>String(item.msg.id)===owner.dataset.messageId);
      let record=detail.opener.closest('.qcb-launch')?archives.get(launch.dataset.archiveKey):null;
      if(!record)record=candidates.find(item=>item.part===part);
      if(!record&&part?.id)record=candidates.find(item=>String(item.part.id)===String(part.id));
      if(!record&&candidates.length===1&&part?.outerId&&String(candidates[0].part.outerId)===String(part.outerId))record=candidates[0];
      if(!record)return;
      seenRead.add(record.key);storageSet(readPrefix+record.key,'1');syncBadge();
    });
    window.addEventListener('storage',event=>{
      if(!ctx)return;
      if(event.key===null||event.key.startsWith(readPrefix))syncBadge();
      if(event.key===null||['row','archive'].some(kind=>event.key.startsWith(hidePrefix(kind)))){
        if(event.key===null){hiddenRows.clear();hiddenArchives.clear()}
        else for(const [kind,items] of [['row',hiddenRows],['archive',hiddenArchives]]){
          const prefix=hidePrefix(kind);
          if(event.key.startsWith(prefix)){const id=event.key.slice(prefix.length);if(event.newValue==='1')items.add(id);else items.delete(id);}
        }
        closeMenu();rebuild();
      }
      if(event.key===null||event.key==='qingjian.board.pin.'+scope){
        pinned=storageGet('qingjian.board.pin.'+scope)==='1';syncPin();changeReading(pinned);
      }
    });
    window.addEventListener('qingjian-member-names',()=>{if(ctx)for(const row of rows.values())updateRow(row,row.msg)});
    function setContext(next) {
      const key=next?.account&&next?.group?JSON.stringify([String(next.account),String(next.group)]):'';
      if(key===scope&&(!next||next.session===session)){ctx=key?next:null;return}
      closeMenu();cancelPress();suppressTap=null;clearTimeout(toastTimer);toast.hidden=true;toast.replaceChildren();
      closeArchive();
      cancelAnimationFrame(historyFrame);historyFrame=0;firstRow=0;
      const same=scope===key;
      if(!same) {
        pinned=false;syncPin();changeReading(false);
        opened=false;follow=true;seenRead.clear();archives.clear();hiddenRows.clear();hiddenArchives.clear();source=null;
        for(const row of rows.values())nearby.unobserve(row.node);
        rows.clear();nearRows.clear();log.replaceChildren();launch.replaceChildren();index.replaceChildren();
      } else {
        source=null;
        for(const row of rows.values()){row.full=false;row.body.replaceChildren(make('div','qcb-summary',row.msg.text||'消息'));}
      }
      ctx=key?next:null;session=next?.session??null;scope=key;events={};
      readPrefix='qingjian.board.read.'+scope+'.';
      drag=null;shell.hidden=!ctx;folder.dataset.scope=scope;
      if(ctx){
        if(!same){
          restoreView();pinned=storageGet('qingjian.board.pin.'+scope)==='1';syncPin();
          if(pinned)changeReading(true);
        }
        measure();syncBadge();
      }
    }
    function prependOlder(count) {
      if(!ctx||!source||!firstRow)return;
      const fragment=document.createDocumentFragment();
      while(firstRow>0 && fragment.childElementCount<count){
        const msg=source[--firstRow];
        if(msg?.id==null)continue;
        const id=String(msg.id);
        if(rows.has(id)||removed('row',id))continue;
        const row=makeRow(msg);updateRow(row,msg);rows.set(id,row);fragment.prepend(row.node);
      }
      if(!fragment.childElementCount)return;
      const distanceFromBottom=follow?0:log.scrollHeight-log.scrollTop;
      log.prepend(fragment);
      log.scrollTop=log.scrollHeight-distanceFromBottom;
    }
    function scheduleOlder() {
      if(historyFrame||!ctx||!source||!reading||!firstRow)return;
      historyFrame=requestAnimationFrame(()=>{
        historyFrame=0;
        // Mount older messages only when the reader approaches the top of this page.
        // Appending at the bottom or pinning the board keeps the current window small.
        if(!reading||!log.clientHeight||log.scrollTop>log.clientHeight*.65)return;
        prependOlder(historyBatch);scheduleOlder();
      });
    }
    function update(messages,opts={},force=false) {
      if(!ctx)return;
      events=opts;
      const previous=source;
      if(previous===messages&&!force)return;
      // The message store preserves existing objects on ordinary appends. A replacement
      // anywhere in the list, including richer history for an old ID, must reconcile.
      const append=previous?.length>0 && !force && previous.length<=messages.length &&
        previous.every((message,i)=>message===messages[i]);
      if(!previous?.length)firstRow=Math.max(0,messages.length-historyBatch);
      else if(!append && firstRow){
        const anchor=previous[firstRow]?.id;
        const index=messages.findIndex(message=>message?.id!=null&&message.id===anchor);
        firstRow=index>=0?index:Math.max(0,messages.length-Math.max(historyBatch,previous.length-firstRow));
      }
      source=messages;
      const keptRows=append?null:new Set(),keptFiles=append?null:new Set(),hasTail=follow||!opened;
      const tail=document.createDocumentFragment();
      let next=append?null:log.firstElementChild, newArchive=false;
      for(let i=append?previous.length:0;i<messages.length;i++){
        const msg=messages[i];
        if(msg?.id==null)continue;
        const id=String(msg.id);
        if(i>=firstRow&&!removed('row',id)){
          keptRows?.add(id);
          let row=rows.get(id);
          if(!row){row=makeRow(msg);rows.set(id,row)}
          if(row.msg!==msg)updateRow(row,msg);
          if(next){
            if(row.node!==next)log.insertBefore(row.node,next);
            next=row.node.nextElementSibling;
          }else tail.append(row.node);
        }
        let ordinal=0;
        for(const part of msg.parts||[]){
          if(part.type!=='forward')continue;
          const key=id+':'+(ordinal++);
          if(removed('archive',key))continue;
          keptFiles?.add(key);
          let entry=archives.get(key);
          if(!entry){entry={key};archives.set(key,entry);newArchive=true}
          entry.msg=msg;entry.part=part;entry.title=part.title||'合并转发';
        }
      }
      if(tail.childElementCount)log.append(tail);
      if(!append){
        for(const [id,row] of rows)if(!keptRows.has(id)){nearby.unobserve(row.node);nearRows.delete(row);row.node.remove();rows.delete(id)}
        for(const key of archives.keys())if(!keptFiles.has(key))archives.delete(key);
        if(menuOwner&&((menuOwner.row&&(menuOwner.stage?!messages.some(msg=>msg?.id!=null&&String(msg.id)===String(menuOwner.row.msg.id)):!keptRows.has(String(menuOwner.row.msg.id))))||(menuOwner.record&&!keptFiles.has(menuOwner.record.key))))closeMenu();
      }
      if(firstRow && rows.size<historyBatch)prependOlder(historyBatch-rows.size);
      if(!append||newArchive){if(folder.open)listFolder();else syncBadge()}
      if(hasTail){follow=true;scrollEnd()}
      if(reading){hydrateVisible();scheduleOlder()}
    }
    const api={setContext,update,openArchive,openMessageMenu,archiveButton:vault,isReading:()=>reading,covers};
    syncPin();changeReading(false);mounted.set(chat,api);return api;
  }
  window.qingjianContextBoard={attach};
})();