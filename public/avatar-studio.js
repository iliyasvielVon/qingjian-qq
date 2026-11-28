(() => {
  'use strict';
  const reconstructions = {};
  let current = null;

  function dismiss() {
    const s=current;
    if (!s) return;
    current=null;
    s.pending?.abort(); s.viewport?.dispose(); s.model?.dispose?.(); s.source=null; s.model=null;
    if (s.shell.open) s.shell.close();
    s.shell.remove();
  }
  function notice(s,value) { s.status.textContent=value; }
  function imagePreview(cv, image) {
    const w=image.naturalWidth || image.width, h=image.naturalHeight || image.height;
    if (!w || !h) throw Error('立绘尚未加载。');
    cv.width=200; cv.height=230;
    const scale=Math.min(cv.width/w,cv.height/h);
    cv.getContext('2d').drawImage(image,(cv.width-w*scale)/2,(cv.height-h*scale)/2,w*scale,h*scale);
  }
  function create(inline) {
    const shell=document.createElement(inline?'section':'dialog');
    shell.className='av-shell'+(inline?' av-inline':'');
    shell.setAttribute('aria-label','角色模型');
    shell.innerHTML=`<header class="av-header"><div class="av-heading"><span class="av-brand">青笺</span><h2>角色模型</h2></div>
      <button type="button" class="av-close" aria-label="关闭模型窗口">×</button></header>
      <div class="av-layout"><section class="av-canvas-wrap" aria-label="三维视图">
        <canvas class="av-render" tabindex="0" aria-label="拖动旋转模型，滚轮缩放。也可使用左右方向键和加减键"></canvas>
        <div class="av-message" role="status" aria-live="polite"></div>
        <div class="av-tools"><div class="av-angles" role="group" aria-label="选择角度">
          <button type="button" data-angle="0">正面</button><button type="button" data-angle="1.5707963">侧面</button><button type="button" data-angle="3.1415927">背面</button></div>
          <div class="av-zoom" role="group" aria-label="缩放"><button type="button" data-zoom=".82" aria-label="放大模型">＋</button><button type="button" data-zoom="1.22" aria-label="缩小模型">−</button></div></div>
      </section>
      <aside class="av-side"><div class="av-id"><h3></h3><p class="av-kind"></p></div>
        <figure class="av-source"><canvas role="img" aria-label="角色原立绘"></canvas><figcaption>参考立绘</figcaption></figure>
        <div class="av-filepick" hidden><label>选取立绘<input type="file" accept="image/png,image/jpeg,image/webp"></label></div>
        <div class="av-mode" hidden><label>建模方式<select></select></label></div>
        <div class="av-actions"><button type="button" class="av-turn" aria-pressed="false">自动旋转</button>
          <button type="button" class="av-export">导出 GLB</button></div>
      </aside></div>`;
    if(inline) document.getElementById('avatar-page').append(shell);
    else document.body.append(shell);
    const q=selector=>shell.querySelector(selector);
    const s={shell,inline,canvas:q('.av-render'),status:q('.av-message'),q,model:null,viewport:null,source:null,
      generation:0,turning:false,exporting:false,sampleTurn:0};
    current=s;
    const ui=action=>{ if(current===s && s.model && s.viewport)action(); };
    function setTurn(value) { s.turning=value; q('.av-turn').setAttribute('aria-pressed',String(value)); s.viewport?.turn(value); }
    for (const b of shell.querySelectorAll('[data-angle]')) b.onclick=()=>ui(()=>{setTurn(false);s.viewport.angle(Number(b.dataset.angle));});
    for (const b of shell.querySelectorAll('[data-zoom]')) b.onclick=()=>ui(()=>s.viewport.zoom(Number(b.dataset.zoom)));
    q('.av-turn').onclick=()=>ui(()=>setTurn(!s.turning));
    q('.av-mode select').onchange=e=>load(s,s.source,e.target.value);
    q('.av-export').onclick=async()=>{
      if (!s.model || s.exporting) return;
      const model=s.model,id=s.generation; s.exporting=true; buttons(s);
      try {
        const lib=await import('./avatar-viewer.js'), bytes=await lib.toGLB(model);
        if (current!==s || s.generation!==id) return;
        const url=URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'}));
        const a=document.createElement('a'); a.href=url;
        a.download=(String(s.source.name).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'').slice(0,50)||'青笺角色')+'.glb';
        a.click(); setTimeout(()=>URL.revokeObjectURL(url),15000);
      } catch { if(current===s && s.generation===id) notice(s,'模型导出失败，请再试一次。'); }
      finally { if(current===s && s.generation===id){ s.exporting=false;buttons(s); } }
    };
    if (inline) {
      q('.av-close').remove(); q('.av-filepick').hidden=false;
      const picker=q('input[type=file]');
      picker.onchange=async()=>{
        const file=picker.files[0]; picker.value='';
        if(!file) return;
        if(!['image/png','image/jpeg','image/webp'].includes(file.type) || !file.size || file.size>8*1024*1024){
          notice(s,'请选择 8 MiB 以内的 PNG、JPEG 或 WebP 立绘。'); return;
        }
        const order=++s.sampleTurn, url=URL.createObjectURL(file);
        try {
          const image=new Image(); image.src=url; await image.decode();
          if(image.naturalWidth*image.naturalHeight>32*1024*1024) throw Error();
          if(current===s && order===s.sampleTurn) setSource(s,{image,preset:'custom',name:file.name.replace(/\.[^.]+$/,'')});
        } catch { if(current===s && order===s.sampleTurn) notice(s,'这张图片无法读取，或尺寸超过 3200 万像素。'); }
        finally { URL.revokeObjectURL(url); }
      };
    } else {
      q('.av-close').onclick=dismiss;
      shell.addEventListener('click',e=>{ if(e.target===shell)dismiss(); });
      shell.addEventListener('close',()=>{if(current===s)dismiss();});
      shell.showModal();
    }
    return s;
  }
  function buttons(s) {
    for(const b of s.shell.querySelectorAll('.av-tools button,.av-turn')) b.disabled=!s.model || !s.viewport;
    s.q('.av-export').disabled=!s.model || s.exporting;
    s.q('.av-export').textContent=s.exporting?'正在导出…':'导出 GLB';
  }
  async function load(s,source,mode) {
    const seq=++s.generation, valid=()=>current===s && seq===s.generation;
    s.pending?.abort(); const controller=new AbortController(); s.pending=controller;
    s.viewport?.setModel(null); s.model?.dispose?.(); s.model=null;
    s.exporting=false; s.turning=false; s.viewport?.turn(false); s.q('.av-turn').setAttribute('aria-pressed','false');
    buttons(s);
    s.q('.av-kind').textContent=mode==='neural'?'单图 AI 重建':'立绘参数建模';
    notice(s,mode==='neural'?'正在载入 AI 重建模型…':'正在依据立绘生成角色…');
    let pendingModel=null;
    try {
      const lib=await import('./avatar-viewer.js'); if(!valid())return;
      // Keep export usable on machines without a WebGL 2 context.
      pendingModel=await lib.makeModel(source,mode==='neural'?reconstructions[source.preset]:null, controller.signal);
      if(!valid()) {pendingModel.dispose?.();return;}
      s.model=pendingModel; pendingModel=null;
      if(!s.viewport) s.viewport=lib.createViewport(s.canvas,()=>{
        if(current!==s) return;
        s.viewport?.dispose(); s.viewport=null;
        const next=s.canvas.cloneNode(false);s.canvas.replaceWith(next);s.canvas=next; buttons(s);
        showError(s,'图形上下文已断开。模型仍可导出。',()=>load(s,source,mode));
      });
      s.viewport.setModel(s.model); notice(s,''); buttons(s);
    } catch(error) {
      pendingModel?.dispose?.(); if(!valid())return;
      buttons(s);
      showError(s,s.model?'当前设备无法预览 3D，仍可导出模型。':error.message || '模型加载失败。',()=>load(s,source,mode));
    }
  }
  function showError(s,text,retry) {
    notice(s,text); const b=document.createElement('button');b.type='button';b.textContent='重试';b.onclick=retry;s.status.append(' ',b);
  }
  function setSource(s,source) {
    s.source=source;
    s.q('.av-id h3').textContent=source.name||'自选角色';
    s.shell.dataset.preset=source.preset;
    imagePreview(s.q('.av-source canvas'),source.image);
    const select=s.q('.av-mode select'), neural=Object.hasOwn(reconstructions,source.preset);
    select.replaceChildren();
    if(neural)select.add(new Option('AI 重建','neural'));
    select.add(new Option('立绘参数建模','portrait'));s.q('.av-mode').hidden=!neural;
    load(s,source,select.value);
  }
  function open(source) {
    dismiss();
    if(!source?.image)throw Error('请先加载成员立绘。');
    const s=create(false);setSource(s,source);
  }
  window.QQAvatarStudio={open,close:dismiss};
  if (document.getElementById('avatar-page')) {
    const studio = create(true);
    buttons(studio);
    notice(studio, '请选择一张本地立绘。');
  }
})();
