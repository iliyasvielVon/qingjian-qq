(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const demo = window.QQDemo;
  const colors = ['pine', 'blue', 'ochre', 'plum', 'clay', 'olive'];
  let chats = [], active = '', mode = 'demo', filter = 'all', self, link = null;
  let version = 0, connecting = null, managed = false;
  let reconnectTarget = null, retryTimer = null, retryDelay = 1000, backgroundCandidate = null;
  function rememberManaged(value) { try { if (value) sessionStorage.setItem('qingjian.managed','1'); else sessionStorage.removeItem('qingjian.managed'); } catch {} }
  const search = el('search'), list = el('conversations'), messages = el('messages');
  const draft = el('draft'), dialog = el('connection-dialog');
  const timeLabel = value => new Date(value).toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
  function dayLabel(value) {
    const date = new Date(value), today = new Date(), yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return '今天';
    if (date.toDateString() === yesterday.toDateString()) return '昨天';
    return date.toLocaleDateString('zh-CN', {month:'long',day:'numeric'});
  }
  function rowTime(value) { return dayLabel(value) === '今天' ? timeLabel(value) : dayLabel(value); }
  const findChat = id => chats.find(chat => chat.id === id);
  const current = () => findChat(active);
  const canComposeRich = chat => Boolean(chat && mode==='live' && link?.usesServerDesktop && link.session?.profile?.qingjian_background_session);
  const composer=window.QQComposer.attach(draft,current,canComposeRich,syncSend);
  function initials(name) { return Array.from(name || '聊').slice(-1)[0]; }
  const avatarRetryAfter = new Map();
  function avatarUrl(id) {
    const match = /^(?:([ug]):)?([1-9]\d{0,15})$/.exec(String(id || ''));
    if (!match || !Number.isSafeInteger(Number(match[2]))) return '';
    const number = match[2];
    return match[1] === 'g'
      ? 'https://p.qlogo.cn/gh/' + number + '/' + number + '/100'
      : 'https://q1.qlogo.cn/g?b=qq&nk=' + number + '&s=100';
  }
  function avatar(node, item) {
    const seed = [...String(item.id || item.name)].reduce((sum, c) => sum + c.codePointAt(0), 0);
    node.classList.add('avatar');
    for (const color of colors) node.classList.remove('av-' + color);
    node.classList.add('av-' + colors[seed % colors.length]);
    node.dataset.kind = item.avatarKind || '';
    node.style.backgroundColor = mode === 'demo' ? item.color || '' : '';
    node.style.color = mode === 'demo' ? item.ink || '' : '';
    node.setAttribute('aria-hidden', 'true');
    const url = mode === 'demo' ? '' : avatarUrl(item.id);
    if (url && node.querySelector('img')?.src === url) return;
    node.textContent = item.initials || initials(item.name);
    if (!url || avatarRetryAfter.get(url) > Date.now()) return;

    const image = make('img', 'avatar-photo');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    const sessionVersion = version;
    image.addEventListener('load', () => {
      if (sessionVersion !== version || image.parentNode !== node) return;
      avatarRetryAfter.delete(url);
      image.classList.add('loaded');
      node.replaceChildren(image);
    }, {once: true});
    image.addEventListener('error', () => {
      if (sessionVersion !== version || image.parentNode !== node) return;
      avatarRetryAfter.set(url, Date.now() + 60000);
      image.remove();
    }, {once: true});
    node.append(image);
    image.src = url;
  }
  function subtitle(chat) {
    return chat.subtitle || (chat.type === 'group' ? (chat.memberCount ? chat.memberCount + ' 位成员' : 'QQ 群聊') : 'QQ 好友');
  }
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function syncOrder(container, nodes) {
    if (!container.firstChild) {
      const fragment = document.createDocumentFragment();
      for (const node of nodes) fragment.append(node);
      container.append(fragment);
      return;
    }
    const wanted = new Set(nodes);
    for (let child = container.firstChild; child;) {
      const next = child.nextSibling;
      if (!wanted.has(child)) child.remove();
      child = next;
    }
    let cursor = container.firstChild;
    for (const node of nodes) {
      if (node === cursor) cursor = cursor.nextSibling;
      else container.insertBefore(node, cursor);
    }
  }

  const conversationRows = new WeakMap();
  const emptyList = make('p', 'empty-state');
  function conversationRow(chat, today) {
    let view = conversationRows.get(chat);
    if (!view || view.version !== version) {
      const row = make('button','conversation'), face = make('span','avatar');
      row.type = 'button'; row.dataset.id = chat.id;
      const body = make('span','conversation-copy'), top = make('span','conversation-top');
      const bottom = make('span','conversation-bottom'), badge = make('span','unread');
      const title = make('span','conversation-name'), stamp = make('time','conversation-time');
      const preview = make('span','conversation-preview');
      top.append(title,stamp); bottom.append(preview); body.append(top,bottom); row.append(face,body);
      view = {row,face,title,stamp,preview,bottom,badge,version};
      conversationRows.set(chat,view);
    }
    const last = chat.messages.at(-1);
    if (view.name !== chat.name || view.initials !== chat.initials || view.avatarKind !== chat.avatarKind ||
        (view.avatarUrl && avatarRetryAfter.has(view.avatarUrl) && avatarRetryAfter.get(view.avatarUrl) <= Date.now() && !view.face.querySelector('img'))) {
      view.name = chat.name; view.initials = chat.initials; view.avatarKind = chat.avatarKind;
      view.avatarUrl = mode === 'demo' ? '' : avatarUrl(chat.id);
      avatar(view.face, chat); setText(view.title, chat.name);
    }
    if (view.time !== last?.time || view.today !== today) {
      view.time = last?.time; view.today = today;
      setText(view.stamp, last ? rowTime(last.time) : '');
    }
    setText(view.preview, last ? (chat.type === 'group' && !last.own ? last.senderName + '：' : '') + last.text : subtitle(chat));
    if (chat.unread > 0) {
      setText(view.badge, chat.unread > 99 ? '99+' : String(chat.unread));
      if (!view.badge.parentNode) view.bottom.append(view.badge);
    } else if (view.badge.parentNode) view.badge.remove();
    const selected = chat.id === active;
    if (view.selected !== selected) {
      view.selected = selected; view.row.classList.toggle('active',selected);
      view.row.setAttribute('aria-pressed',String(selected));
    }
    return view.row;
  }
  function renderList() {
    const needle = search.value.trim().toLowerCase(), today = new Date().toDateString();
    const shown = chats.filter(c => (filter === 'all' || c.type === filter) &&
      (!needle || [c.name,c.nickname,c.remark,c.id.slice(2)].some(v => String(v || '').toLowerCase().includes(needle))));
    setText(el('chat-count'), String(shown.length));
    if (!shown.length) setText(emptyList, needle ? '没有找到匹配的会话' : '暂无会话');
    syncOrder(list, shown.length ? shown.map(chat => conversationRow(chat,today)) : [emptyList]);
  }
  function syncSend() {
    draft.disabled = !active;
    composer.sync(current());
    el('send-button').disabled = draft.disabled || mode === 'offline' || (!draft.value.trim() && !composer.hasFiles(current())) || Boolean(current()?.sending);
    el('composer-hint').textContent = current()?.notice || '';
  }
  async function pokeFromStage(chat, session, userId) {
    if (mode === 'demo') return {sent:false, local:true};
    const profile = link?.session?.profile;
    if (mode !== 'live' || !link?.usesServerDesktop || !session ||
        session !== profile?.qingjian_background_session || String(profile.user_id) !== self?.id) {
      throw new Error('QQ 连接已断开，这次没有发送。');
    }
    if (!chat || chat !== current() || chat.type !== 'group' || !stageEnabled(chat)) {
      throw new Error('当前群聊已切换，这次没有发送。');
    }
    return link.pokeGroupMember(chat.id, userId);
  }
  const forwarding=el('forward-picker'), forwardSearch=el('forward-search'), forwardTo=el('forward-target');
  const forwardStatus=el('forward-status'), forwardOK=el('forward-confirm');
  let forwardJob=null;
  function filterTargets(){
    if(!forwardJob)return;
    const term=forwardSearch.value.trim().toLowerCase(),selected=forwardTo.value;
    const list=chats.filter(c=>[c.name,c.nickname,c.remark,c.id.slice(2)].some(v=>String(v||'').toLowerCase().includes(term)));
    forwardTo.replaceChildren(...list.map(c=>new Option((c.type==='group'?'群聊 · ':'好友 · ')+c.name,c.id)));
    if(list.some(c=>c.id===selected))forwardTo.value=selected;else forwardTo.selectedIndex=-1;
    forwardOK.disabled=!forwardTo.value || forwardJob.busy;
  }
  function openForward(chat,msg){
    if(!canComposeRich(chat) || chat!==current() || msg.chatId!==chat.id || forwardJob)return;
    forwardJob={chat,msg,bridge:link,version,busy:false};forwardStatus.textContent='';
    forwardSearch.value='';forwardTo.replaceChildren();forwardSearch.disabled=forwardTo.disabled=false;
    el('forward-description').textContent=(msg.senderName || '群成员')+' · '+(msg.text || '消息').slice(0,120);
    filterTargets();forwarding.showModal();forwardSearch.focus();
  }
  forwarding.addEventListener('close',()=>{if(!forwardJob?.busy)forwardJob=null;});
  el('forward-cancel').addEventListener('click',()=>forwarding.close());
  forwardSearch.addEventListener('input',filterTargets);
  forwardTo.addEventListener('change',()=>{forwardOK.disabled=!forwardTo.value || Boolean(forwardJob?.busy);});
  el('forward-form').addEventListener('submit',async event=>{
    event.preventDefault();const job=forwardJob,target=findChat(forwardTo.value);
    if(!job||job.busy||!target)return;
    if(link!==job.bridge||version!==job.version||current()!==job.chat){forwardStatus.textContent='会话已切换，请重新选择原消息。';return;}
    job.busy=true;forwardSearch.disabled=forwardTo.disabled=forwardOK.disabled=true;forwardStatus.textContent='正在转发…';
    try{
      await job.bridge.forwardMessage(job.chat.id,job.msg.id,target.id);
      if(version===job.version && current()===job.chat){job.chat.notice='已转发给 '+target.name;syncSend();}
      forwarding.close();
    }catch(e){forwardStatus.textContent=e.message;}
    finally{
      job.busy=false;
      if(forwarding.open){forwardSearch.disabled=forwardTo.disabled=false;forwardOK.disabled=!forwardTo.value;}
      else forwardJob=null;
    }
  });
  const stageSettings = new Map();
  function stageKey(chat) { return JSON.stringify(['qingjian.stage', self?.id, chat.id]); }
  function stageEnabled(chat) {
    if (!self || chat?.type !== 'group') return false;
    const key = stageKey(chat);
    if (stageSettings.has(key)) return stageSettings.get(key);
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  }
  el('stage-toggle').addEventListener('click', () => {
    const chat = current();
    if (!self || chat?.type !== 'group') return;
    const key = stageKey(chat), enabled = !stageEnabled(chat);
    stageSettings.set(key, enabled);
    try { localStorage.setItem(key, enabled ? '1' : '0'); } catch {}
    renderHeader(); renderMessages(true);
  });
  function renderHeader() {
    const chat = current();
    if(forwarding.open && (forwardJob?.bridge!==link || forwardJob?.chat!==chat))forwarding.close();
    const serverScenes = mode === 'offline' ? reconnectTarget?.managed : link?.usesServerDesktop;
    const sceneAccount = mode === 'demo' ? 'demo' : (self?.id ? 'qq:' + self.id : null);
    window.groupBackgrounds.setChat(sceneAccount, chat?.type === 'group' ? chat.id : null,
      link?.session?.profile?.qingjian_background_session || null, serverScenes ? 'server' : 'local');
    el('conversation-title').textContent = chat?.name || '选择会话';
    el('conversation-subtitle').textContent = chat ? subtitle(chat) : '';
    avatar(el('conversation-avatar'), chat || {name:'聊'});
    avatar(el('self-avatar'), self || {name:'我'});
    const statusText = el('connection-status-text') || el('connection-status');
    statusText.textContent = mode === 'live' ? 'QQ 已连接' : mode === 'offline' ? '正在重连…' : '示例模式';
    el('app').dataset.mode = mode;
    el('disconnect-button').hidden = mode === 'demo';
    const session = link?.session?.profile?.qingjian_background_session || null;
    const enabled = Boolean(serverScenes && stageEnabled(chat));
    el('stage-toggle').hidden = !(serverScenes && chat?.type === 'group');
    window.qingjianStage.setChat({enabled, account:sceneAccount, group:enabled ? chat.id.slice(2) : null, session,
      selfId:self?.id, onPoke:userId => pokeFromStage(chat, session, userId),
      onReply:canComposeRich(chat)?msg=>composer.reply(chat,msg):null,
      onForward:canComposeRich(chat)?msg=>openForward(chat,msg):null,
      onMention:canComposeRich(chat)?(uid,name)=>composer.mention(chat,uid,name):null});
    refreshGroupWatch();
    syncSend();
  }
  const stickerFormats = new Map();

  function stickerPart(part) {
    const wrapper = make('span', 'chat-sticker');
    if (!part.id) {
      wrapper.append(make('span', 'chat-sticker-caption', part.text));
      return wrapper;
    }

    const id = part.id;
    const base = 'https://gxh.vip.qq.com/club/item/parcel/item/' + id.slice(0, 2) + '/' + id + '/';
    const image = make('img', 'chat-sticker-image');
    image.alt = part.text;
    image.title = part.text;
    image.width = 128;
    image.height = 128;
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    let currentFormat;

    function showImage(format) {
      currentFormat = format;
      stickerFormats.set(id, format);
      wrapper.replaceChildren(window.QQViewers.photoTrigger(image));
      image.src = base + (format === 'png' ? '300x300.png' : 'raw300.gif');
    }
    function showFallback() {
      const caption = make('span', 'chat-sticker-caption', part.text);
      const load = make('button', 'chat-sticker-load', '重新加载表情');
      load.type = 'button';
      load.addEventListener('click', () => showImage('gif'));
      wrapper.replaceChildren(caption, load);
    }
    image.addEventListener('error', () => {
      if (currentFormat === 'gif') showImage('png');
      else {
        stickerFormats.set(id, 'failed');
        showFallback();
      }
    });

    const previous = stickerFormats.get(id);
    if (previous === 'failed') showFallback();
    else showImage(previous || 'gif');
    return wrapper;
  }

  function messageBubble(msg) {
    const bubble = make('div', 'bubble');
    if (!msg.parts?.length) {
      bubble.append(window.QQRichMessages.linkedText(msg.text));
      return bubble;
    }
    if (msg.parts.every(part => part.type === 'mface')) bubble.classList.add('sticker-only');
    if (msg.parts.length === 1 && ['image', 'video', 'card', 'forward'].includes(msg.parts[0].type)) bubble.classList.add('rich-only');
    const context = {
      source: [current()?.name, dayLabel(msg.time) + ' ' + timeLabel(msg.time), msg.own ? '我' : msg.senderName].filter(Boolean).join(' · ')
    };
    for (const part of msg.parts) bubble.append(window.QQRichMessages.render(part, link, stickerPart, avatar, false, context));
    return bubble;
  }

  // Images and forwarded conversations can acquire their final height after the list is drawn.
  let followLatest = true;
  messages.addEventListener('scroll', () => {
    followLatest = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 36;
  }, {passive: true});
  function keepLatestVisible() {
    if (followLatest) messages.scrollTop = messages.scrollHeight;
  }
  messages.addEventListener('load', event => {
    if (event.target.matches?.('.content-photo, .shared-card-cover')) keepLatestVisible();
  }, true);
  messages.addEventListener('chat-layout', keepLatestVisible);

  let readFrame=0;
  function updateSeen() {
    readFrame=0;
    const chat=current(), latest=chat?.messages.at(-1);
    const showing=Boolean(chat && latest && chat.loaded && !chat.loading &&
      (!matchMedia('(max-width:700px)').matches || el('app').dataset.mobileView!=='list'));
    let visibleLatest=false;
    if(showing){
      if(document.querySelector('main.chat.qingjian-stage')) visibleLatest=window.qingjianStage.visibleMessageId()===String(latest.id);
      else {
        const row=messages.querySelector('.message:last-child'), frame=messages.getBoundingClientRect(), r=row?.getBoundingClientRect();
        visibleLatest=Boolean(row && row.dataset.messageId===String(latest.id) && r && frame.height>0 &&
          r.top<frame.bottom && r.bottom>frame.top && messages.scrollHeight-messages.clientHeight-messages.scrollTop<38);
      }
    }
    window.QQReadReceipts.observe({bridge:link,account:self?.id,chatId:chat?.id,latestId:latest?.id,
      visibleLatest,enabled:mode==='live' && Boolean(link?.usesServerDesktop)});
  }
  function queueSeen(){if(!readFrame)readFrame=requestAnimationFrame(updateSeen);}
  messages.addEventListener('scroll',queueSeen,{passive:true});
  for(const event of ['qingjian-read-view','resize','focus'])window.addEventListener(event,queueSeen);
  for(const event of ['click','close','visibilitychange','qingjian-board-layout','qingjian-actor-layout'])document.addEventListener(event,queueSeen,true);

  function makeMessageRow(chat, msg) {
    const row = make('article','message' + (msg.own ? ' own' : ' incoming'));
    row.dataset.messageId = String(msg.id);
    const face = make('span','avatar');
    const person = msg.own ? self : (findChat('u:' + msg.senderId) || {id:msg.senderId,name:msg.senderName});
    avatar(face, person);
    const main = make('div','message-main'), meta = make('div','message-meta');
    meta.append(make('span','sender-name',msg.own ? '我' : msg.senderName || chat.name),
                make('time','message-time',timeLabel(msg.time)));
    if(chat.type==='group' && msg.senderTitle)meta.prepend(make('span','member-title',msg.senderTitle));
    main.append(meta, messageBubble(msg));
    row.append(face, main);
    return row;
  }

  let messageView = null;
  function renderMessages(scrollEnd = true, liveId = null, restoring = false) {
    queueSeen();
    if (scrollEnd) followLatest = true;
    const chat = current();
    if (window.qingjianStage.render(chat?.messages || [], messageBubble, {loading:chat?.loading, notice:chat?.notice, liveId, restoring})) {
      messageView = null;
      return;
    }
    if (!messageView || messageView.chat !== chat || messageView.version !== version) {
      messageView = {chat, version, rows:new Map(), separators:new Map(), empty:make('p','empty-state')};
    }
    if (!chat?.messages.length) {
      messageView.rows.clear();
      messageView.separators.clear();
      setText(messageView.empty, !chat ? '从会话列表选择好友或群聊' : chat.loading ? '正在读取历史消息…' : chat.notice || '暂无消息');
      if (messages.firstChild !== messageView.empty) messages.replaceChildren(messageView.empty);
      return;
    }
    const ordered = [], rows = new Map(), separators = new Map();
    for (const msg of chat.messages) {
      const day = new Date(msg.time).toDateString();
      if (!separators.has(day)) {
        const divider = messageView.separators.get(day) || make('div','date-separator');
        setText(divider, dayLabel(msg.time));
        separators.set(day, divider);
        ordered.push(divider);
      }
      let entry = messageView.rows.get(msg.id);
      if (!entry || entry.message !== msg) entry = {message:msg, node:makeMessageRow(chat,msg)};
      rows.set(msg.id, entry);
      ordered.push(entry.node);
    }
    messageView.rows = rows;
    messageView.separators = separators;
    syncOrder(messages, ordered);
    if (scrollEnd) messages.scrollTop = messages.scrollHeight;
  }
  window.addEventListener('qingjian-stage-render', () => renderMessages(true));
  function merge(chat, incoming) {
    const known = new Map(chat.messages.map(msg => [msg.id,msg]));
    for (const msg of incoming) {
      const previous = known.get(msg.id);
      // A second copy of an event can arrive after the richer history row.
      known.set(msg.id,previous?{...msg,sequence:msg.sequence || previous.sequence,
        senderTitle:msg.senderTitle ?? previous.senderTitle,senderRole:msg.senderRole ?? previous.senderRole}:msg);
    }
    chat.messages = [...known.values()].sort(QQBridge.compareMessages);
  }
  function receive(msg, restoring = false) {
    if (pageAway || document.hidden) refreshGroupWatch();
    let chat = findChat(msg.chatId);
    if (!chat) {
      chat = {id:msg.chatId, name:msg.chatId.startsWith('g:') ? '群 ' + msg.chatId.slice(2) : msg.senderName,
              type:msg.chatId.startsWith('g:') ? 'group' : 'friend', messages:[], unread:0};
      chats.unshift(chat);
    }
    const duplicate = chat.messages.some(m => m.id === msg.id);
    merge(chat,[msg]);
    if (!duplicate && !msg.own && (msg.chatId !== active || (matchMedia('(max-width: 700px)').matches && el('app').dataset.mobileView === 'list'))) chat.unread = (chat.unread || 0) + 1;
    if (!duplicate) { chats = [chat,...chats.filter(other => other !== chat)]; }
    renderList();
    if (active === chat.id) {
      if ((pageAway || document.hidden) && pausedGroup?.chat === chat) return;
      const nearEnd = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 90;
      renderMessages(nearEnd || msg.own, duplicate || restoring ? null : msg.id, restoring);
    }
  }
  function select(id, navigate = true) {
    const chat = findChat(id); if (!chat) return;
    active = id; chat.unread = 0;
    if (navigate) el('app').dataset.mobileView = 'chat';
    draft.value = chat.draft || '';
    renderHeader(); renderList(); renderMessages();
    loadHistory(chat);
  }
  const groupSyncInterval = 5000;
  let groupWatch = null, pausedGroup = null, pageAway = false;
  const managedGroup = chat => Boolean(link?.usesServerDesktop && stageEnabled(chat));
  const watching = watch => groupWatch === watch && watch.link === link && watch.chat === current() && !pageAway && !document.hidden;

  async function groupRows(session, chat, count, anchor, valid) {
    let pageSize = count;
    let page = await session.history(chat.id, {count:pageSize});
    const rows = new Map(page.map(msg => [msg.id, msg]));
    // OpenQQ 0.5 resolves a previously returned message ID in message_seq to the
    // original NT message. Its backwards page includes the anchor itself.
    while (valid() && anchor && page.length && !rows.has(anchor.id) && page[0].time >= anchor.time) {
      if (!anchor.id && page.length < pageSize) break;
      const cursor = Number(page[0].id);
      if (!Number.isSafeInteger(cursor) || cursor < 1) break;
      pageSize = 80;
      page = await session.history(chat.id, {count:pageSize, beforeId:cursor});
      const previousSize = rows.size;
      for (const msg of page) rows.set(msg.id, msg);
      if (rows.size === previousSize) break;
    }
    return [...rows.values()].sort(QQBridge.compareMessages);
  }

  function rememberHistoryTail(chat, rows) {
    const tail = rows.at(-1);
    // Only advance the catch-up cursor with history confirmed by QQ. A newer live
    // packet or local ACK can arrive beyond a gap that the next poll must still fill.
    if (tail && (!chat.syncCursor?.id || QQBridge.compareMessages(tail, chat.syncCursor) >= 0)) chat.syncCursor = tail;
    else if (!chat.syncCursor) chat.syncCursor = {id:null, time:Math.floor(Date.now()/1000)*1000};
  }

  function refreshGroupWatch() {
    const chat = current();
    const mobileList = matchMedia('(max-width: 700px)').matches &&
      el('app').dataset.mobileView === 'list' && el('app').dataset.sidebar !== 'collapsed';
    const enabled = mode === 'live' && managedGroup(chat) && !chat.historyUnsupported &&
      !document.hidden && !pageAway && !mobileList;
    if (enabled && groupWatch?.link === link && groupWatch.chat === chat) return;
    if (groupWatch && (pageAway || document.hidden) && groupWatch.link === link && groupWatch.chat === chat) {
      pausedGroup = {link, chat, at:Date.now(), lastId:chat.messages.at(-1)?.id};
    } else if (pausedGroup && (pausedGroup.link !== link || pausedGroup.chat !== chat || mobileList)) {
      pausedGroup = null;
    }
    clearTimeout(groupWatch?.timer);
    groupWatch = null;
    if (!enabled) return;
    // Returning from sending on a phone should still voice the latest new line.
    // A fresh selection, new connection or long absence restores the saved view quietly.
    const paused = pausedGroup;
    pausedGroup = null;
    const elapsed = paused ? Date.now() - paused.at : Infinity;
    const quickReturn = elapsed >= 0 && elapsed <= 120000;
    const watch = {link, chat, delay:groupSyncInterval, restoreFirst:!!chat.loaded && !quickReturn, timer:null};
    groupWatch = watch;
    const latestId = chat.messages.at(-1)?.id;
    if (paused && latestId && latestId !== paused.lastId) {
      renderMessages(followLatest, quickReturn ? latestId : null, !quickReturn);
    }
    watch.timer = setTimeout(() => pollGroup(watch), chat.loaded ? 0 : groupSyncInterval);
  }

  async function pollGroup(watch) {
    if (!watching(watch)) return;
    const {chat, link:session} = watch;
    try {
      if (chat.loading || chat.polling) return;
      if (!chat.loaded) {
        await loadHistory(chat);
        watch.delay = chat.loaded ? groupSyncInterval : Math.min(watch.delay * 2, 30000);
        return;
      }
      chat.polling = watch;
      const rows = await groupRows(session, chat, 8, chat.syncCursor, () => watching(watch));
      if (!watching(watch)) return;
      rememberHistoryTail(chat, rows);
      const known = new Map(chat.messages.map(msg => [msg.id, msg]));
      const changed = rows.filter(msg => {
        const old = known.get(msg.id);
        return !old || (msg.sequence && old.sequence !== msg.sequence) || old.time !== msg.time ||
          old.senderId !== msg.senderId || old.senderName !== msg.senderName ||
          (msg.senderTitle!==undefined && old.senderTitle!==msg.senderTitle) ||
          (msg.senderRole!==undefined && old.senderRole!==msg.senderRole);
      });
      if (changed.length) {
        const previousTailId = chat.messages.at(-1)?.id;
        merge(chat, changed);
        const latestId = chat.messages.at(-1).id;
        const live = !watch.restoreFirst && !known.has(latestId);
        renderList();
        renderMessages(followLatest, live ? latestId : null, !live && previousTailId !== latestId);
      }
      watch.restoreFirst = false;
      watch.delay = groupSyncInterval;
    } catch (error) {
      if (error.code === 'NO_HISTORY' && watching(watch)) chat.historyUnsupported = true;
      watch.delay = Math.min(watch.delay * 2, 30000);
    } finally {
      if (chat.polling === watch) chat.polling = null;
      if (watching(watch)) {
        if (chat.historyUnsupported) refreshGroupWatch();
        else watch.timer = setTimeout(() => pollGroup(watch), watch.delay);
      }
    }
  }

  async function loadHistory(chat) {
    if (mode !== 'live' || chat.loaded || chat.loading || chat.historyUnsupported) return;
    chat.loading = true;
    if (!chat.sendUncertain) chat.notice = '';
    if (active === chat.id) renderMessages(false);
    const session = link;
    const isGroup = managedGroup(chat);
    const valid = () => session === link && (!isGroup || current() === chat);
    try {
      const rows = isGroup ? await groupRows(session, chat, 40, chat.syncCursor, valid) : await session.history(chat.id);
      if (!valid()) return;
      if (isGroup) rememberHistoryTail(chat, rows);
      merge(chat, rows); chat.loaded = true;
    } catch (error) {
      if (valid()) {
        chat.notice = error.message;
        chat.historyUnsupported = error.code === 'NO_HISTORY';
      }
    } finally {
      if (session === link) {
        chat.loading = false;
        if (valid()) {
          renderList();
          if (active === chat.id) { syncSend(); renderMessages(followLatest, null, true); }
          if (chat.historyUnsupported) refreshGroupWatch();
        }
      }
    }
  }
  function setFilter(next) {
    filter = next;
    for (const b of el('filters').querySelectorAll('[data-filter]')) {
      b.classList.toggle('active', b.dataset.filter === next);
      b.setAttribute('aria-pressed', String(b.dataset.filter === next));
    }
    el('nav-contacts')?.classList.toggle('active',next === 'friend');
    el('nav-chat')?.classList.toggle('active',next !== 'friend');
    renderList();
  }
  function resetDemo(forget = true) {
    window.QQViewers.closeAll();
    avatarRetryAfter.clear();
    stickerFormats.clear();
    if (forget) rememberManaged(false);
    reconnectTarget = null; cancelRetry(); backgroundCandidate = null;
    ++version; connecting?.close(); connecting = null; link?.close(); link = null;
    mode = 'demo'; self = {...demo.self};
    chats = demo.chats.map(c => ({...c,messages:[...c.messages]}));
    search.value = ''; setFilter('all'); select(chats[0].id,false);
    el('token').value = ''; el('connection-error').textContent = '';
    el('connect-button').disabled = false; el('managed-button').disabled = false;
  }
  function openSettings() {
    refreshStatus(false);
    el('connection-error').textContent = '';
    if (!dialog.open) dialog.showModal();
  }
  function cancelRetry() {
    clearTimeout(retryTimer);
    retryTimer = null;
    retryDelay = 1000;
  }
  function scheduleRetry() {
    if (!reconnectTarget || retryTimer !== null || connecting || mode !== 'offline') return;
    const target = reconnectTarget;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (target === reconnectTarget) connect(target.managed, target);
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  }
  function checkConnection() {
    if (link) { link.probe(); return; }
    if (!reconnectTarget || connecting || mode !== 'offline') return;
    cancelRetry();
    connect(reconnectTarget.managed, reconnectTarget);
  }
  function makeTarget(managedConnection) {
    return {
      managed: managedConnection,
      endpoint: managedConnection ? (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/onebot' : el('server-url').value.trim(),
      token: managedConnection ? '' : el('token').value.trim()
    };
  }
  async function connect(managedConnection, retryTarget = null) {
    if (connecting) return;
    if (!retryTarget) cancelRetry();
    const target = retryTarget || makeTarget(managedConnection);
    const before = version;
    const early = [];
    const candidate = new QQBridge({
      onEvent(msg) { if (link === candidate) receive(msg); else if (connecting === candidate) early.push(msg); },
      onClose() {
        if (link !== candidate) return;
        link = null; mode = 'offline';
        for (const chat of chats) chat.loading = false;
        renderHeader();
        scheduleRetry();
      }
    });
    candidate.usesServerDesktop = managedConnection;
    connecting = candidate;
    if (retryTarget) backgroundCandidate = candidate;
    el('connection-error').textContent = retryTarget ? '正在重新连接 QQ…' : '正在连接 QQ…';
    el('connect-button').disabled = true; el('managed-button').disabled = true;
    try {
      const profile = await candidate.connect(target.endpoint, target.token);
      const contacts = await candidate.list();
      if (version !== before || connecting !== candidate || !candidate.session?.profile) { candidate.close(); return; }
      const userId = String(profile.user_id);
      const resuming = Boolean(retryTarget && mode === 'offline' && self?.id === userId);
      cancelRetry(); reconnectTarget = target;
      avatarRetryAfter.clear();
      window.QQViewers.closeAll();
      link?.close(); link = candidate; mode = 'live'; ++version;
      self = {id:userId, name:String(profile.nickname || userId)};
      if (resuming) {
        const byId = new Map(chats.map(chat => [chat.id, chat]));
        for (const contact of contacts) {
          const chat = byId.get(contact.id);
          if (chat) Object.assign(chat, contact);
          else chats.push({...contact, messages:[], unread:0});
        }
        for (const chat of chats) { chat.loaded = false; chat.loading = false; chat.historyUnsupported = false; }
        if (!current() && chats.length) active = chats[0].id;
        draft.value = current()?.draft || '';
      } else {
        stickerFormats.clear();
        chats = contacts.map(c => ({...c,messages:[],unread:0})); active = ''; draft.value = ''; search.value = '';
      }
      for (const msg of early) receive(msg, resuming);
      if (resuming) {
        renderHeader(); renderList(); renderMessages(followLatest);
        if (current()) loadHistory(current());
      } else {
        setFilter('all');
        if (chats.length) select(chats[0].id,false);
        else { renderHeader(); renderMessages(); }
      }
      rememberManaged(managedConnection); el('token').value = ''; el('connection-error').textContent = '';
      if (!retryTarget && dialog.open) dialog.close();
    } catch (error) {
      candidate.close();
      if (version === before) {
        el('connection-error').textContent = retryTarget ? '暂时连不上 QQ，将自动重试。' :
          (managedConnection ? '尚未连接到个人 QQ。请先在消息服务中扫码登录，再重试。' + error.message : error.message);
      }
    } finally {
      if (backgroundCandidate === candidate) backgroundCandidate = null;
      if (connecting === candidate) {
        connecting = null;
        el('connect-button').disabled = false; el('managed-button').disabled = false;
        scheduleRetry();
      }
    }
  }
  window.addEventListener('online', checkConnection);
  window.addEventListener('pagehide', () => { pageAway = true; refreshGroupWatch(); });
  window.addEventListener('pageshow', event => {
    pageAway = false; refreshGroupWatch();
    if (event.persisted) checkConnection();
  });
  document.addEventListener('visibilitychange', () => {
    refreshGroupWatch();
    if (!document.hidden) checkConnection();
  });
  new MutationObserver(refreshGroupWatch).observe(el('app'), {attributes:true, attributeFilter:['data-mobile-view','data-sidebar']});
  matchMedia('(max-width: 700px)').addEventListener('change', refreshGroupWatch);
  list.addEventListener('click',e => { const b = e.target.closest('[data-id]'); if (b) select(b.dataset.id); });
  search.addEventListener('input',renderList);
  el('filters').addEventListener('click',e => { const b=e.target.closest('[data-filter]'); if(b)setFilter(b.dataset.filter); });
  for (const id of ['connection-button','connection-status','profile-button']) el(id)?.addEventListener('click',openSettings);
  el('close-dialog').addEventListener('click',() => dialog.close());
  dialog.addEventListener('close',() => {
    el('token').value='';
    if (connecting && connecting !== backgroundCandidate) connecting.close();
  });
  dialog.addEventListener('click',e => { if(e.target===dialog) dialog.close(); });
  el('demo-button').addEventListener('click',() => { resetDemo(); dialog.close(); });
  el('disconnect-button').addEventListener('click',() => { resetDemo(); dialog.close(); });
  el('connect-form').addEventListener('submit',e => { e.preventDefault(); connect(false); });
  el('managed-button').addEventListener('click',() => connect(true));
  el('back-button').addEventListener('click',() => { el('app').dataset.mobileView = 'list'; search.focus(); });
  el('nav-chat')?.addEventListener('click',() => { search.value=''; setFilter('all'); el('app').dataset.mobileView='list'; });
  el('nav-contacts')?.addEventListener('click',() => { search.value=''; setFilter('friend'); el('app').dataset.mobileView='list'; });
  draft.addEventListener('input',() => { if(current())current().draft = draft.value; syncSend(); });
  draft.addEventListener('keydown',e => {
    if(e.key==='Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229) {
      e.preventDefault(); if(!el('send-button').disabled) el('composer').requestSubmit();
    }
  });
  el('composer').addEventListener('submit',async e => {
    e.preventDefault();
    const chat=current(),raw=draft.value, atVersion=version, source=link;
    if(!chat || chat.sending || mode==='offline' || (!raw.trim() && !composer.hasFiles(chat)))return;
    if(raw.length>10000){chat.notice='消息超过一万字，请分段发送。';syncSend();return;}
    let snapshot,submitted=false;
    try {
      snapshot=composer.snapshot(chat,raw);
      chat.sending=true;chat.sendUncertain=false;chat.notice='';
      composer.refresh(chat);syncSend();
      let msg;
      if(mode==='demo') {
        msg={id:'demo-'+Date.now()+'-'+Math.random(),chatId:chat.id,senderId:self.id,senderName:self.name,
          text:raw.trim(),time:Date.now(),own:true};
      } else {
        const parts=await composer.wire(snapshot,chat,source,note=>{chat.notice=note;if(current()===chat)syncSend();});
        if(atVersion!==version || source!==link)return;
        if(snapshot.files.length){chat.notice='正在发送，等待 QQ 确认…';if(current()===chat)syncSend();}
        submitted=true;
        msg=await source.sendParts(chat.id,parts,snapshot.display);
      }
      if(version!==atVersion || findChat(chat.id)!==chat)return;
      composer.sent(chat,snapshot);chat.notice='';
      if(stageEnabled(chat))msg.time=Math.floor(msg.time/1000)*1000;
      if(!chat.messages.some(existing=>existing.id===msg.id))receive(msg);
      if(snapshot.files.length && source) {
        // A QQ ACK may only carry an ID. Recover the server-renderable original without sending twice.
        source.history(chat.id,{count:8}).then(rows=>{
          if(source!==link||findChat(chat.id)!==chat)return;
          const original=rows.find(row=>row.id===msg.id);
          if(!original)return;
          merge(chat,[original]);renderList();if(current()===chat)renderMessages(false);
        }).catch(()=>{});
      }
    } catch(error) {
      if(version===atVersion){chat.notice=error.message;chat.sendUncertain=submitted;}
    } finally {
      chat.sending=false;
      if(current()===chat){composer.refresh(chat);syncSend();}
    }
  });
  el('emoji-button').addEventListener('click',() => {
    const panel=el('emoji-panel'); panel.hidden=!panel.hidden; el('emoji-button').setAttribute('aria-expanded',String(!panel.hidden));
  });
  el('emoji-panel').addEventListener('click',e => {
    const emoji=e.target.closest('[data-emoji]'); if(!emoji || draft.disabled)return;
    draft.setRangeText(emoji.dataset.emoji,draft.selectionStart,draft.selectionEnd,'end');
    draft.dispatchEvent(new Event('input')); el('emoji-panel').hidden=true; el('emoji-button').setAttribute('aria-expanded','false'); draft.focus();
  });
  async function refreshStatus(resume) {
    if (!['http:','https:'].includes(location.protocol)) return;
    const before = version;
    try {
      const response=await fetch('api/status',{cache:'no-store',credentials:'same-origin'});
      if (!response.ok) return;
      const state = await response.json();
      if (!state.managed) return;
      if (Array.isArray(state.imageHosts)) window.QQRichMessages.setImageHosts(state.imageHosts);
      managed=true;
      el('connect-form').hidden=true;
      el('managed-button').hidden=false;
      el('connection-note').textContent = state.gatewayReachable ?
        '使用本机消息网关中已登录的 QQ 连接好友和群聊。' : '请先启动本机消息网关，然后连接 QQ。';
      if (resume && version === before && mode==='demo' && !connecting) {
        let previous=false; try { previous=sessionStorage.getItem('qingjian.managed')==='1'; } catch {}
        if (previous) {
          reconnectTarget = makeTarget(true); mode = 'offline'; self = null; active = ''; chats = []; draft.value = '';
          renderHeader(); renderList(); renderMessages();
          connect(true, reconnectTarget);
        }
      }
    } catch {}
  }
  resetDemo(false);
  refreshStatus(true);
})();
