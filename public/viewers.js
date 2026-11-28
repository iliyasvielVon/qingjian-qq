(() => {
  'use strict';
  const el = id => document.getElementById(id);
  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  const records = el('forward-viewer'), pages = el('record-pages'), photo = el('photo-viewer');
  const stage = el('photo-stage'), canvas = el('photo-canvas');
  const stack = [];
  let chatPosition = null, photoState = null, drag = null;
  function rememberChat(opener) {
    if (records.open || photo.open) return;
    chatPosition = {opener, top: el('messages').scrollTop, rowId: opener.closest('[data-message-id]')?.dataset.messageId};
  }
  function restoreChat() {
    if (!chatPosition || records.open || photo.open) return;
    const {opener, top, rowId} = chatPosition;
    chatPosition = null;
    const log = el('messages');
    const row = rowId && Array.from(log.children).find(n => n.dataset.messageId === rowId);
    const trigger = opener.isConnected ? opener : row?.querySelector('.forward-card,.photo-trigger');
    trigger?.focus({preventScroll: true});
    log.scrollTop = top;
  }

  function recordTitle() {
    el('record-title').textContent = stack.at(-1)?.part.title || '聊天记录';
    el('record-back').hidden = stack.length < 2;
  }
  function closeRecords() {
    if (!records.open) return;
    records.close();
    stack.length = 0;
    pages.replaceChildren();
    restoreChat();
  }
  function backRecord() {
    if (stack.length <= 1) { closeRecords(); return; }
    const last = stack.pop();
    last.page.remove();
    stack.at(-1).page.hidden = false;
    recordTitle();
    last.opener.focus({preventScroll: true});
  }

  function recordRows(rows, context) {
    const frag = document.createDocumentFragment();
    let previousDay = '';
    for (const row of rows) {
      const date = row.time > 0 ? new Date(row.time) : null;
      if (date && date.toDateString() !== previousDay) {
        previousDay = date.toDateString();
        frag.append(make('div', 'record-day', date.toLocaleDateString('zh-CN', {year:'numeric',month:'long',day:'numeric'})));
      }
      const entry = make('article', 'record-entry'), main = make('div', 'record-entry-main');
      const person = row.sender || '未知发送者';
      const face = make('span', 'avatar record-avatar');
      context.avatar(face, {id: row.senderId || '', name: person});
      const meta = make('div', 'record-meta');
      meta.append(make('strong', 'record-sender', person));
      if (date) meta.append(make('time', '', date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})));
      const body = make('div', 'record-content');
      if (row.parts?.length) {
        for (const child of row.parts) body.append(context.render(child));
      } else body.append(window.QQRichMessages.linkedText(row.text || '此条记录未附正文'));
      main.append(meta, body);
      entry.append(face, main);
      frag.append(entry);
    }
    return frag;
  }
  function recordPreview(part) {
    const lines = (part.preview || []).filter(Boolean);
    if (!lines.length && !part.summary) return null;
    const section = make('section', 'record-preview');
    section.append(make('h3', '', '卡片摘要'));
    function appendLine(tag, text) {
      const node = make(tag);
      node.append(window.QQRichMessages.linkedText(text));
      section.append(node);
    }
    for (const line of lines) appendLine('p', line);
    if (part.summary && !lines.includes(part.summary)) appendLine('small', part.summary);
    return section;
  }

  function openRecord(part, context, opener) {
    rememberChat(opener);
    const prev = stack.at(-1);
    for (const video of (prev?.page || el('messages')).querySelectorAll('video')) video.pause();
    if (prev) prev.page.hidden = true;
    const page = make('section', 'record-page');
    page.tabIndex = 0;
    const state = {part, page, opener};
    stack.push(state);
    pages.append(page);
    recordTitle();
    if (!records.open) records.showModal();
    page.focus({preventScroll: true});

    async function read(retry) {
      page.replaceChildren();
      const preview = recordPreview(part);
      if (preview) page.append(preview);
      const status = make('div', 'record-status');
      status.setAttribute('role', 'status');
      page.append(status);
      let rows = part.rows || [], result;
      const canRead = Boolean(context.bridge && (part.id || part.outerId));
      if (!rows.length && canRead) {
        status.textContent = '正在向 QQ 读取聊天记录…';
        try {
          result = await context.bridge.forwardDetails(part, {retry});
          rows = result.rows || [];
        } catch { rows = []; }
      }
      if (!stack.includes(state)) return;
      if (rows.length) {
        page.replaceChildren(recordRows(rows, context));
        document.dispatchEvent(new CustomEvent('qingjian-forward-read', {detail:{part, opener}}));
        return;
      }
      status.textContent = result?.status === 'timeout' ? 'QQ 读取超时，暂时没有返回转发明细。' : 'QQ 暂未提供这份聊天记录的明细。';
      if (canRead) {
        const again = make('button', 'record-retry', '重新读取');
        again.type = 'button';
        again.addEventListener('click', () => read(true), {once:true});
        status.append(again);
      }
    }
    read(false);
  }

  function photoTrigger(image) {
    const button = make('button', 'photo-trigger');
    button.type = 'button';
    button.setAttribute('aria-label', '查看大图' + (image.alt ? ' · ' + image.alt : ''));
    button.setAttribute('aria-haspopup', 'dialog');
    button.append(image);
    button.addEventListener('click', event => {
      event.preventDefault();
      openPhoto(button);
    });
    return button;
  }

  function fitScale() {
    const image = photoState?.image;
    const width = image?.naturalWidth || image?.videoWidth, height = image?.naturalHeight || image?.videoHeight;
    if (!width || !height) return 1;
    const gutter = stage.clientWidth < 600 ? 16 : 72;
    return Math.min(1, Math.max(1, stage.clientWidth - gutter)/width,
      Math.max(1, stage.clientHeight - 104)/height);
  }
  function setZoom(scale, fit = false, x, y) {
    const s = photoState;
    const width = s?.image?.naturalWidth || s?.image?.videoWidth, height = s?.image?.naturalHeight || s?.image?.videoHeight;
    if (!width || !height) return;
    const box = stage.getBoundingClientRect(), before = s.image.getBoundingClientRect();
    x = x ?? box.left + stage.clientWidth / 2;
    y = y ?? box.top + stage.clientHeight / 2;
    const fx = before.width ? Math.max(0,Math.min(1,(x-before.left)/before.width)) : .5;
    const fy = before.height ? Math.max(0,Math.min(1,(y-before.top)/before.height)) : .5;
    const min = Math.min(.125, fitScale());
    const max = Math.max(1, Math.min(8, 24000 / Math.max(width, height)));
    s.scale = fit ? fitScale() : Math.min(max, Math.max(min, scale));
    s.fit = fit;
    s.image.style.width = Math.max(1,Math.round(width*s.scale))+'px';
    s.image.style.height = Math.max(1,Math.round(height*s.scale))+'px';
    const after = s.image.getBoundingClientRect();
    stage.scrollLeft += after.left + after.width * fx - x;
    stage.scrollTop += after.top + after.height * fy - y;
    el('photo-percent').textContent = Math.round(s.scale * 100) + '%';
    el('photo-less').disabled = s.scale <= min + .00001;
    el('photo-more').disabled = s.scale >= max - .00001;
    el('photo-fit').disabled = false;
    stage.classList.toggle('pannable', s.scale > fitScale()+.001);
  }

  function showPhoto(index) {
    const s = photoState;
    if (!s || index < 0 || index >= s.items.length) return;
    s.index = index;
    s.fit = true;
    const item = s.items[index], image = make(item.video ? 'video' : 'img', 'full-photo');
    if (s.image?.tagName === 'VIDEO') s.image.pause();
    if (item.video) {
      image.muted = image.loop = image.playsInline = image.autoplay = true;
      if (item.poster) image.poster = item.poster;
      image.setAttribute('aria-label', item.label || '动态表情');
    }
    s.image = image;
    const loading = window.QQRichMessages.mediaLoading('正在加载原图…');
    el('photo-count').textContent = (index + 1) + ' / ' + s.items.length;
    el('photo-prev').disabled = index === 0;
    el('photo-next').disabled = index === s.items.length-1;
    el('photo-prev').hidden = el('photo-next').hidden = s.items.length < 2;
    el('photo-less').disabled = el('photo-more').disabled = el('photo-fit').disabled = true;
    el('photo-percent').textContent = '…';
    stage.classList.remove('pannable');
    stage.scrollTop = stage.scrollLeft = 0;
    image.alt = item.label || '图片';
    image.draggable = false;
    image.referrerPolicy = 'no-referrer';
    image.addEventListener(item.video ? 'loadedmetadata' : 'load', () => {
      if (photoState?.image !== image) return;
      loading.remove();
      setZoom(1, true);
    }, {once:true});
    image.addEventListener('error', () => {
      if (photoState?.image !== image) return;
      const msg = make('p', 'photo-error', '图片暂时无法读取。');
      const again = make('button','photo-retry','重试');
      again.type = 'button';
      again.addEventListener('click', () => showPhoto(index));
      msg.append(again);
      canvas.replaceChildren(msg);
      el('photo-percent').textContent = '—';
    }, {once:true});
    canvas.replaceChildren(image, loading);
    image.src = item.src;
  }

  function openPhoto(opener) {
    const scope = opener.closest('.record-page, .vn-face-dialogue, .vn-context-log') || el('messages');
    const buttons = Array.from(scope.querySelectorAll('.photo-trigger')).filter(b => b.querySelector('img[src]'));
    const index = buttons.indexOf(opener);
    if (index < 0) return;
    openMedia(buttons.map(b => b.querySelector('img')), index, opener);
  }
  function openMedia(nodes, index, opener) {
    if (photo.open || !opener?.isConnected || !Array.isArray(nodes) || !Number.isInteger(index)) return;
    const items = nodes.map(node => {
      if (!(node instanceof HTMLImageElement || node instanceof HTMLVideoElement)) return null;
      const src = node.currentSrc || node.getAttribute('src');
      return src ? {src, label:node.alt || node.getAttribute('aria-label'), video:node.tagName === 'VIDEO', poster:node.poster} : null;
    });
    if (!items[index]) return;
    index = items.slice(0, index).filter(Boolean).length;
    rememberChat(opener);
    photoState = {opener, skipClick:false, wheelAt:0, wheelDelta:0, wheelLocked:false, items:items.filter(Boolean)};
    photo.showModal();
    showPhoto(index);
    el('photo-close').focus({preventScroll:true});
  }
  function closePhoto() {
    if (!photo.open) return;
    const opener = photoState?.opener;
    if (photoState?.image?.tagName === 'VIDEO') photoState.image.pause();
    photo.close();
    photoState = null;
    drag = null;
    canvas.replaceChildren();
    if (opener?.isConnected) opener.focus({preventScroll:true});
    restoreChat();
  }
  function closeAll() { closePhoto(); closeRecords(); }
  el('record-close').addEventListener('click', closeRecords);
  el('record-back').addEventListener('click', backRecord);
  // One Escape dismisses exactly one reader level, even across native dialog close watchers.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.fullscreenElement || (!photo.open && !records.open)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (photo.open) closePhoto();
    else backRecord();
  }, true);
  records.addEventListener('cancel', e => {e.preventDefault(); backRecord();});
  photo.addEventListener('cancel', e => {e.preventDefault(); closePhoto();});
  el('photo-close').addEventListener('click', closePhoto);
  for (const [dialog, close] of [[records, backRecord], [photo, closePhoto]]) {
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    });
  }
  el('photo-prev').addEventListener('click', () => showPhoto(photoState.index-1));
  el('photo-next').addEventListener('click', () => showPhoto(photoState.index+1));
  el('photo-more').addEventListener('click', () => setZoom(photoState.scale*1.4));
  el('photo-less').addEventListener('click', () => setZoom(photoState.scale/1.4));
  el('photo-fit').addEventListener('click', () => setZoom(1,true));
  function stepPhoto(delta) {
    if (photoState) showPhoto(photoState.index + delta);
  }

  // The image centre dismisses the gallery. Side gutters stay available even for a full-width photo.
  stage.addEventListener('click', e => {
    const s = photoState;
    if (!s || e.target.closest('button')) return;
    const imageBox = s.image?.isConnected && s.image.getBoundingClientRect();
    if (!imageBox?.width) return;
    const view = stage.getBoundingClientRect();
    const left = Math.max(view.left, imageBox.left), right = Math.min(view.right, imageBox.right);
    const edge = Math.min(80, (right - left) * .16);
    if (s.items.length > 1 && e.clientX <= left + edge) stepPhoto(-1);
    else if (s.items.length > 1 && e.clientX >= right - edge) stepPhoto(1);
    else closePhoto();
  });
  photo.addEventListener('click', e => {
    if (photoState?.skipClick && e.detail !== 0) {
      photoState.skipClick = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // A trackpad emits a tail of momentum events after the user's fingers lift.
  photo.addEventListener('wheel', e => {
    const s = photoState;
    if (!s || !e.deltaY) return;
    e.preventDefault();
    if (e.ctrlKey) {
      if (s.image?.naturalWidth) setZoom(s.scale * (e.deltaY < 0 ? 1.12 : 1/1.12), false, e.clientX, e.clientY);
      return;
    }
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
    const delta = e.deltaY * unit;
    if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    const now = performance.now();
    if (!s.wheelAt || now - s.wheelAt > 180) {
      s.wheelLocked = false;
      s.wheelDelta = 0;
    }
    s.wheelAt = now;
    if (s.wheelLocked) return;
    s.wheelDelta += delta;
    if (Math.abs(s.wheelDelta) >= 36) {
      s.wheelLocked = true;
      stepPhoto(Math.sign(s.wheelDelta));
    }
  }, {passive:false});

  photo.addEventListener('pointerdown', e => {
    if (!photoState) return;
    if (!e.isPrimary) { drag = null; photoState.skipClick = true; return; }
    photoState.skipClick = false;
    if (e.button !== 0 || !e.target.closest('#photo-stage,.photo-step') || e.target.closest('.photo-error')) return;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, left:stage.scrollLeft, top:stage.scrollTop,
      maxTop:Math.max(0, stage.scrollHeight-stage.clientHeight), moved:false,
      pan:e.target === photoState.image && stage.classList.contains('pannable')};
  });
  photo.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx,dy) < 8) return;
    if (!drag.moved) {
      drag.moved = true;
      photo.setPointerCapture(e.pointerId);
    }
    if (drag.pan) {
      stage.scrollLeft = drag.left - dx;
      stage.scrollTop = drag.top - dy;
    }
  });
  photo.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId || !photoState) return;
    const gesture = drag;
    drag = null;
    const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx,dy) < 8) return;
    photoState.skipClick = true;
    const threshold = Math.min(65, Math.max(38, stage.clientHeight * .065));
    const atEdge = dy < 0 ? gesture.top >= gesture.maxTop - 1 : gesture.top <= 1;
    if (Math.abs(dy) >= threshold && Math.abs(dy) > Math.abs(dx) * 1.2 && (!gesture.pan || atEdge)) {
      stepPhoto(dy < 0 ? 1 : -1);
    }
  });
  photo.addEventListener('pointercancel', () => {drag = null; if (photoState) photoState.skipClick = true;});
  photo.addEventListener('keydown', e => {
    if (!photoState || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') stepPhoto(-1);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') stepPhoto(1);
    else if (e.key === '+' || e.key === '=') setZoom(photoState.scale*1.4);
    else if (e.key === '-') setZoom(photoState.scale/1.4);
    else return;
    e.preventDefault();
  });
  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    if (resizeFrame || !photo.open) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (photoState?.fit && photo.open) setZoom(1, true);
    });
  });
  window.QQViewers = {openRecord, photoTrigger, openMedia, closeAll};
})();
