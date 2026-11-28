(() => {
  'use strict';

  const imageLimit = 2 * 1024 * 1024;
  const writes = new Map();
  let current = null, speaker = null, fileTarget = null;
  let modelRequest = null, modelOwner = null;

  const dialog = document.createElement('dialog');
  dialog.id = 'vn-portraits-dialog';
  dialog.className = 'vn-portraits-dialog';
  dialog.setAttribute('aria-labelledby', 'vn-portraits-title');
  dialog.innerHTML = `
    <header><h2 id="vn-portraits-title">成员立绘</h2>
      <button type="button" class="icon-button vp-close" aria-label="关闭"><svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg></button></header>
    <label class="vp-member-label" for="vp-member">群成员</label>
    <select id="vp-member"></select>
    <div class="vp-editor">
      <figure class="vp-preview"><img alt="所选成员的立绘"></figure>
      <div class="vp-options">
        <button type="button" class="vp-model">查看 3D 模型</button>
        <button type="button" class="vp-upload">上传自己的立绘</button>
        <button type="button" class="vp-auto">恢复默认</button>
      </div>
    </div>
    <input type="file" accept="image/png,image/webp,image/jpeg,image/avif" hidden>
    <p class="vp-notice" role="status"></p>`;
  document.body.append(dialog);
  const memberSelect = dialog.querySelector('select');
  const preview = dialog.querySelector('.vp-preview img');
  const upload = dialog.querySelector('.vp-upload');
  const automatic = dialog.querySelector('.vp-auto');
  const modelButton = dialog.querySelector('.vp-model');
  const fileInput = dialog.querySelector('input[type="file"]');
  const notice = dialog.querySelector('.vp-notice');
  const validId = id => /^[1-9]\d{0,15}$/.test(String(id));
  const memberInfo = id => current?.members.get(String(id)) || null;
  const memberName = (id, fallback) => memberInfo(id)?.name || current?.observed.get(String(id)) || fallback || String(id || '');
  const byId = (a, b) => a.length - b.length || a.localeCompare(b, 'en');
  const basePath = ctx => '/api/group/' + ctx.group;
  const active = (ctx, turn) => current === ctx && ctx.turn === turn;

  async function request(ctx, path, options = {}, write = false) {
    const timeout = AbortSignal.timeout(20000);
    const headers = new Headers(options.headers);
    headers.set('X-Qingjian-Session', ctx.session);
    const response = await fetch(path, {...options, headers, credentials:'same-origin', cache:'no-store', redirect:'error',
      signal:write ? timeout : AbortSignal.any([ctx.controller.signal, timeout, ...(options.signal ? [options.signal] : [])])});
    if (!response.ok) throw new Error('立绘请求失败（' + response.status + '）');
    return response;
  }

  const painted = new WeakMap();
  const prepared = new WeakMap();
  const observedSprites = new WeakSet();
  const maxCustom = 4;

  async function decoded(src) {
    const image = new Image();
    image.alt = ''; image.draggable = false; image.decoding = 'async';
    image.src = src;
    await image.decode();
    return image;
  }
  function defaultPortrait(target) {
    const {ctx, id} = target;
    const name = memberName(id, '群成员');
    if (!ctx.badges) ctx.badges = new Map();
    const cached = ctx.badges.get(id);
    if (cached?.name === name) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 440;
    const g = canvas.getContext('2d');
    const hue = [...id].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 360, 0);
    g.fillStyle = 'hsl(' + hue + ' 26% 42%)';
    g.beginPath(); g.arc(160, 102, 72, 0, 2 * Math.PI); g.fill();
    g.beginPath(); g.roundRect(22, 193, 276, 265, [125, 125, 16, 16]); g.fill();
    g.fillStyle = '#fff'; g.font = '52px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(Array.from(name)[0] || '群', 160, 103);
    const src = canvas.toDataURL();
    const entry = {name};
    entry.work = decoded(src).then(image => (entry.asset = {src, image}));
    if (ctx.badges.size >= 12) ctx.badges.delete(ctx.badges.keys().next().value);
    ctx.badges.set(id, entry);
    return entry;
  }
  function clearImage(img) {
    if (!img) return;
    painted.delete(img);
    delete img.dataset.vpPending;
    delete img.dataset.vpVariant;
    delete img.dataset.motionAtlas;
    delete img.dataset.motionRig;
    delete img.dataset.vpPreset;
    delete img.dataset.vpTarget;
    img.removeAttribute('src');
  }
  function dropUrl(ctx, id) {
    const entry = ctx.images.get(id);
    if (!entry) return;
    ctx.images.delete(id);
    ctx.overlays.delete(id);
    entry.controller.abort();
    if (entry.asset) URL.revokeObjectURL(entry.asset.src);
  }
  function customEntry(ctx, id, rawUrl, priority) {
    const uri = new URL(rawUrl, location.href);
    if (uri.origin !== location.origin || uri.pathname !== basePath(ctx) + '/portraits/' + id + '/image') throw Error('无效的立绘地址');
    let entry = ctx.images.get(id);
    if (entry?.source === rawUrl) {
      ctx.images.delete(id);ctx.images.set(id,entry);
      return entry;
    }
    if (!ctx.session) throw Error('未连接');
    dropUrl(ctx,id);
    if (ctx.images.size >= maxCustom) {
      const oldest = [...ctx.images.keys()].find(key => key !== speaker?.id && (!dialog.open || key !== memberSelect.value));
      if (oldest) dropUrl(ctx,oldest);
    }
    const turn = ctx.turn;
    entry = {source:rawUrl, controller:new AbortController()};
    ctx.images.set(id,entry);
    entry.work = (async () => {
      const blob = await (await request(ctx, uri, {priority, signal:entry.controller.signal})).blob();
      if (blob.type !== 'image/webp' || blob.size > imageLimit || !active(ctx,turn) || ctx.images.get(id) !== entry) throw Error();
      const src = URL.createObjectURL(blob);
      try {
        const image = await decoded(src);
        if (!active(ctx,turn) || ctx.images.get(id) !== entry) throw Error();
        return entry.asset = {src, image};
      } catch (error) { URL.revokeObjectURL(src); throw error; }
    })().catch(error => { if (ctx.images.get(id) === entry) dropUrl(ctx,id); throw error; });
    return entry;
  }
  function binding(ctx, id) {
    if (!ctx || !validId(id) || (ctx.session && !ctx.settingsRead)) return null;
    const setting = ctx.settings.get(id);
    const custom = setting?.choice === 'custom';
    const choice = 'default';
    const key = JSON.stringify([ctx.key,ctx.turn,id,custom ? setting.url : choice]);
    return {ctx, id, custom, choice, url:setting?.url, key};
  }
  function actorEntry(target, priority = 'auto') {
    return target.custom ? customEntry(target.ctx,target.id,target.url,priority) : defaultPortrait(target);
  }
  function match(target) { return current === target.ctx && binding(current,target.id)?.key === target.key; }
  function applyAsset(img, target, asset, editor = false) {
    if (img.getAttribute('src') !== asset.src) img.src = asset.src;
    delete img.dataset.vpPending;
  }
  function paint(ctx, id, img) {
    const target = binding(ctx,id);
    if (!target) { clearImage(img); return; }
    if (img.dataset.vpTarget === target.key) return;
    clearImage(img);
    img.dataset.vpTarget = target.key;
    const editor = img === preview;
    const commit = asset => {
      if (!match(target) || img.dataset.vpTarget !== target.key) return;
      applyAsset(img,target,asset,editor);
    };
    let entry;
    try { entry = actorEntry(target); }
    catch { entry = null; }
    if (entry?.asset) { commit(entry.asset); return; }
    img.dataset.vpPending = 'true';
    const work = Promise.resolve(entry?.work).then(asset => {
      if (!asset) throw Error();
      commit(asset);
    }).catch(async () => {
      if (!match(target) || img.dataset.vpTarget !== target.key) return;
      if (target.custom) {
        const idle = defaultPortrait(target);
        try { commit(await idle.work); } catch {}
      }
      // A new presentation or editor visit can retry an unavailable file.
      if (img.dataset.vpTarget === target.key) { delete img.dataset.vpTarget; delete img.dataset.vpPending; }
    });
    painted.set(img,work);
  }
  async function prepareSpeaker(person) {
    const ctx = current, id = String(person?.id || '');
    if (!ctx || !validId(id)) return null;
    const turn = ctx.turn;
    if (ctx.session && !ctx.settingsRead) await ctx.ready;
    if (!active(ctx,turn)) return null;
    const target = binding(ctx,id);
    if (!target) return null;
    try {
      const asset = await actorEntry(target,'high').work;
      if (!match(target)) return null;
      // Give each binding its own detached overlay. The first owner can use the
      // decoded source itself. A second member sharing the preset gets a clone once.
      const cached = ctx.overlays.get(id);
      let img = cached?.key === target.key ? cached.img : null;
      if (!img || img.isConnected || img.getAttribute('src') !== asset.src) {
        const owner = prepared.get(asset.image);
        const claimed = owner && (owner.epoch !== ctx.epoch || owner.key !== target.key);
        img = !claimed && !asset.image.isConnected ? asset.image : await decoded(asset.src);
        if (!match(target)) return null;
      }
      img.dataset.vpTarget = target.key;
      applyAsset(img,target,asset);
      prepared.set(img,{epoch:ctx.epoch, key:target.key, src:asset.src});
      ctx.overlays.delete(id);
      ctx.overlays.set(id,{key:target.key, img});
      if (ctx.overlays.size > 8) ctx.overlays.delete(ctx.overlays.keys().next().value);
      return img;
    } catch { return null; }
  }
  function preparedFor(person, img) {
    const target = binding(current,String(person?.id || '')), saved = prepared.get(img);
    if (!target || saved?.epoch !== current.epoch || saved.key !== target.key || saved.src !== img.getAttribute('src')) return false;
    return !target.custom || current.images.get(target.id)?.asset?.src === saved.src;
  }
  function whenPainted(img) { return painted.get(img) || Promise.resolve(); }

  function scheduleWarm(ctx) {
    const visible = speaker?.img;
    if (!ctx || ctx !== current || ctx.warming || !ctx.settingsRead || document.hidden ||
        !visible || visible.hidden || !visible.complete || !visible.naturalWidth) return;
    const turn = ctx.turn, mark = {};
    ctx.warming = mark;
    const run = async () => {
      if (!active(ctx,turn) || ctx.warming !== mark) return;
      try {
        const ids = [...new Set([...ctx.settings.keys(), ...ctx.order, ...ctx.observed.keys()])];
        const choices = new Set(); let customs = 0;
        for (const id of ids) {
          if (document.hidden || !active(ctx,turn)) break;
          const target = binding(ctx,id);
          if (!target) continue;
          if (target.custom) { if (++customs >= maxCustom) continue; }
          else { if (choices.has(target.choice)) continue; choices.add(target.choice); }
          if (ctx.warmed.has(target.key)) continue;
          ctx.warmed.add(target.key);
          try {
            await actorEntry(target,'low').work;
          } catch {}
        }
      } finally { if (ctx.warming === mark) ctx.warming = null; }
    };
    if ('requestIdleCallback' in window) window.requestIdleCallback(run,{timeout:1400});
    else setTimeout(run,160);
  }
  function updateSpeaker() {
    if (current && speaker) paint(current, speaker.id, speaker.img);
  }
  function modelTarget(id) {
    const ctx = current;
    if (!ctx || ctx.loading || ctx.saving || !ctx.settingsRead || ctx.settingsError) return null;
    const target = binding(ctx, id);
    return target?.custom && ctx.session ? target : null;
  }
  async function openModel() {
    const id = memberSelect.value, target = modelTarget(id);
    if (!dialog.open || !target || modelRequest) return;
    const job = {id};
    modelRequest = job;
    refreshEditor();
    const selected = () => modelRequest === job && dialog.open && memberSelect.value === id &&
      modelTarget(id)?.key === target.key && match(target);
    try {
      // The editor can show an idle fallback when a custom image fails. For a model,
      // read the original master or the exact private image revision the member chose.
      const entry = customEntry(target.ctx,id,target.url,'high');
      const {image} = await entry.work;
      if (!selected()) return;
      if (!image?.naturalWidth || !window.QQAvatarStudio?.open) throw Error();
      modelOwner = target.ctx;
      await window.QQAvatarStudio.open({image, preset:target.custom ? 'custom' : target.choice,
        name:memberName(id,id)});
    } catch {
      if (selected()) target.ctx.message = '无法打开这位成员的 3D 模型，请稍后重试。';
    } finally {
      if (modelRequest === job) { modelRequest = null; refreshEditor(); }
    }
  }
  function releaseModel() {
    modelRequest = null;
    if (modelOwner) window.QQAvatarStudio?.close();
    modelOwner = null;
  }
  function refreshEditor() {
    if (!dialog.open || !current) return;
    const ctx = current;
    const id = memberSelect.value;
    const setting = ctx.settings.get(id);
    const blocked = !id || !ctx.session || ctx.loading || ctx.saving;
    upload.disabled = automatic.disabled = blocked;
    const opening = modelRequest?.id === id;
    modelButton.disabled = opening || !modelTarget(id);
    modelButton.textContent = opening ? '正在打开模型…' : '查看 3D 模型';
    memberSelect.disabled = !memberSelect.options.length || ctx.saving;
    if (id) paint(ctx, id, preview);
    else clearImage(preview);
    notice.textContent = !ctx.session ? '连接恢复后可保存立绘。' : ctx.message ||
      (ctx.loading ? '正在读取成员与立绘…' : ctx.membersError ? '成员名单暂时无法读取，可为已发言的成员设置。' :
      ctx.settingsError ? '暂时无法读取已保存的立绘。' : (id && !setting ? '上传立绘后会随成员发言显示。' : ''));
  }
  function populateMembers(target = memberSelect.value) {
    if (!dialog.open || !current) return;
    const ctx = current;
    const ids = [...new Set([...ctx.members.keys(), ...ctx.observed.keys()])].sort(byId);
    const labels = ids.map(id => memberName(id, id));
    const fragment = document.createDocumentFragment();
    for (const [i,id] of ids.entries()) {
      const text = labels[i];
      const label = labels.indexOf(text) === labels.lastIndexOf(text) ? text : text + ' · ' + id;
      fragment.append(new Option(label, id));
    }
    memberSelect.replaceChildren(fragment);
    if (ids.includes(target)) memberSelect.value = target;
    refreshEditor();
  }
  function observe(people) {
    if (!current) return;
    let changed = false;
    for (const person of people || []) {
      if (!validId(person?.id)) continue;
      const id = String(person.id), name = String(person.name || id);
      if (current.observed.get(id) !== name) { current.observed.set(id, name); changed = true; }
    }
    if (changed && dialog.open) populateMembers();
  }
  function showSpeaker(person, img) {
    if (!img || !current) return;
    if (!validId(person?.id)) { speaker = null; clearImage(img); return; }
    if (!observedSprites.has(img)) {
      observedSprites.add(img);
      img.addEventListener('load', () => { if (speaker?.img === img) scheduleWarm(current); });
    }
    observe([person]);
    speaker = {id:String(person.id), img};
    updateSpeaker();
  }
  async function load(ctx) {
    if (!ctx.session || ctx.loading) return;
    const turn = ctx.turn;
    ctx.loading = true;
    let settingsDone;
    ctx.ready = new Promise(resolve => { settingsDone = resolve; });
    refreshEditor();
    try {
      await writes.get(ctx.key)?.catch(() => {});
      if (!active(ctx, turn)) return;
      const members = request(ctx, basePath(ctx) + '/members').then(r => r.json()).then(result => {
        if (!active(ctx, turn)) return;
        if (!Array.isArray(result.members)) throw new Error();
        ctx.members = new Map(result.members.filter(m => validId(m?.id)).map(m => [String(m.id), {name:String(m.name || m.id), title:typeof m.title==='string'?m.title:'', role:m.role || ''}]));
        ctx.order = [...ctx.members.keys()].sort(byId);
        ctx.membersError = false;
        updateSpeaker(); populateMembers();
        window.dispatchEvent(new Event('qingjian-member-names'));
      }).catch(() => { if (active(ctx, turn)) ctx.membersError = true; });
      const settings = request(ctx, basePath(ctx) + '/portraits').then(r => r.json()).then(result => {
        if (!active(ctx, turn)) return;
        const saved = result.portraits;
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error();
        ctx.settings = new Map(Object.entries(saved).filter(([id, s]) => validId(id) && s && s.choice === 'custom'));
        for (const [id, entry] of ctx.images) {
          if (ctx.settings.get(id)?.url !== entry.source) dropUrl(ctx, id);
        }
        ctx.settingsError = false;
      }).catch(() => { if (active(ctx, turn)) ctx.settingsError = true; }).finally(() => {
        if (!active(ctx, turn)) return;
        ctx.settingsRead = true;settingsDone();
        updateSpeaker(); refreshEditor();
      });
      await Promise.all([members, settings]);
    } finally {
      settingsDone();
      if (active(ctx, turn)) { ctx.loading = false; refreshEditor(); scheduleWarm(ctx); }
    }
  }

  function setContext({account, group, session, enabled}) {
    const groupId = String(group || '').replace(/^g:/, '');
    const key = enabled && account && validId(groupId) ? String(account) + ':' + groupId : '';
    if (current && current.key !== key) {
      releaseModel();
      current.controller.abort();
      for (const id of current.images.keys()) dropUrl(current, id);
      clearImage(speaker?.img);
      clearImage(preview);
      if (dialog.open) dialog.close();
      current = speaker = fileTarget = null;
    }
    if (!key) return;
    if (current && current.session === (session || '')) return;
    if (!current) {
      current = {key, group:groupId, turn:0, members:new Map(), observed:new Map(), order:[], settings:new Map(), settingsRead:false, images:new Map()};
    }
    const ctx = current;
    releaseModel();
    ctx.controller?.abort();
    for (const [id, entry] of ctx.images) if (!entry.asset) dropUrl(ctx, id);
    ctx.turn++;
    ctx.warming = null;ctx.warmed = new Set();
    ctx.epoch = Symbol();ctx.overlays = new Map();
    ctx.controller = new AbortController();
    ctx.session = session || '';
    ctx.loading = ctx.saving = false;
    ctx.message = '';
    fileTarget = null;
    if (ctx.session) { ctx.settingsRead = false; load(ctx); }
    else refreshEditor();
  }

  async function convert(file) {
    if (!/^image\/(png|webp|jpeg|avif)$/i.test(file.type) || !file.size || file.size > 24 * 1024 * 1024)
      throw new Error('请选择 24 MB 以内的 PNG、WebP、JPG 或 AVIF 图片。');
    const src = URL.createObjectURL(file);
    const image = new Image(), canvas = document.createElement('canvas');
    try {
      image.src = src;
      try { await image.decode(); } catch { throw new Error('图片无法读取，请重新选择。'); }
      let scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
      for (let attempt = 0; attempt < 4; attempt++) {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d', {alpha:true}).drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .9));
        if (blob?.type !== 'image/webp') throw new Error('浏览器无法导出 WebP 图片。');
        if (blob.size <= imageLimit) return blob;
        scale *= .75;
      }
      throw new Error('压缩后的立绘过大，请选择尺寸较小的图片。');
    } finally {
      URL.revokeObjectURL(src);
      canvas.width = canvas.height = 1;
    }
  }

  async function save(choice, file) {
    const ctx = current;
    const id = memberSelect.value;
    if (!ctx?.session || ctx.loading || ctx.saving || !validId(id)) return;
    const turn = ctx.turn;
    modelRequest = null;
    ctx.saving = true;
    ctx.message = file ? '正在处理立绘…' : '正在保存…';
    refreshEditor();
    try {
      const blob = file ? await convert(file) : null;
      if (!active(ctx, turn)) return;
      const options = blob ? {method:'PUT', headers:{'Content-Type':'image/webp'}, body:blob}
        : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({choice})};
      const sent = request(ctx, basePath(ctx) + '/portraits/' + id, options, true).then(r => r.json());
      writes.set(ctx.key, sent);
      let result;
      try { result = await sent; } finally { if (writes.get(ctx.key) === sent) writes.delete(ctx.key); }
      if (!active(ctx, turn)) return;
      if (ctx.images.get(id)?.source !== result.url) dropUrl(ctx, id);
      if (result.choice === 'default') ctx.settings.delete(id);
      else ctx.settings.set(id, result);
      ctx.warmed.clear();ctx.overlays.delete(id);
      ctx.message = '已保存「' + memberName(id, id) + '」的立绘。';
      updateSpeaker();
    } catch (error) {
      if (active(ctx, turn)) ctx.message = error.message || '暂时无法保存，请重试。';
    } finally {
      if (active(ctx, turn)) { ctx.saving = false; refreshEditor(); scheduleWarm(ctx); }
    }
  }
  function openSettings(selectedId = speaker?.id) {
    if (!current || dialog.open) return;
    current.message = '';
    dialog.showModal();
    populateMembers(selectedId);
    if (current.membersError || current.settingsError) load(current);
  }
  function openStageModel(id) {
    if (!modelTarget(id)) return;
    openSettings(id);
    if (dialog.open && memberSelect.value === id) openModel();
  }
  modelButton.addEventListener('click', openModel);
  memberSelect.addEventListener('change', () => { modelRequest = null; if (current) current.message = ''; refreshEditor(); });
  automatic.addEventListener('click', () => save('default'));
  upload.addEventListener('click', () => {
    if (!current) return;
    fileTarget = {ctx:current, turn:current.turn, id:memberSelect.value};
    fileInput.value = ''; fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    const t = fileTarget;
    if (t && active(t.ctx, t.turn) && memberSelect.value === t.id && fileInput.files[0]) save('custom', fileInput.files[0]);
    fileTarget = null; fileInput.value = '';
  });
  dialog.querySelector('.vp-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { fileTarget = modelRequest = null; clearImage(preview); });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleWarm(current); });
  window.qingjianPortraits = {setContext, showSpeaker, observe, openSettings, openStageModel,
    canOpenModel:id => Boolean(modelTarget(id)), memberName, memberInfo, prepareSpeaker, preparedFor, whenPainted};
})();