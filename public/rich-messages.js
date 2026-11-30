(() => {
  'use strict';

  const markdown = window.markdownit({html: false, breaks: true, maxNesting: 20});
  let imageHosts = new Set();
  const markupTags = new Set([
    'p', 'strong', 'em', 's', 'blockquote', 'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td'
  ]);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function webUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\\\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
      return url;
    } catch { return null; }
  }

  function externalLink(url, text) {
    const anchor = element('a', '', text);
    anchor.href = url.href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  }

  // Use the bundled linkifier's TLD list for unprefixed domains. An explicit scheme can also name an intranet host.
  const linkifier = markdown.linkify.set({fuzzyLink: true, fuzzyEmail: false, fuzzyIP: false});
  linkifier.tlds(['app', 'dev', 'cloud', 'tech', 'site', 'online', 'xyz'], true);

  function linkedText(value) {
    const text = String(value ?? '');
    const fragment = document.createDocumentFragment();
    const starts = /`+|https?:\/\/|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi;
    let copied = 0, hit;
    while ((hit = starts.exec(text))) {
      const start = hit.index, token = hit[0];
      if (token[0] === '`') {
        const close = text.indexOf(token, starts.lastIndex);
        if (close >= 0) starts.lastIndex = close + token.length;
        continue;
      }
      const bare = !/^https?:/i.test(token);
      if (/[A-Za-z0-9_@./\\-]/.test(text[start - 1] || '') ||
          /(?:javascript|file|data|vbscript|blob|mailto|ftp):$/i.test(text.slice(Math.max(0, start - 12), start))) continue;
      let sample = text.slice(start, start + 8193);
      if (bare) {
        if (token.length > 253) continue;
        const domain = linkifier.match(token)?.[0];
        if (!domain || domain.index !== 0 || domain.raw !== token) continue;
        const suffix = text[starts.lastIndex] || '';
        // A two-part name like README.md or build.sh is usually a file in a chat.
        if (!/[/?#]/.test(suffix) && /^[^.]+\.(?:md|py|sh|rs|pl|ps|svg|zip|mov)$/i.test(token)) continue;
        if (!/^[:/?#]$/.test(suffix)) sample = token;
      }
      const prefix = bare ? 'https://' : '';
      const match = linkifier.matchAtStart(prefix + sample);
      if (!match) continue;
      const end = start + match.raw.length - prefix.length;
      if (end - start > 8192) continue;
      // A recognizer may stop at the colon in credentials or at a malformed port.
      if (/^[@\\]/.test(text.slice(end, end + 1)) || /^:[^\s,;!?，。；：！？）》”’]/u.test(text.slice(end, end + 2))) continue;
      const label = text.slice(start, end), url = webUrl(prefix + label);
      if (!url) continue;
      const anchor = externalLink(url, label);
      anchor.className = 'message-link';
      fragment.append(text.slice(copied, start), anchor);
      copied = starts.lastIndex = end;
    }
    fragment.append(text.slice(copied));
    return fragment;
  }

  function textElement(tag, className, text) {
    const node = element(tag, className);
    node.append(linkedText(text));
    return node;
  }

  function mediaLoading(label) {
    const status = element('span', 'media-loading', label);
    status.setAttribute('role', 'status');
    return status;
  }

  function approvedImage(value) {
    if (typeof value !== 'string') return '';
    if (/^\/media\/image\/[a-f0-9]{32}\/[a-f0-9]{64}$/.test(value)) return value;
    const url = webUrl(value);
    if (url?.protocol === 'https:' && !url.port && imageHosts.has(url.hostname)) return url.href;
    return '';
  }

  function picture(source, label, fallback) {
    const box = element('span', 'rich-picture');
    const src = approvedImage(source);
    const alternative = approvedImage(fallback);
    const cleanLabel = (label || '').replace(/(?:\s*#\d{1,5}px){1,2}\s*$/i, '').trim();
    const useful = cleanLabel && !/^(?:\[?图片\]?|image|img)$/i.test(cleanLabel);
    function missing() {
      box.classList.remove('is-loading');
      box.classList.add('missing-picture');
      box.replaceChildren(linkedText(useful ? cleanLabel + '（图片暂不可用）' : '图片暂不可用'));
      const url = webUrl(source);
      if (!src && url) box.append(' · ', externalLink(url, '查看原图'));
      if (src || alternative) {
        const retry = element('button', 'chat-sticker-load', '重新加载图片');
        retry.type = 'button';
        retry.addEventListener('click', () => box.replaceWith(picture(source, label, fallback)), {once: true});
        box.append(retry);
      }
    }
    if (!src && !alternative) { missing(); return box; }
    const img = element('img', 'content-photo');
    img.alt = cleanLabel || '聊天图片';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.decoding = 'async';
    let triedFallback = !src || alternative === src;
    img.addEventListener('error', () => {
      if (!triedFallback && alternative) {
        triedFallback = true;
        img.src = alternative;
      } else missing();
    });
    const trigger = window.QQViewers.photoTrigger(img);
    const progress = mediaLoading('正在加载原图…');
    trigger.disabled = true;
    box.classList.add('is-loading');
    img.addEventListener('load', () => {
      box.classList.remove('is-loading');
      trigger.disabled = false;
      progress.remove();
    }, {once: true});
    box.append(trigger, progress);
    img.src = src || alternative;
    return box;
  }

  function videoPart(part) {
    const box = element('span', 'rich-video');
    const src = /^\/media\/video\/[a-f0-9]{32}\/[a-f0-9]{64}$/.test(part.src) ? part.src : '';
    const poster = /^\/media\/image\/[a-f0-9]{32}\/[a-f0-9]{64}$/.test(part.poster) ? part.poster : '';
    const player = element('video', 'content-video');
    player.controls = true;
    player.playsInline = true;
    player.preload = 'none';
    player.setAttribute('aria-label', '聊天视频');
    if (poster) player.poster = poster;
    const surface = element('span', 'video-surface');
    const start = element('button', 'video-start');
    start.type = 'button';
    const glyph = element('span', 'video-start-icon', '▶');
    glyph.setAttribute('aria-hidden', 'true');
    start.append(glyph);
    surface.append(player, start);
    function syncStart() {
      start.hidden = !player.paused && !player.ended;
      start.setAttribute('aria-label', player.ended ? '重新播放视频' : player.currentTime > 0 ? '继续播放视频' : '播放视频');
    }
    function playVideo() {
      player.play().catch(syncStart);
    }
    start.addEventListener('click', event => {
      event.stopPropagation();
      if (event.detail === 0) player.focus({preventScroll:true});
      playVideo();
    });
    for (const event of ['play', 'pause', 'ended', 'emptied']) player.addEventListener(event, syncStart);
    syncStart();

    const progress = mediaLoading('');
    progress.hidden = true;
    function showProgress() {
      if (player.paused || player.ended || player.error || player.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return;
      const label = player.readyState < HTMLMediaElement.HAVE_METADATA ? '正在获取视频…' : '正在缓冲视频…';
      if (progress.textContent !== label) progress.textContent = label;
      progress.hidden = false;
    }
    function clearProgress() {
      progress.hidden = true;
      progress.textContent = '';
    }
    for (const event of ['play', 'waiting', 'stalled', 'seeking', 'loadedmetadata']) player.addEventListener(event, showProgress);
    for (const event of ['playing', 'canplay', 'pause', 'ended']) player.addEventListener(event, clearProgress);

    function unavailable() {
      clearProgress();
      box.replaceChildren();
      if (poster) {
        const preview = element('img', 'video-poster');
        preview.alt = '视频封面';
        preview.addEventListener('error', () => preview.remove(), {once: true});
        box.append(preview);
        preview.src = poster;
      }
      const status = element('span', 'video-status', src ? '视频暂时无法播放。' : 'QQ 暂未提供可播放的视频文件。');
      if (src) {
        const retry = element('button', 'chat-sticker-load', '重新加载');
        retry.type = 'button';
        retry.addEventListener('click', () => {
          box.replaceChildren(surface, progress);
          player.load();
          playVideo();
        });
        status.append(retry);
      }
      box.append(status);
    }
    if (!src) { unavailable(); return box; }
    player.addEventListener('error', unavailable);
    player.addEventListener('loadedmetadata', () => {
      player.dispatchEvent(new Event('chat-layout', {bubbles: true}));
    });
    box.append(surface, progress);
    player.src = src;
    return box;
  }

  function markdownNodes(tokens, root) {
    const parents = [root];
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      const parent = parents[parents.length - 1];
      // Keep image zoom and a Markdown link as separate keyboard-accessible actions.
      if (token.type === 'link_open') {
        let end = index + 1;
        while (end < tokens.length && tokens[end].type !== 'link_close') end++;
        const inside = tokens.slice(index + 1, end);
        if (end < tokens.length && inside.some(item => item.type === 'image')) {
          markdownNodes(inside, parent);
          const url = webUrl(token.attrGet('href'));
          if (url && !inside.some(item => item.type === 'image' && webUrl(item.attrGet('src'))?.href === url.href)) {
            parent.append(' ', externalLink(url, '打开链接'));
          }
          index = end;
          continue;
        }
      }
      if (token.nesting === -1) {
        if (parents.length > 1) parents.pop();
      } else if (token.nesting === 1) {
        let node;
        if (token.type === 'link_open') {
          const url = webUrl(token.attrGet('href'));
          node = url ? externalLink(url) : element('span');
        } else {
          node = element(markupTags.has(token.tag) ? token.tag : 'span');
          const start = token.tag === 'ol' ? Number(token.attrGet('start')) : 0;
          if (Number.isSafeInteger(start) && start > 1) node.start = start;
        }
        parent.append(node);
        parents.push(node);
      } else if (token.type === 'inline') {
        markdownNodes(token.children || [], parent);
      } else if (token.type === 'image') {
        parent.append(picture(token.attrGet('src'), token.content));
      } else if (token.type === 'softbreak' || token.type === 'hardbreak') {
        parent.append(element('br'));
      } else if (token.type === 'fence' || token.type === 'code_block') {
        const pre = element('pre');
        pre.append(element('code', '', token.content));
        parent.append(pre);
      } else if (token.type === 'code_inline') {
        parent.append(element('code', '', token.content));
      } else if (token.type === 'hr') {
        parent.append(element('hr'));
      } else if (token.content) {
        parent.append(parent.closest('a') ? document.createTextNode(token.content) : linkedText(token.content));
      }
    }
  }

  function markdownBlock(content) {
    const block = element('div', 'rich-markdown');
    if (content.length > 128000) {
      block.append(linkedText(content));
      return block;
    }
    try { markdownNodes(markdown.parse(content, {}), block); }
    catch { block.replaceChildren(linkedText(content)); }
    return block;
  }


  function windowFeatures(width, height) {
    const screen = window.screen;
    const leftEdge = screen.availLeft || 0, topEdge = screen.availTop || 0;
    const availableW = screen.availWidth || window.innerWidth;
    const availableH = screen.availHeight || window.innerHeight;
    width = Math.min(width, availableW);
    height = Math.min(height, availableH);
    const left = Math.round(Math.max(leftEdge, Math.min(window.screenX + (window.outerWidth - width) / 2, leftEdge + availableW - width)));
    const top = Math.round(Math.max(topEdge, Math.min(window.screenY + (window.outerHeight - height) / 2, topEdge + availableH - height)));
    return `popup=yes,resizable=yes,scrollbars=yes,width=${width},height=${height},left=${left},top=${top}`;
  }

  function shareLink(url, label) {
    const anchor = externalLink(url, label);
    anchor.addEventListener('click', event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const popup = window.open('', '_blank', windowFeatures(window.innerWidth, window.innerHeight));
      if (!popup) return; // Keep the ordinary link available when popups are blocked.
      event.preventDefault();
      popup.opener = null;
      popup.location.replace(url.href);
    });
    return anchor;
  }

  function card(part, inRecord, context) {
    const url = webUrl(part.url), src = approvedImage(part.cover);
    const zoomCover = Boolean(inRecord && src);
    const box = element('div', 'shared-card');
    const title = part.title || 'QQ 卡片';
    const action = url ? shareLink(url) : null;
    const heading = textElement('strong', 'shared-card-title', title);
    const description = part.description && part.description !== title ?
      textElement('span', 'shared-card-description', part.description) : null;
    const separate = action && (heading.querySelector('a') || description?.querySelector('a'));
    const main = action && !separate ? action : element('div');
    main.className = 'shared-card-main';
    if (separate) {
      action.className = 'card-hit-target';
      action.setAttribute('aria-label', '打开' + title);
      main.append(action);
    }
    if (src) {
      const cover = element('img', 'shared-card-cover');
      cover.alt = zoomCover ? title : '';
      cover.loading = 'lazy';
      cover.decoding = 'async';
      cover.referrerPolicy = 'no-referrer';
      const media = zoomCover ? window.QQViewers.photoTrigger(cover) : cover;
      cover.addEventListener('error', () => media.remove(), {once: true});
      (zoomCover ? box : main).append(media);
      cover.src = src;
    }
    main.append(heading);
    if (description) main.append(description);
    box.append(main);
    const footer = element('div', 'shared-card-source');
    if (part.source && part.source !== title) footer.append(textElement('span', '', part.source));
    if (url) footer.append(shareLink(url, '分享链接 ↗'));
    if (footer.childElementCount) box.append(footer);
    return box;
  }

  function keyboard(part) {
    const panel = element('div', 'chat-keyboard');
    for (const row of part.rows || []) {
      const line = element('div', 'chat-keyboard-row');
      for (const item of row) {
        if (!item.label) continue;
        const url = webUrl(item.url);
        const key = url ? externalLink(url, item.label) : textElement('span', '', item.label);
        key.className = 'chat-key';
        if (!url) key.title = '这项操作需要在 QQ 客户端中使用';
        line.append(key);
      }
      if (line.childElementCount) panel.append(line);
    }
    if (!panel.childElementCount) panel.append(linkedText(part.text || '此记录未附按钮名称'));
    return panel;
  }

  function forwarded(part, bridge, sticker, avatar, context) {
    const title = part.title || '聊天记录';
    const heading = textElement('strong', 'shared-card-title', title);
    const preview = part.preview?.length ? part.preview : (part.rows || []).slice(0, 3).map(row =>
      (row.sender ? row.sender + '：' : '') + (row.text || '消息'));
    const lines = preview.slice(0, 3).join('\n') || part.summary || '查看转发内容';
    const summary = textElement('span', 'forward-card-preview', lines);
    const hasLinks = heading.querySelector('a') || summary.querySelector('a');
    const box = element(hasLinks ? 'div' : 'button', 'shared-card forward-card');
    const trigger = hasLinks ? element('button', 'card-hit-target') : box;
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'dialog');
    if (hasLinks) {
      trigger.setAttribute('aria-label', '打开' + title);
      box.append(trigger);
    }
    box.append(heading, summary);
    const foot = element('span', 'forward-card-foot', '聊天记录');
    const arrow = element('span', '', '›');
    arrow.setAttribute('aria-hidden','true');
    foot.append(arrow);
    box.append(foot);
    box.addEventListener('click', event => {
      if (event.target.closest('a')) return;
      window.QQViewers.openRecord(part, {
        bridge, avatar, render: child => render(child, bridge, sticker, avatar, true, context)
      }, trigger);
    });
    return box;
  }

  function render(part, bridge, sticker, avatar, inRecord = false, context = null) {
    switch (part.type) {
      case 'mface': return sticker(part);
      case 'image': return picture(part.src, part.alt || part.text, part.fallbackSrc);
      case 'video': return videoPart(part);
      case 'markdown': return markdownBlock(part.content || part.text || '');
      case 'card': return card(part, inRecord, context);
      case 'keyboard': return keyboard(part);
      case 'forward': return forwarded(part, bridge, sticker, avatar, context);
      default: return linkedText(part.text || '');
    }
  }

  window.QQRichMessages = {
    render, linkedText, mediaLoading,
    setImageHosts(hosts) { imageHosts = new Set(Array.isArray(hosts) ? hosts : []); }
  };
})();
