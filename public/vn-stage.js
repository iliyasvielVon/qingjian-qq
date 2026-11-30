(() => {
  'use strict';
  const chat = document.querySelector('main.chat');
  const header = chat.querySelector('.chat-head');
  const log = document.getElementById('messages');
  const draft = document.getElementById('draft');
  const originalPlaceholder = draft.placeholder;
  const time = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit'});

  const figure = document.createElement('div');
  figure.className = 'vn-figure';
  figure.hidden = true;
  figure.innerHTML = '<img class="vn-sprite" alt="" decoding="async" draggable="false">';
  const sprite = figure.firstElementChild;
  header.after(figure);
  const pixelSurface = document.createElement('div');
  pixelSurface.className = 'vn-pixel-surface';
  pixelSurface.hidden = true;
  figure.before(pixelSurface);
  const pixelModule = window.QingjianPixelRoom;
  const pixelScenes = pixelModule?.scenes || [];
  const defaultPixelScene = 'clubroom';
  const pixelSceneId = id => pixelScenes.some(scene => scene.id === id) ? id : defaultPixelScene;
  let room = null, stageMode = 'portrait', sceneId = defaultPixelScene;
  const motion = window.qingjianMotion?.attach(figure, sprite);
  const interactions = window.qingjianActorInteractions.attach(figure, sprite, motion, {onPoke:pokeSpeaker});
  const board = window.qingjianContextBoard.attach(chat);

  const tools = document.createElement('div');
  tools.className = 'vn-tools';
  tools.hidden = true;
  tools.innerHTML = `
    <button type="button" class="vn-group" aria-label="群聊菜单" aria-expanded="false" aria-controls="vn-group-menu">
      <svg class="icon" aria-hidden="true"><use href="#i-people"></use></svg>
      <span></span><svg class="vn-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4.5 4 4 4-4"/></svg>
    </button>
    <div id="vn-group-menu" class="vn-menu" hidden>
      <button type="button" class="vn-stage-switch" hidden>切换到像素风</button>
      <label class="vn-scene-choice" hidden><span>像素场景</span><select aria-label="像素场景"></select></label>
      <button type="button" class="vn-portraits">成员立绘</button>
      <button type="button" class="vn-model">当前角色 3D 模型</button>
      <button type="button" class="vn-background">群聊背景</button>
      <button type="button" class="vn-standard">切回普通聊天</button>
    </div>`;
  header.append(tools);
  const group = tools.querySelector('.vn-group');
  const groupName = group.querySelector('span');
  const menu = tools.querySelector('.vn-menu');

  const modeButton = menu.querySelector('.vn-stage-switch');
  const sceneChoice = menu.querySelector('.vn-scene-choice');
  const sceneSelect = sceneChoice.querySelector('select');
  for (const scene of pixelScenes) sceneSelect.add(new Option(scene.name, scene.id));

  const panel = document.createElement('section');
  panel.className = 'vn-panel';
  panel.innerHTML = `
    <div class="vn-caption">
      <span class="vn-name" hidden></span>
      <div class="vn-log-actions">
        <button type="button" class="vn-pending" hidden></button>
        <button type="button" class="vn-skip" hidden>显示全文</button>
        <time></time>
      </div>
    </div>
    <div class="vn-stage-status" hidden></div>`;
  const name = panel.querySelector('.vn-name');
  const stamp = panel.querySelector('time');
  const status = panel.querySelector('.vn-stage-status');
  const line = document.createElement('div');
  line.className = 'vn-line vn-face-dialogue';
  line.hidden = true;
  line.setAttribute('role', 'group');
  const mark = document.createElement('span');
  mark.className = 'vn-balloon-mark';
  mark.setAttribute('aria-hidden', 'true');
  // A permanent live region lets assistive technology hear each whole new line
  // even while the visible balloon is hidden for the character entrance.
  const announcement = document.createElement('div');
  announcement.className = 'vn-sr-only';
  announcement.setAttribute('role', 'status');
  announcement.setAttribute('aria-live', 'polite');
  announcement.setAttribute('aria-atomic', 'true');
  announcement.setAttribute('aria-relevant', 'additions');
  figure.after(line, announcement);
  const pending = panel.querySelector('.vn-pending');

  const skip = panel.querySelector('.vn-skip');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', {granularity:'grapheme'}) : null;
  const ordinary = {beat:51, comma:155, stop:275};
  let show = null;
  let current = null, displayed = null, latest = null;
  let painted = null, observed = null, forceLatest = false;
  let emptyStage = false, loadingHistory = false;
  let replay = null, backdrop = null, lifetime = null;
  const sceneImages = new Map();

  const genericFace = {aspect:.78, mouth:[.5,.29], bounds:[.35,.65,.13,.38]};
  const measure = document.createElement('canvas').getContext('2d');
  let placementFrame = 0, dialogueText = '', hasMedia = false;
  const clamp = (v, low, high) => Math.max(low, Math.min(v, Math.max(low, high)));
  function queuePlacement() {
    if (!placementFrame) placementFrame = requestAnimationFrame(placeDialogue);
  }
  function placeDialogue() {
    placementFrame = 0;
    if (!current || !displayed || line.hidden || !line.querySelector('.bubble')) return;
    const room = chat.getBoundingClientRect(), box = sprite.getBoundingClientRect();
    if (room.width < 1 || box.height < 1) return;
    const idleFace = genericFace;
    const special = interactions.geometry();
    const face = special || idleFace;
    line.dataset.persona = 'default';
    const aspect = sprite.complete && sprite.naturalWidth && sprite.naturalHeight
      ? sprite.naturalWidth / sprite.naturalHeight : idleFace.aspect;
    const width = special?.width ?? Math.min(box.width, box.height * aspect);
    const height = special?.height ?? width / aspect;
    const left = special?.left ?? (box.left - room.left + (box.width - width) / 2);
    const top = special?.top ?? (box.bottom - room.top - height);
    const px = u => left + u * width, py = v => top + v * height;
    const mouthX = px(face.mouth[0]), mouthY = py(face.mouth[1]);
    const margin = clamp(room.width * .025, 12, 28), gap = 17;
    const safeTop = Math.max(margin, header.getBoundingClientRect().bottom - room.top + 7);
    const safeBottom = Math.min(room.height - margin, log.getBoundingClientRect().top - room.top - 14);
    const stageWidth = Math.max(1, room.width - 2 * margin);
    const stageHeight = Math.max(1, safeBottom - safeTop);
    const font = getComputedStyle(line);
    measure.font = font.fontWeight + ' ' + font.fontSize + ' ' + font.fontFamily;
    const inkWidth = Math.max(0, ...dialogueText.split('\n').map(s => measure.measureText(s).width));
    const wanted = Math.min(stageWidth, hasMedia ? 318 : clamp(inkWidth + 49, 90, 346));
    const sideRoom = {left:px(face.bounds[0]) - gap - margin,
      right:room.width - margin - px(face.bounds[1]) - gap};
    const preferred = 'right';
    const other = preferred === 'right' ? 'left' : 'right';
    const side = sideRoom[preferred] >= wanted ? preferred
      : sideRoom[other] >= wanted ? other : sideRoom.left > sideRoom.right ? 'left' : 'right';
    const above = py(face.bounds[2]) - gap - safeTop;
    const below = safeBottom - py(face.bounds[3]) - gap;
    // A narrow column beside the eyes is harder to read than a balloon by the chin.
    const beside = sideRoom[side] >= Math.min(wanted, hasMedia ? 205 : 166) ||
      (Math.max(above, below) < 68 && sideRoom[side] >= 82);
    const under = below >= Math.min(100, Math.max(above, 0));
    const w = Math.max(1, beside ? Math.min(wanted, sideRoom[side]) : wanted);
    const limit = beside ? stageHeight : Math.min(stageHeight, Math.max(1, under ? below : above));
    const cap = Math.max(1, Math.min(limit, hasMedia ? 324 : 248));
    const set = (key, value) => line.style.setProperty(key, Math.round(value) + 'px');
    line.dataset.tail = beside ? (side === 'left' ? 'right' : 'left') : under ? 'top' : 'bottom';
    set('--face-width', w);
    set('--face-max-height', cap);
    const h = line.getBoundingClientRect().height;
    let x, y;
    if (beside) {
      x = side === 'left' ? px(face.bounds[0]) - gap - w : px(face.bounds[1]) + gap;
      y = clamp(mouthY - h * .60, safeTop, safeBottom - h);
    } else {
      x = mouthX - w * (preferred === 'right' ? .28 : .72);
      y = under ? py(face.bounds[3]) + gap : py(face.bounds[2]) - gap - h;
      y = clamp(y, safeTop, safeBottom - h);
    }
    x = clamp(x, margin, room.width - margin - w);
    set('--face-x', x);
    set('--face-y', y);
    const edge = beside ? h : w, inset = Math.min(22, edge / 2);
    set('--tail-offset', clamp(beside ? mouthY-y : mouthX-x, inset, edge-inset));
    const firstPlacement = line.dataset.positioned !== 'true';
    line.dataset.positioned = 'true';
    if (firstPlacement) notifyReadView();
    syncLifetime();
  }
  const layout = new ResizeObserver(queuePlacement);
  for (const node of [chat, sprite, header, log, line]) layout.observe(node);
  new MutationObserver(queuePlacement).observe(sprite, {attributes:true,
    attributeFilter:['src','data-vp-preset','hidden']});
  chat.addEventListener('qingjian-actor-layout', queuePlacement);
  chat.addEventListener('qingjian-board-layout', syncLifetime);
  sprite.addEventListener('load', queuePlacement);
  line.addEventListener('load', queuePlacement, true);
  line.addEventListener('chat-layout', queuePlacement);
  document.fonts?.ready.then(queuePlacement);

  function redraw() { window.dispatchEvent(new Event('qingjian-stage-render')); }

  function resetLifetime() {
    if (lifetime) { lifetime.onfinish = null; lifetime.cancel(); lifetime = null; }
    line.classList.remove('vn-dialogue-expired');
  }
  function syncLifetime() {
    if (!lifetime) return;
    const waiting = document.hidden || line.hidden ||
      line.dataset.positioned !== 'true' || document.querySelector('dialog:modal') ||
      board.covers(line) || line.querySelector('.media-loading:not([hidden]),.is-loading') ||
      [...line.querySelectorAll('video,audio')].some(media => !media.paused && !media.ended);
    if (waiting && lifetime.playState !== 'paused') lifetime.pause();
    else if (!waiting && lifetime.playState === 'paused') lifetime.play();
  }
  function armLifetime() {
    if (!current || !displayed || line.hidden || lifetime || line.classList.contains('vn-dialogue-expired')) return;
    const animation = line.animate([{opacity:1},{opacity:0}], {
      delay:5000, duration:reduced.matches ? 1 : 650, fill:'forwards'
    });
    lifetime = animation;
    animation.onfinish = () => {
      if (lifetime !== animation) return;
      line.classList.add('vn-dialogue-expired');
      notifyReadView();
      lifetime = null;
      animation.cancel();
    };
    syncLifetime();
  }
  for (const event of ['play','pause','ended','load','error','chat-layout']) {
    line.addEventListener(event, syncLifetime, true);
  }
  new MutationObserver(syncLifetime).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
  new MutationObserver(syncLifetime).observe(line, {subtree:true, childList:true, attributes:true, attributeFilter:['class','hidden']});

  // A message can retain the decoded backdrop that was on stage when it arrived.
  // Older QQ history does not include the user's local scenery selection.
  let arriving = null;
  function cancelArrival() {
    if (!arriving) return;
    const turn = arriving;
    arriving = null;
    for (const animation of turn.animations) animation.cancel();
    turn.layer?.remove();
    turn.row?.removeAttribute('aria-busy');
  }
  function clearReplay() {
    cancelArrival();
    replay = null;
    backdrop?.remove();
    backdrop = null;
  }
  function commitReplay(msg, headId) {
    finishLine(false);
    resetLifetime();
    backdrop?.remove(); backdrop = null;
    const actual = chat.querySelector(':scope > .group-scene-background');
    if (sceneImages.has(msg.id) && sceneImages.get(msg.id) !== actual) {
      const image = sceneImages.get(msg.id);
      // A detached background element still owns its decoded image, including revoked blob URLs.
      // Reusing it avoids painting a full-size canvas on the click handler.
      if (!image || image.complete && image.naturalWidth && !image.isConnected) {
        backdrop = document.createElement('div');
        backdrop.className = 'vn-replay-background';
        if (image) backdrop.append(image);
        figure.before(backdrop);
      }
    }
    replay = {msg, headId};
    painted = null; forceLatest = true;
    redraw();
  }
  async function replayMessage(msg) {
    if (!current || !msg) return;
    if (stageMode === 'pixel') { room.replay(msg); return; }
    cancelArrival();
    const headId = observed?.at(-1)?.id, person = speaker(msg);
    if (!displayed || speaker(displayed).id === person.id) { commitReplay(msg, headId); return; }
    const turn = arriving = {headId, animations:[], layer:null,
      row:chat.querySelector('.qcb-row[data-message-id="' + CSS.escape(String(msg.id)) + '"]')};
    turn.row?.setAttribute('aria-busy','true');
    try {
      const image = await window.qingjianPortraits.prepareSpeaker(person);
      if (arriving !== turn) return;
      if (!image || !window.qingjianPortraits.preparedFor(person, image) || document.hidden) {
        commitReplay(msg, headId);
        return;
      }
      const layer = turn.layer = document.createElement('div');
      layer.className = 'vn-replay-arrival';
      layer.setAttribute('aria-hidden','true');
      image.classList.add('vn-sprite');
      layer.append(image);
      figure.after(layer);
      if (!reduced.matches) {
        const options = {duration:155, easing:'ease-in-out', fill:'both'};
        turn.animations.push(figure.animate([{opacity:1},{opacity:0}],options),
          layer.animate([{opacity:0},{opacity:1}],options));
        await Promise.all(turn.animations.map(animation => animation.finished));
      }
      if (arriving !== turn) return;
      if (!window.qingjianPortraits.preparedFor(person, image)) cancelArrival();
      commitReplay(msg, headId);
      // Keep the decoded arrival over the live sprite until the renderer can draw the new actor.
      await window.qingjianPortraits.whenPainted?.(sprite);
      if (arriving !== turn) return;
      await sprite.decode().catch(() => {});
      if (arriving === turn) motion?.present();
    } catch {
      if (arriving === turn && replay?.msg !== msg) commitReplay(msg, headId);
    } finally {
      if (arriving === turn) cancelArrival();
    }
  }

  // Text, punctuation rests and mouth shapes advance on this single clock.
  function finishLine(expand = true) {
    if (show) {
      clearTimeout(show.timer);
      motion?.setSpeaking?.(show.id, false, show.count);
      if (expand) {
        for (const run of show.runs) run.visual.data = run.text;
        armLifetime();
      }
      show = null;
    }
    if (!skip.hidden && document.activeElement === skip) {
      line.tabIndex = -1;
      line.focus({preventScroll:true});
    }
    skip.hidden = true;
  }

  function prepareLine(bubble, msg, key) {
    // Keep the original anchor, media, code and card DOM, including listeners.
    // Plain text and prose inside a Markdown message use the dialogue clock.
    const runs = [];
    let length = 0;
    const nodes = [];
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (node.data.trim() && (parent === bubble ||
          (parent.closest('.rich-markdown') && !parent.closest('a, pre, code, button, .rich-picture, [role="status"]')))) {
        nodes.push(node);
      }
    }
    for (const node of nodes) {
      const text = node.data;
      const glyphs = segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
      const reader = document.createElement('span');
      reader.className = 'vn-sr-only';
      reader.textContent = text;
      const visual = document.createElement('span');
      visual.className = 'vn-typing-text';
      visual.setAttribute('aria-hidden', 'true');
      const ink = document.createTextNode('');
      visual.append(ink);
      node.replaceWith(reader, visual);
      runs.push({text, glyphs, visual:ink});
      length += glyphs.length;
    }
    const timing = ordinary;
    // Long pastes finish in bounded batches instead of occupying the stage for minutes.
    return {id:msg.id, bubble, runs, length, timing, batch:Math.max(1, Math.ceil(length / 130)),
      count:0, run:0, offset:0, timer:0};
  }

  function tell(speech) {
    if (show !== speech) return;
    if (speech.run >= speech.runs.length) { finishLine(); return; }
    const atEnd = speech.bubble.scrollHeight - speech.bubble.clientHeight - speech.bubble.scrollTop < 30;
    const {timing} = speech;
    let wait = timing.beat, voicing = false;
    for (let i = 0; i < speech.batch && speech.run < speech.runs.length; i++) {
      const run = speech.runs[speech.run];
      const glyph = run.glyphs[speech.offset++];
      run.visual.appendData(glyph);
      speech.count++;
      if (speech.offset === run.glyphs.length) { speech.run++; speech.offset = 0; }
      voicing = /[\p{L}\p{N}]/u.test(glyph);
      if (/[。！？!?….\n]/u.test(glyph)) wait = timing.stop;
      else if (/[，、,：:；;]/u.test(glyph)) wait = timing.comma;
      else wait = timing.beat;
    }
    if (atEnd) speech.bubble.scrollTop = speech.bubble.scrollHeight;
    motion?.setSpeaking?.(speech.id, voicing, speech.count);
    if (speech.count === speech.length) armLifetime();
    if (speech.count === speech.length && !voicing) { finishLine(); return; }
    speech.timer = setTimeout(() => tell(speech), speech.batch > 1 ? Math.min(wait, 145) : wait);
  }

  function transitionSpeaker() {
    if (reduced.matches) return;
    const actor = figure.querySelector('.vn-motion-canvas') || sprite;
    actor.animate([{opacity: .25, translate: '16px 0'}, {opacity: 1, translate: '0 0'}],
      {duration: 220, easing: 'ease-out'});
  }

  skip.addEventListener('click', () => finishLine());
  line.addEventListener('click', event => {
    if (skip.hidden || event.target.closest('a,button,input,video,audio,iframe,[role="button"]') ||
        window.getSelection()?.toString()) return;
    finishLine();
  });
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      for (const animation of arriving?.animations || []) animation.finish();
      finishLine();
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) finishLine(); syncLifetime(); });
  window.addEventListener('pagehide', () => finishLine());
  function currentModelMember() {
    return (current && displayed && !arriving) ? speaker(displayed)?.id : null;
  }
  function toggleMenu(show) {
    if (show) menu.querySelector('.vn-model').disabled = !window.qingjianPortraits.canOpenModel(currentModelMember());
    menu.hidden = !show;
    group.setAttribute('aria-expanded', String(show));
  }
  group.addEventListener('click', () => toggleMenu(menu.hidden));
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !tools.contains(e.target)) toggleMenu(false);
  });
  tools.addEventListener('focusout', e => {
    if (!tools.contains(e.relatedTarget)) toggleMenu(false);
  });
  tools.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !menu.hidden) {
      e.preventDefault(); toggleMenu(false); group.focus();
    }
  });
  for (const [selector, open] of [
    ['.vn-portraits', () => window.qingjianPortraits.openSettings()],
    ['.vn-model', () => window.qingjianPortraits.openStageModel(currentModelMember())],
    ['.vn-standard', () => document.getElementById('stage-toggle').click()],
    ['.vn-background', () => header.querySelector('.group-scene-trigger')?.click()]
  ]) {
    tools.querySelector(selector).addEventListener('click', () => {
      toggleMenu(false); group.focus(); open();
    });
  }
  pending.addEventListener('click', () => { forceLatest = true; redraw(); });
  function afterAttachment() {
    if (current && pending.hidden === false) redraw();
  }
  for (const id of ['photo-viewer', 'forward-viewer']) {
    document.getElementById(id).addEventListener('close', afterAttachment);
  }
  line.addEventListener('ended', afterAttachment, true);

  function preferenceKey(ctx) {
    return 'qingjian.group.stage-format.' + JSON.stringify([String(ctx.account), String(ctx.group)]);
  }

  function loadPreference(ctx) {
    let saved;
    if (ctx) {
      try { saved = JSON.parse(localStorage.getItem(preferenceKey(ctx))); } catch {}
    }
    stageMode = pixelModule && saved?.mode === 'pixel' ? 'pixel' : 'portrait';
    sceneId = pixelSceneId(saved?.scene);
  }

  function savePreference() {
    if (!current) return;
    try { localStorage.setItem(preferenceKey(current), JSON.stringify({mode:stageMode, scene:sceneId})); } catch {}
  }

  function applyStage() {
    const pixel = Boolean(current && stageMode === 'pixel');
    chat.classList.toggle('qingjian-pixel-stage', pixel);
    pixelSurface.hidden = !pixel;
    figure.hidden = !current || pixel;
    if (pixel) motion?.setActive(false);
    if (pixel) {
      if (!room) room = pixelModule.attach(pixelSurface);
      room.setContext(current);
      room.setScene(sceneId);
      room.setActive(true);
    } else if (room) {
      room.setActive(false);
      room.setContext(null);
    }
    modeButton.hidden = !current || !pixelModule;
    modeButton.textContent = pixel ? '切换到立绘舞台' : '切换到像素风';
    sceneChoice.hidden = !pixel || pixelScenes.length < 2;
    sceneSelect.value = sceneId;
    menu.querySelector('.vn-background').hidden = pixel;
    menu.querySelector('.vn-portraits').hidden = pixel;
    menu.querySelector('.vn-model').hidden = pixel;
  }

  modeButton.addEventListener('click', () => {
    if (!current || !pixelModule) return;
    finishLine(false); resetLifetime(); clearReplay();
    line.hidden = true;
    line.replaceChildren();
    line.removeAttribute('data-message-id');
    announcement.replaceChildren();
    pending.hidden = true;
    displayed = latest = painted = observed = null;
    interactions.clear();
    stageMode = stageMode === 'pixel' ? 'portrait' : 'pixel';
    savePreference(); applyStage(); toggleMenu(false); group.focus();
    redraw();
  });
  sceneSelect.addEventListener('change', () => {
    if (!current || stageMode !== 'pixel') return;
    sceneId = pixelSceneId(sceneSelect.value);
    room.setScene(sceneId);
    savePreference(); toggleMenu(false); group.focus();
  });

  function setChat(ctx) {
    const next = ctx.enabled ? ctx : null;
    const same = current && next && current.account === next.account && current.group === next.group;
    board.setContext(next);
    if (!same) loadPreference(next);
    motion?.setContext?.(next ? JSON.stringify([next.account,next.group,next.session || '']) : null);
    if ((!same && (current || next)) || (same && current.session !== next.session)) {
      clearReplay(); resetLifetime(); interactions.clear();
      if (!same) sceneImages.clear();
    }
    if (same && current.session !== next.session) {
      emptyStage = loadingHistory = false;
      finishLine(false);
      painted = null;
      observed = null;
    }
    if (!same && (current || next)) {
      finishLine(false);
      motion?.setActive(false);
      toggleMenu(false);
      forceLatest = false; observed = null;
      emptyStage = loadingHistory = false;
      displayed = latest = painted = null;
      announcement.replaceChildren();
      line.hidden = true;
      line.replaceChildren();
      status.hidden = true;
      name.textContent = ''; name.hidden = true; stamp.textContent = '';
      pending.hidden = true;
      line.removeAttribute('data-message-id');
      if (panel.parentElement === log) panel.remove();
    }
    current = next;
    groupName.textContent = next ? (document.getElementById('conversation-title').textContent.trim() || '群聊') : '';
    tools.hidden = !next;
    applyStage();
    chat.classList.toggle('qingjian-stage', Boolean(next));
    draft.placeholder = next ? '写回复…' : originalPlaceholder;
    window.qingjianPortraits.setContext(ctx);
    if (next && ctx.people) window.qingjianPortraits.observe(ctx.people);
  }
  function speaker(msg) {
    if (!msg) return null;
    const id = String(msg.senderId || (msg.own ? current.selfId : '') || '');
    const fallback = msg.senderName || id || '群成员';
    return {id, name:window.qingjianPortraits.memberName?.(id, fallback) || fallback};
  }
  function pokeSpeaker(person) {
    if (!current || !displayed || arriving ||
        !person?.id || String(person.id) !== speaker(displayed)?.id) {
      throw new Error('角色正在切换，请等立绘站定后再戳。');
    }
    if (!current.onPoke) return {sent:false, local:true};
    return current.onPoke(person.id);
  }
  function updateSpeaker() {
    if (!current || stageMode === 'pixel' || !displayed) return;
    const person = speaker(displayed);
    name.hidden = false;
    name.textContent = person.name;
    window.qingjianPortraits.showSpeaker(person, sprite);
    line.setAttribute('aria-label', person.name + '的台词');
    queuePlacement();
  }
  window.addEventListener('qingjian-member-names', updateSpeaker);
  function readingAttachment() {
    const video = line.querySelector('video');
    return (video && !video.paused && !video.ended) ||
      document.getElementById('photo-viewer').open || document.getElementById('forward-viewer').open;
  }
  function render(messages, messageBubble, {loading = false, notice = '', liveId = null, restoring = false} = {}) {
    if (!current) return false;
    if (observed !== messages) {
      observed = messages;
      const people = new Map();
      for (const msg of messages) {
        const id = String(msg.senderId || '');
        if (id) people.set(id, {id, name:msg.senderName || id});
      }
      window.qingjianPortraits.observe([...people.values()]);
    }
    const newest = messages.at(-1) || null;
    board.update(messages, {messageBubble, onReplay:replayMessage, onReply:current.onReply, onMention:current.onMention, onForward:current.onForward, liveId, restoring});
    if (stageMode === 'pixel') {
      if (panel.parentElement !== log) log.replaceChildren(panel);
      status.textContent = !newest && (notice || (loading ? '正在读取群聊记录…' : '')) || '';
      status.hidden = !status.textContent;
      room.update(messages, {liveId, restoring, loading, messageBubble,
        onMessageMenu:(msg, event) => {
          if (board.openMessageMenu?.(msg, event)) event.preventDefault();
        }});
      return true;
    }
    if (arriving && newest?.id !== arriving.headId) cancelArrival();
    if (replay && newest && newest.id !== replay.headId) clearReplay();
    latest = replay ? (messages.find(msg => msg.id === replay.msg.id) || replay.msg) : newest;
    const fromHistory = loadingHistory && !loading;
    loadingHistory = loading;
    if (panel.parentElement !== log) { log.replaceChildren(panel); painted = null; }
    // Keep the two actors physically continuous; while they move coalesce new
    // messages to the newest one. Redraw after landing (also for same-speaker bursts).
    if (restoring) {
      finishLine();
    }
    if (displayed && latest && displayed.id !== latest.id && !forceLatest && readingAttachment()) {
      const index = messages.findIndex(msg => msg.id === displayed.id);
      pending.textContent = index < 0 ? '查看新消息' : (messages.length - index - 1) + ' 条新消息 ↓';
      pending.hidden = false;
      return true;
    }
    forceLatest = false;
    pending.hidden = true;
    if (!latest) {
      finishLine(false); resetLifetime(); interactions.clear();
      displayed = painted = null;
      name.hidden = true; stamp.textContent = '';
      line.removeAttribute('data-message-id');
      line.hidden = true;
      line.replaceChildren();
      status.hidden = false;
      status.textContent = loading ? '正在读取群聊记录…' : notice || '暂无群消息';
      emptyStage = !loading;
      sprite.hidden = true;
      motion?.setActive(false);
      return true;
    }
    status.hidden = true;
    sprite.hidden = false;
    motion?.setActive(true);
    if (painted === latest) return true;
    const old = displayed;
    const sameContents = painted && old && old.id === latest.id && old.text === latest.text &&
      JSON.stringify(old.parts) === JSON.stringify(latest.parts);
    const previousId = old && speaker(old).id;
    const arrived = !replay && !restoring && !fromHistory && !document.hidden &&
      (!old || old.id !== latest.id) && (painted || (liveId != null && String(liveId) === String(latest.id)) ||
        (emptyStage && !loading && Math.abs(Date.now() - latest.time) < 8000));
    const incoming = arrived && !reduced.matches;
    const changingSpeaker = incoming && old && previousId !== speaker(latest).id;
    emptyStage = false;
    if (!sameContents) { finishLine(false); resetLifetime(); }
    if (!replay && !sceneImages.has(latest.id)) {
      sceneImages.set(latest.id, chat.querySelector(':scope > .group-scene-background'));
      if (sceneImages.size > 400) sceneImages.delete(sceneImages.keys().next().value);
    }
    displayed = latest;
    updateSpeaker();
    motion?.say(replay ? {id:'replay-' + latest.id, parts:[], text:''} : latest, false);
    stamp.textContent = Number.isFinite(latest.time) ? time.format(latest.time) : '';
    if (!sameContents) {
      const bubble = messageBubble(latest);
      if (arrived) {
        const spoken = document.createElement('span');
        spoken.textContent = name.textContent + '，' + (latest.text || bubble.textContent || '发了一条消息');
        announcement.replaceChildren(spoken);
      }
      dialogueText = bubble.textContent.slice(0, 180);
      hasMedia = Boolean(bubble.querySelector('img,video,audio,button,pre,.shared-card'));
      const key = sprite.dataset.vpPreset;
      const speech = incoming ? prepareLine(bubble, latest, key) : null;
      line.dataset.positioned = 'false';
      line.replaceChildren(mark, bubble);
      line.hidden = false;
      interactions.show(latest, bubble, {replay:Boolean(replay), person:speaker(latest)});
      queuePlacement();
      if (speech) {
        show = speech;
        skip.hidden = !speech.length;
        if (changingSpeaker) transitionSpeaker();
        tell(speech);
        if (!speech.length) armLifetime();
      } else armLifetime();
    }
    line.dataset.messageId = String(latest.id);
    painted = latest;
    return true;
  }

  function messageMenu(event) {
    if (!current || !displayed || arriving) return;
    if (board.openMessageMenu?.(displayed,event)) event.preventDefault();
  }
  line.addEventListener('contextmenu',messageMenu);
  figure.addEventListener('contextmenu',event=>{
    if(event.target.closest('.vn-act-head,.vn-act-hand'))messageMenu(event);
  });
  function notifyReadView() { window.dispatchEvent(new Event('qingjian-read-view')); }
  const heldPicture = figure.querySelector('.vn-act-hand');
  if (heldPicture) new MutationObserver(notifyReadView).observe(heldPicture, {
    attributes:true, attributeFilter:['hidden','data-media-ready']
  });
  function visibleMessageId() {
    if (current && stageMode === 'pixel') {
      const id = room?.visibleMessageId();
      if (id == null) return null;
      const bubble = pixelSurface.querySelector('.qpr-bubble[data-message-id="' + CSS.escape(String(id)) + '"]');
      return bubble && !board.covers(bubble) ? String(id) : null;
    }

    if (!current || replay || arriving || !displayed || displayed.id !== latest?.id) return null;
    const visible = node => node && node.getClientRects().length &&
      getComputedStyle(node).visibility === 'visible' && !board.covers(node);
    const id = String(displayed.id);
    if (!line.hidden && line.dataset.positioned === 'true' && visible(line)) return id;
    if (figure.dataset.actPose === 'hold' && heldPicture?.dataset.mediaReady === 'true' && visible(heldPicture)) return id;
    if (figure.dataset.actPose === 'point' && visible(chat.querySelector('[data-vn-archive-trigger]'))) return id;
    return null;
  }
  function poke(notice) {
    return Boolean(current && stageMode === 'pixel' && room?.poke(notice));
  }
  window.qingjianStage = {setChat, render, visibleMessageId, poke};
})();
