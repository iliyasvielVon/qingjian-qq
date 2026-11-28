(() => {
  'use strict';
  const id = key => document.getElementById(key);
  const limits = {image:30, video:32, record:20, file:32};
  const types = {image:'image/png,image/jpeg,image/gif,image/webp,image/bmp', video:'video/mp4,video/quicktime,.mp4,.mov',
    record:'audio/*,.silk,.amr,.wav,.mp3,.m4a,.ogg,.flac,.aac',file:''};
  const labels = {image:'图片',video:'视频',record:'语音',file:'文件'};
  const mib = 1024 * 1024;
  function attach(draft, current, available, changed) {
    const states = new WeakMap(), picker = id('compose-file'), menu = id('compose-menu');
    const toggle = id('compose-more'), strip = id('compose-items'), form = id('composer');
    let intent = null, visible = null;
    function state(chat) {
      if (!states.has(chat)) states.set(chat,{text:chat.draft || '', tokens:[], reply:null, files:[]});
      return states.get(chat);
    }
    // Preserve the native textarea's cursor, IME and undo. Editing through a QQ token turns it back into plain text.
    function reconcile(s,text) {
      if (s.text === text) return;
      const old = s.text;
      let left=0, tail=0;
      while (left < old.length && left < text.length && old[left] === text[left]) left++;
      while (tail < old.length-left && tail < text.length-left && old[old.length-1-tail] === text[text.length-1-tail]) tail++;
      const shift = text.length-old.length, end=old.length-tail;
      s.tokens=s.tokens.filter(t=>{
        if(t.end<=left)return true;
        if(t.start<end)return false;
        t.start+=shift;t.end+=shift;return true;
      });
      s.text=text;
    }
    function showMenu(open) {
      menu.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
    }
    function notify(chat,msg) { chat.notice=msg;changed(); }
    function render(chat) {
      if(recording && (chat!==recording.chat || !available(chat) || chat?.sending))finishRecording(false);
      visible=chat;
      strip.replaceChildren();showMenu(false);
      toggle.hidden=!chat || !available(chat);
      for (const button of id('emoji-panel').querySelectorAll('[data-face],[data-native]')) button.hidden=toggle.hidden;
      if (!chat) {strip.hidden=true;return;}
      const s=state(chat);
      function chip(text,remove) {
        const item=document.createElement('span');item.className='compose-chip';
        const label=document.createElement('span');label.textContent=text;label.title=text;
        const close=document.createElement('button');close.type='button';close.textContent='×';
        close.setAttribute('aria-label','移除'+text);close.disabled=Boolean(chat.sending);
        close.addEventListener('click',()=>{if(current()!==chat || chat.sending)return;remove();render(chat);changed();draft.focus();});
        item.append(label,close);strip.append(item);
      }
      if(s.reply)chip('回复 '+s.reply.senderName+' · '+s.reply.text,()=>{s.reply=null;});
      for(const item of s.files)chip(labels[item.kind]+' · '+item.file.name,()=>{s.files=s.files.filter(f=>f!==item);});
      strip.hidden=!strip.childElementCount;
    }
    function sync(chat) {
      if(chat!==visible || toggle.hidden===Boolean(chat && available(chat))) render(chat);
      toggle.disabled=Boolean(chat?.sending);
      if(chat)reconcile(state(chat),draft.value);
    }
    function insertToken(chat,display,part) {
      if(!chat || chat!==current() || !available(chat) || chat.sending)return;
      const s=state(chat),start=draft.selectionStart;
      reconcile(s,draft.value);
      draft.setRangeText(display,start,draft.selectionEnd,'end');
      reconcile(s,draft.value);
      s.tokens=s.tokens.filter(t=>t.end<=start || t.start>=start+display.length);
      s.tokens.push({start,end:start+display.length,part});
      draft.dispatchEvent(new Event('input',{bubbles:true}));draft.focus();
    }
    function mention(chat,uid,name) {
      if(!/^[1-9]\d{0,15}$/.test(String(uid)) || chat?.type!=='group')return;
      insertToken(chat,'@'+(name||uid)+' ',{type:'at',data:{qq:String(uid)}});
    }
    function reply(chat,msg) {
      if(chat!==current() || !available(chat) || chat.sending || !msg || msg.chatId!==chat.id)return;
      const s=state(chat);
      if(s.files.some(f=>f.kind!=='image')){notify(chat,'语音、视频和文件需单独发送。');return;}
      s.reply=msg;render(chat);changed();draft.focus();
    }
    function add(chat,files,choice) {
      if(!chat || chat!==current() || !available(chat) || chat.sending || !files.length)return;
      const s=state(chat), items=Array.from(files,file=>{
        const kind=choice || (/^image\/(png|jpeg|gif|webp|bmp)$/i.test(file.type)?'image':'file');
        return {file,kind};
      });
      const all=[...s.files,...items];
      const bad=items.find(({file,kind})=>!file.size || file.size>limits[kind]*mib);
      if(bad){notify(chat,labels[bad.kind]+'须非空且不超过 '+limits[bad.kind]+' MiB。');return;}
      if(all.length>8 || all.reduce((sum,i)=>sum+i.file.size,0)>32*mib){notify(chat,'每条最多 8 个附件，总计最多 32 MiB。');return;}
      if(all.some(i=>i.kind!=='image') && (all.length!==1 || draft.value.trim() || s.reply)) {
        notify(chat,'语音、视频和文件需单独发送，请先发出或移除其他内容。');return;
      }
      chat.notice='';s.files=all;render(chat);changed();draft.focus();
    }
    let recording=null;
    const recordBtn=id('compose-record'),recPanel=id('compose-recorder');
    function release(rec){
      clearInterval(rec.clock);
      rec.stream?.getTracks().forEach(track=>track.stop());
      if(recording===rec){recording=null;recPanel.hidden=true;}
    }
    function finishRecording(keep){
      const rec=recording;if(!rec)return;
      rec.keep=keep;
      if(rec.recorder?.state==='recording'){rec.recorder.stop();return;}
      release(rec);
    }
    recordBtn.hidden=!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder!=='function';
    recordBtn.addEventListener('click',async()=>{
      const chat=current();if(recording || !chat || !available(chat) || chat.sending)return;
      showMenu(false);
      if(draft.value.trim() || state(chat).files.length || state(chat).reply){notify(chat,'语音需单独发送。');return;}
      const rec=recording={chat,keep:false,stream:null,recorder:null,clock:0};
      const label=recPanel.querySelector('span');label.textContent='等待麦克风权限…';recPanel.hidden=false;
      try{
        const stream=await navigator.mediaDevices.getUserMedia({audio:true});
        if(recording!==rec || current()!==chat){stream.getTracks().forEach(t=>t.stop());return;}
        rec.stream=stream;
        const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(m=>MediaRecorder.isTypeSupported(m));
        const recorder=rec.recorder=new MediaRecorder(stream,mime?{mimeType:mime}:{}),chunks=[];
        const start=Date.now();let bytes=0;
        recorder.ondataavailable=e=>{if(e.data.size){chunks.push(e.data);bytes+=e.data.size;}if(bytes>limits.record*mib&&recorder.state==='recording')finishRecording(false);};
        recorder.onerror=()=>{finishRecording(false);if(current()===chat)notify(chat,'麦克风录音失败。');};
        recorder.onstop=()=>{
          const retain=rec.keep&&recording===rec&&current()===chat&&chunks.length;
          const type=recorder.mimeType||'audio/webm';
          release(rec);
          if(retain)add(chat,[new File(chunks,'语音-'+Date.now()+(/ogg/.test(type)?'.ogg':/mp4/.test(type)?'.m4a':'.webm'),{type})],'record');
        };
        recorder.start(1000);label.textContent='录音中 0:00';
        rec.clock=setInterval(()=>{
          const seconds=Math.floor((Date.now()-start)/1000);
          label.textContent='录音中 '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
          if(seconds>=60)finishRecording(true);
        },250);
      }catch{release(rec);if(current()===chat)notify(chat,'未能使用麦克风，可以选择已有的语音文件。');}
    });
    id('compose-record-stop').addEventListener('click',()=>finishRecording(true));
    id('compose-record-cancel').addEventListener('click',()=>finishRecording(false));
    window.addEventListener('pagehide',()=>finishRecording(false));
    toggle.addEventListener('click',()=>showMenu(menu.hidden));
    document.addEventListener('pointerdown',e=>{if(!toggle.parentElement.contains(e.target))showMenu(false);});
    menu.parentElement.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){showMenu(false);toggle.focus();}});
    menu.addEventListener('click',e=>{
      const button=e.target.closest('[data-kind]'),chat=current();if(!button||!chat)return;
      const kind=button.dataset.kind;intent={chat,kind};picker.multiple=kind==='image';picker.accept=types[kind];
      picker.value='';showMenu(false);picker.click();
    });
    picker.addEventListener('change',()=>{if(intent)add(intent.chat,picker.files,intent.kind);intent=null;picker.value='';});
    form.addEventListener('dragover',e=>{if(current()&&available(current())&&e.dataTransfer.types.includes('Files'))e.preventDefault();});
    form.addEventListener('drop',e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();add(current(),e.dataTransfer.files);});
    draft.addEventListener('paste',e=>{if(e.clipboardData?.files.length&&current()&&available(current())){e.preventDefault();add(current(),e.clipboardData.files);}});
    id('emoji-panel').addEventListener('click',e=>{
      const b=e.target.closest('[data-face],[data-native]');if(!b)return;
      const part=b.dataset.native?{type:b.dataset.native,data:{}}:{type:'face',data:{id:b.dataset.face}};
      insertToken(current(),'['+b.textContent+']',part);
      id('emoji-panel').hidden=true;id('emoji-button').setAttribute('aria-expanded','false');
    });
    function snapshot(chat,text) {
      const s=state(chat);reconcile(s,text);
      if(s.files.some(i=>i.kind!=='image') && (s.reply || text.trim()))throw Error('语音、视频和文件需单独发送。');
      const parts=[],addText=v=>{if(v)parts.push({type:'text',data:{text:v}});};
      if(s.reply)parts.push({type:'reply',data:{id:String(s.reply.id)}});
      let at=0;
      for(const t of [...s.tokens].sort((a,b)=>a.start-b.start)) {
        addText(text.slice(at,t.start));parts.push(t.part);at=t.end;
      }
      if(text.trim() || !s.files.length)addText(text.slice(at));
      const files=s.files.slice();
      return {parts,files,reply:s.reply,text,display:[text,...files.map(i=>'['+labels[i.kind]+'] '+i.file.name)].filter(Boolean).join(' ')};
    }
    async function wire(snapshot,chat,bridge,progress) {
      const parts=snapshot.parts.slice(),session=bridge.session;
      const staged=[];
      try {
        for(const [index,{file,kind}] of snapshot.files.entries()) {
          if(bridge.session!==session || !session?.profile?.qingjian_background_session)throw Error('连接已变化，请重新发送。');
          progress('正在上传 '+(index+1)+'/'+snapshot.files.length+' · '+file.name);
          const data=new FormData();data.set('chat_id',chat.id);data.set('kind',kind);data.set('file',file,file.name);
          const res=await fetch('/api/chat-upload',{method:'POST',body:data,credentials:'same-origin',redirect:'error',
            signal:AbortSignal.timeout(180000),headers:{'X-Qingjian-Session':session.profile.qingjian_background_session}});
          if(!res.ok)throw Error(({403:'当前账号或会话已变化。',413:'附件超过服务端限制。',415:'QQ 不支持这个格式，请用「文件」发送。',429:'附件上传过于频繁。'})[res.status] || '附件上传失败（'+res.status+'）。');
          const {handle}=await res.json();
          if(typeof handle!=='string'||!/^[0-9a-f]{48}$/.test(handle))throw Error('未取得上传凭据，请重新选择附件。');
          staged.push(handle);
          parts.push({type:kind,data:{upload:handle}});
        }
        if(bridge.session!==session)throw Error('QQ 连接已变化，这条消息没有提交。');
      } catch(error) {
        // None of this batch has been submitted to QQ yet. Free any earlier uploads before an explicit retry.
        if(bridge.session===session)await Promise.allSettled(staged.map(handle=>
          fetch('/api/chat-upload/'+handle,{method:'DELETE',credentials:'same-origin',redirect:'error',
            signal:AbortSignal.timeout(2500),headers:{'X-Qingjian-Session':session.profile.qingjian_background_session}})));
        throw error;
      }
      return parts;
    }
    function sent(chat,snap) {
      const s=state(chat);
      s.files=s.files.filter(f=>!snap.files.includes(f));
      if(s.reply===snap.reply)s.reply=null;
      if(chat.draft===snap.text){chat.draft='';s.text='';s.tokens=[];if(chat===current())draft.value='';}
      if(chat===current())render(chat);
    }
    return {sync,refresh:render,snapshot,wire,sent,reply,mention,hasFiles:chat=>Boolean(chat&&state(chat).files.length)};
  }
  window.QQComposer={attach};
})();
