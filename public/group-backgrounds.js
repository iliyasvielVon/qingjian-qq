(() => {
  'use strict';
  const chat = document.querySelector('main.chat');
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'group-scene-trigger';
  trigger.title = '群聊背景';
  trigger.setAttribute('aria-label', '群聊背景');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', 'group-scene-dialog');
  trigger.hidden = true;
  trigger.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.4"/><path d="m4 17 5-5 4 3 3-4 5 6"/></svg><span>群聊背景</span>';
  chat.querySelector('.chat-head').append(trigger);

  const dialog = document.createElement('dialog');
  dialog.id = 'group-scene-dialog';
  dialog.className = 'group-scene-dialog';
  dialog.setAttribute('aria-labelledby', 'group-scene-heading');
  dialog.innerHTML = `
    <header><div><h2 id="group-scene-heading">群聊背景</h2><p class="scene-group-name"></p></div>
      <button type="button" class="icon-button scene-close" aria-label="关闭"><svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg></button></header>
    <div class="scene-actions"><button type="button" class="scene-upload">上传图片</button>
      <button type="button" data-scene="default">恢复默认</button></div>
    <input class="scene-input" type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden>
    <p class="scene-status" role="status" aria-live="polite"></p>`;
  document.body.append(dialog);
  const picker = dialog.querySelector('.scene-input');
  const status = dialog.querySelector('.scene-status');
  const upload = dialog.querySelector('.scene-upload');
  const choices = [...dialog.querySelectorAll('[data-scene]')];
  const localScenes = new Map();
  const writes = new Map();
  const maxUpload = 2 * 1024 * 1024;
  let current = null;
  let layer = null;
  let layerObjectUrl = '';

  function updateDialog(ctx) {
    if (current !== ctx) return;
    dialog.querySelector('.scene-group-name').textContent = document.getElementById('conversation-title').textContent;
    const blocked = ctx.busy || (ctx.remote && !ctx.session);
    for (const button of choices) {
      button.disabled = blocked;
      button.setAttribute('aria-pressed', String(button.dataset.scene === ctx.choice));
    }
    upload.disabled = blocked;
    upload.textContent = ctx.choice === 'custom' ? '更换自定义图片' : '上传图片';
    status.textContent = ctx.message || (!ctx.remote ? '自定义图片仅在本页打开期间保留。' : '');
  }
  function clearLayer() {
    layer?.remove();
    layer = null;
    if (layerObjectUrl) URL.revokeObjectURL(layerObjectUrl);
    layerObjectUrl = '';
    chat.classList.remove('has-group-background');
  }

  function endpoint(ctx) { return '/api/group-background/' + encodeURIComponent(ctx.group); }
  async function request(ctx, path, options = {}) {
    const headers = new Headers(options.headers);
    headers.set('X-Qingjian-Session', ctx.session);
    const timeout = AbortSignal.timeout(20000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const response = await fetch(path, {...options, signal, headers, credentials:'same-origin', cache:'no-store', redirect:'error'});
    if (!response.ok) throw new Error('背景请求失败（' + response.status + '），请重试。');
    return response;
  }

  async function showScene(ctx, setting) {
    const choice = setting.choice;
    let src = '', owned = '';
    ctx.choice = choice;
    try {
      if (choice === 'custom') {
        let blob = setting.blob;
        if (ctx.session) {
          const url = new URL(setting.url, location.href);
          if (url.origin !== location.origin || url.pathname !== endpoint(ctx) + '/image') throw new Error();
          const response = await request(ctx, url, {signal:ctx.readSignal.signal});
          blob = await response.blob();
          if (blob.type !== 'image/webp' || blob.size > maxUpload) throw new Error();
        }
        if (current !== ctx) return;
        owned = URL.createObjectURL(blob);
        src = owned;
      } else if (choice !== 'default') throw new Error();

      if (current !== ctx) return;
      if (!src) { clearLayer(); return; }
      const image = new Image();
      image.alt = '';
      image.setAttribute('aria-hidden', 'true');
      image.className = 'group-scene-background';
      image.src = src;
      await image.decode();
      if (current !== ctx) return;
      clearLayer();
      chat.prepend(image);
      layer = image;
      layerObjectUrl = owned;
      owned = '';
      chat.classList.add('has-group-background');
    } catch {
      if (current === ctx) {
        clearLayer();
        ctx.message = '背景图暂时无法加载，已显示默认背景。';
        ctx.failed = true;
      }
    } finally {
      if (owned) URL.revokeObjectURL(owned);
    }
  }

  function localSetting(ctx) {
    const setting = localScenes.get(ctx.key);
    if (setting) return setting;
    return {choice:'default'};
  }
  async function load(ctx) {
    ctx.busy = true;
    ctx.message = '正在读取背景…';
    ctx.failed = false;
    updateDialog(ctx);
    try {
      // Re-entering this group while a previous save finishes must read its committed choice.
      await writes.get(ctx.key)?.catch(() => {});
      if (current !== ctx) return;
      const setting = ctx.session
        ? await (await request(ctx, endpoint(ctx), {signal:ctx.readSignal.signal})).json()
        : localSetting(ctx);
      if (current !== ctx) return;
      ctx.message = '';
      await showScene(ctx, setting);
    } catch {
      if (current === ctx) { ctx.message = '暂时无法读取本群背景，请重新打开面板重试。'; ctx.failed = true; }
    } finally {
      if (current === ctx) { ctx.busy = false; updateDialog(ctx); }
    }
  }
  function setChat(scope, groupId, session = '', storage = session ? 'server' : 'local') {
    const group = groupId == null ? '' : String(groupId).replace(/^g:/, '');
    const remote = storage === 'server';
    session = session || '';
    const sameGroup = current && current.scope === scope && current.group === group && current.remote === remote;
    if (sameGroup && current.session === session) return;
    if (!current && (!scope || !group)) return;
    const previousChoice = sameGroup ? current.choice : 'default';
    current?.readSignal.abort();
    current = null;
    if (!sameGroup) {
      if (dialog.open) dialog.close();
      clearLayer();
    }
    trigger.hidden = !scope || !group;
    if (trigger.hidden) return;
    current = {scope, group, session, remote, key:'qingjian.group-scene.' + JSON.stringify([scope, group]),
      choice:previousChoice, busy:false, failed:false, message:'', readSignal:new AbortController()};
    if (remote && !session) {
      current.message = '正在等待 QQ 重连，连接恢复后可以更换背景。';
      updateDialog(current);
    } else { load(current); }
  }

  async function encodeImage(file) {
    if (file.size > 24 * 1024 * 1024) throw new Error('请选择小于 24 MB 的图片。');
    if (!/^image\/(jpeg|png|webp|avif)$/i.test(file.type)) throw new Error('请选择 JPG、PNG、WebP 或 AVIF 图片。');
    const src = URL.createObjectURL(file);
    const image = new Image();
    const canvas = document.createElement('canvas');
    try {
      image.src = src;
      try { await image.decode(); } catch { throw new Error('这张图片无法解码，请换一张。'); }
      let scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
      for (let attempt = 0; attempt < 3; attempt++) {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d', {alpha:false});
        context.fillStyle = '#f8f7f1';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.87));
        if (blob?.type !== 'image/webp') throw new Error('当前浏览器无法导出 WebP 图片。');
        if (blob.size <= maxUpload) return blob;
        scale *= 0.72;
      }
      throw new Error('压缩后的图片仍然过大，请选择小一些的图片。');
    } finally {
      URL.revokeObjectURL(src);
      canvas.width = canvas.height = 1;
    }
  }

  async function save(choice, file) {
    const ctx = current;
    if (!ctx || ctx.busy || (ctx.remote && !ctx.session)) return;
    ctx.busy = true;
    ctx.failed = false;
    ctx.message = file ? '正在处理图片…' : '正在应用背景…';
    updateDialog(ctx);
    try {
      const blob = file ? await encodeImage(file) : null;
      if (current !== ctx) return;
      let setting = {choice, blob};
      let message = '已应用到当前群聊。';
      if (ctx.session) {
        const options = blob ? {method:'PUT', headers:{'Content-Type':'image/webp'}, body:blob}
          : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({choice})};
        const write = request(ctx, endpoint(ctx), options).then(response => response.json());
        writes.set(ctx.key, write);
        try { setting = await write; }
        finally { if (writes.get(ctx.key) === write) writes.delete(ctx.key); }
      } else {
        localScenes.set(ctx.key, setting);
        if (blob) message = '已应用，自定义图片将在关闭或刷新本页后清除。';
      }
      if (current !== ctx) return;
      ctx.message = message;
      await showScene(ctx, setting);
    } catch (error) {
      if (current === ctx) {
        ctx.message = error instanceof TypeError ? '背景连接暂时不可用，请重试。' : error.message || '未能保存背景，请重试。';
        ctx.failed = true;
      }
    } finally {
      if (current === ctx) { ctx.busy = false; updateDialog(ctx); }
    }
  }

  trigger.addEventListener('click', () => {
    if (!current || dialog.open) return;
    updateDialog(current);
    dialog.showModal();
    if (current.failed && !current.busy) load(current);
  });
  dialog.querySelector('.scene-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) {
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dialog.close();
  } });
  choices.forEach(button => button.addEventListener('click', () => save(button.dataset.scene)));
  let fileTarget = null;
  upload.addEventListener('click', () => { fileTarget = current; picker.value = ''; picker.click(); });
  picker.addEventListener('change', () => {
    if (fileTarget === current && current && picker.files[0]) save('custom', picker.files[0]);
    fileTarget = null;
    picker.value = '';
  });

  window.groupBackgrounds = {setChat};
})();
