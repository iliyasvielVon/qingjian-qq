(() => {
  'use strict';

  const timeoutMs = 12000;
  const heartbeatMs = 25000;
  const probeCooldownMs = 5000;
  const segmentLabels = {
    image: '图片', record: '语音', video: '视频', file: '文件', face: '表情',
    reply: '引用', forward: '合并转发', json: '卡片', xml: '卡片', share: '分享',
    location: '位置', poke: '戳一戳', dice: '骰子', rps: '猜拳', music: '音乐'
  };

  function segmentText(type, data = {}) {
    if (type === 'text') return String(data.text ?? '');
    if (type === 'face') return ({14:'[微笑]',13:'[呲牙]',9:'[大哭]',76:'[赞]'})[data.id] || '[QQ 表情]';
    if (type === 'file') return '[文件]' + (data.name || data.file_name ? ' ' + String(data.name || data.file_name).slice(0,255) : '');
    if (type === 'at') return data.qq === 'all' ? '@全体成员' : '@' + String(data.name || data.qq || '成员');
    return '[' + (segmentLabels[type] || '消息') + ']';
  }

  const shortText = value => typeof value === 'string' ? value.trim().slice(0, 4000) : '';

  function webLink(value) {
    const raw = typeof value === 'string' && value.length <= 8192 ? value.trim() : '';
    if (!/^https?:\/\//i.test(raw)) return '';
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();
      if (url.username || url.password || url.port || !/\.[a-z][a-z0-9-]+$/i.test(host)
        || /\.(?:localhost|local|localdomain|internal|test|invalid|onion|home|lan)$/.test(host)) return '';
      return url.href;
    } catch { return ''; }
  }

  function record(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function readObject(value) {
    if (record(value)) return value;
    if (typeof value !== 'string' || value.length > 512 * 1024) return null;
    try {
      const decoded = JSON.parse(value);
      return record(decoded) ? decoded : null;
    } catch { return null; }
  }

  function cardLink(...candidates) {
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || candidate.length > 8192) continue;
      let raw = candidate.trim();
      if (!raw || /[\x00-\x1f\x7f\\]/.test(raw)) continue;
      if (/^\/\/[^/]/.test(raw)) raw = 'https:' + raw;
      else if (/^m\.q\.qq\.com\/a\//i.test(raw)) raw = 'https://' + raw;
      const link = webLink(raw);
      if (link) return link;
    }
    return '';
  }

  function card(title, description, source, url = '', cover, miniApp = false) {
    title = shortText(title) || 'QQ 卡片';
    description = shortText(description);
    miniApp = miniApp || /^https?:\/\/m\.q\.qq\.com\/a\//i.test(url);
    source = shortText(source) || (miniApp ? 'QQ 小程序' : '');
    return { type: 'card', title, description: description === title ? '' : description,
      source: source === title ? '' : source, miniApp, url, cover: cardCover(cover), text: title };
  }

  function arkCard(value) {
    const obj = readObject(value);
    if (!obj) return card('QQ 卡片', '当前记录没有可读取的卡片正文。');
    const meta = record(obj.meta) ? obj.meta : {};
    const selected = typeof obj.view === 'string' && Object.hasOwn(meta, obj.view) ? meta[obj.view] : null;
    const body = [selected, meta.news, meta.music, meta.detail_1, meta.detail].find(record) || {};
    if (obj.app === 'com.tencent.multimsg') {
      const lines = Array.isArray(body.news) ? body.news.map(line => shortText(line?.text)).filter(Boolean) : [];
      const summary = shortText(body.summary);
      const title = shortText(body.source) || shortText(obj.prompt) || '聊天记录';
      return { type: 'forward', format: 'ark', id: resourceId(body.resid, body.res_id, body.uniseq, meta.detail?.resid), outerId: '', title, preview: lines.slice(0, 20),
        summary, rows: [], text: title };
    }
    const title = shortText(body.title) || shortText(obj.prompt)
      || shortText(obj.title) || shortText(obj.desc) || 'QQ 卡片';
    const detail = shortText(body.desc) || shortText(body.summary) || shortText(obj.desc);
    const source = shortText(body.tag) || shortText(body.source);
    const miniApp = /^com\.tencent\.miniapp(?:_\d+)?$/i.test(shortText(obj.app))
      || /^[1-9]\d*$/.test(String(body.miniAppId ?? body.mini_app_id ?? ''));
    const link = cardLink(body.qqdocurl, body.jumpUrl, body.jump_url, body.url,
      body.webpageUrl, body.webpage_url, obj.jumpUrl, obj.jump_url, obj.url);
    return card(title, detail, source, link, body.preview || body.cover, miniApp);
  }

  function xmlCard(value) {
    if (typeof value !== 'string' || value.length > 512 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(value))
      return card('QQ 卡片', '当前记录没有可读取的卡片正文。');
    const doc = new DOMParser().parseFromString(value, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.getElementsByTagName('parsererror').length)
      return card('QQ 卡片', '当前记录没有可读取的卡片正文。');
    const title = doc.querySelector('item title, title')?.textContent || root.getAttribute('brief');
    const summary = doc.querySelector('item summary, summary')?.textContent;
    const source = doc.querySelector('source')?.getAttribute('name');
    const cover = doc.querySelector('picture')?.getAttribute('cover');
    const link = cardLink(root.getAttribute('url'), doc.querySelector('item[url]')?.getAttribute('url'),
      doc.querySelector('item url')?.textContent);
    return card(title, summary, source, link, cover);
  }

  function cardCover(value) {
    if (typeof value !== 'string' || value.length > 8192) return '';
    const raw = value.trim();
    if (!raw) return '';
    try {
      const absolute = /^(?:https?:)?\/\//i.test(raw) ? raw.replace(/^\/\//, 'https://') : 'https://' + raw;
      const url = new URL(absolute);
      const tencentImage = url.hostname.endsWith('.qpic.cn') || url.hostname.endsWith('.gtimg.cn') || url.hostname === 'qq.ugcimg.cn';
      if (!tencentImage || url.username || url.password || url.port) return '';
      url.protocol = 'https:';
      return url.href;
    } catch { return ''; }
  }

  function markdownPart(content) {
    if (typeof content !== 'string' || !content.trim()) return { type: 'text', text: '此条 Markdown 消息没有正文' };
    content = content.replace(/\r\n?/g, '\n');
    const text = content.replace(/!\[([^\]]*)\]\([^\s)]+(?:\s+"[^"]*")?\)/g, '[图片]')
      .replace(/\[([^\]]+)\]\([^\s)]+\)/g, '$1').replace(/^ {0,3}#{1,6}\s+/gm, '')
      .replace(/[*\x60]+/g, '').trim() || '[图文消息]';
    return { type: 'markdown', content, text };
  }

  function keyboardPart(keyboard) {
    const rows = [];
    for (const row of (Array.isArray(keyboard?.rows) ? keyboard.rows : []).slice(0, 32)) {
      const buttons = [];
      for (const button of (Array.isArray(row?.buttons) ? row.buttons : []).slice(0, 32)) {
        if (!record(button)) continue;
        const render = button.render_data || button.renderData || button;
        const label = shortText(render.label) || shortText(render.visitedLabel) || shortText(render.visited_label);
        if (!label) continue;
        const action = button.action || button;
        const url = action.type === 0 || action.type === '0' ? webLink(action.data) : '';
        buttons.push(url ? { label, url } : { label });
      }
      if (buttons.length) rows.push(buttons);
    }
    return { type: 'keyboard', rows, text: rows.flat().map(button => button.label).join(' · ') || '[互动按钮]' };
  }

  function forwardPart(data, depth) {
    const rows = [];
    if (Array.isArray(data.content) && depth < 3) {
      for (const item of data.content) {
        if (!record(item)) continue;
        const node = item.type === 'node' ? item.data : item;
        if (!record(node)) continue;
        const body = messageBody(node.message ?? node.content ?? node.raw_message, depth + 1);
        const seconds = Number(node.time);
        rows.push({ sender: shortText(node.sender?.card) || shortText(node.sender?.nickname) || shortText(node.nickname),
          senderId: forwardId(node.sender?.user_id ?? node.user_id),
          time: Number.isSafeInteger(seconds) && seconds > 0 && seconds < 8640000000000 ? seconds * 1000 : 0,
          text: body.text, parts: body.parts || [{type: 'text', text: body.text}] });
      }
    }
    const id = resourceId(data.id, data.resid, data.res_id);
    return { type: 'forward', format: 'native', id, outerId: '', title: '合并转发',
      preview: [], summary: '', rows, text: '[合并转发]' };
  }

  function resourceId(...values) {
    for (const value of values) {
      if (typeof value !== 'string' && !Number.isSafeInteger(value)) continue;
      const id = String(value);
      if (/^[A-Za-z0-9+_=-][A-Za-z0-9+_./=-]{0,511}$/.test(id) && !id.includes('..') &&
          !/[\r\n]/.test(id)) return id;
    }
    return '';
  }

  function forwardId(value) {
    const id = String(value ?? '');
    return /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : '';
  }

  function messagePart(type, data = {}, depth = 0) {
    if (type === 'json') return arkCard(data.data);
    if (type === 'xml') return xmlCard(data.data);
    if (type === 'share' || (type === 'music' && data.type === 'custom')) {
      return card(data.title || segmentLabels[type], data.content, segmentLabels[type], cardLink(data.url), data.image);
    }
    if (type === 'markdown') return markdownPart(data.content);
    if (type === 'video') {
      const src = typeof data.url === 'string' && /^\/media\/video\/[a-f0-9]{32}\/[a-f0-9]{64}$/.test(data.url) ? data.url : '';
      const poster = typeof data.poster === 'string' && /^\/media\/image\/[a-f0-9]{32}\/[a-f0-9]{64}$/.test(data.poster) ? data.poster : '';
      return { type, src, poster, text: shortText(data.summary) || '[视频]' };
    }
    if (type === 'image') {
      const src = typeof data.url === 'string' && /^\/media\/image\/[a-f0-9]{32}\/[a-f0-9]{64}$/.test(data.url)
        ? data.url : '';
      const alt = shortText(data.summary) || '聊天图片';
      return { type, src, alt, text: shortText(data.summary) || '[图片]' };
    }
    if (type === 'openqq_element' && Number(data.element_type) === 17) {
      const element = readObject(data.element);
      return keyboardPart(element?.inlineKeyboardElement);
    }
    if (type === 'keyboard') return keyboardPart(data.content || data);
    if (type === 'forward') return forwardPart(data, depth);
    if (type === 'mface') {
      const id = typeof data.emoji_id === 'string' ? data.emoji_id : '';
      const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
      return { type, id: /^[a-f0-9]{32}$/i.test(id) ? id.toLowerCase() : '', text: summary || '[商城表情]' };
    }
    return { type: 'text', text: segmentText(type, data) };
  }

  function unescapeCQ(text) {
    return text.replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&amp;/g, '&');
  }

  function stringParts(message, depth) {
    const parts = [];
    const codes = /\[CQ:([a-z_]+)(?:,([^\]]*))?\]/gi;
    let start = 0;
    for (const match of message.matchAll(codes)) {
      if (start < match.index) parts.push({type: 'text', text: unescapeCQ(message.slice(start, match.index))});
      const attributes = Object.create(null);
      for (const item of (match[2] || '').split(',')) {
        const split = item.indexOf('=');
        if (split > 0) attributes[item.slice(0, split)] = unescapeCQ(item.slice(split + 1).replace(/&#44;/g, ','));
      }
      parts.push(messagePart(match[1].toLowerCase(), attributes, depth));
      start = match.index + match[0].length;
    }
    if (start < message.length) parts.push({type: 'text', text: unescapeCQ(message.slice(start))});
    return parts;
  }

  function messageBody(message, depth = 0, outerId = '') {
    let parts;
    if (Array.isArray(message)) parts = message.filter(Boolean).map(part => messagePart(part.type, part.data || {}, depth));
    else if (typeof message === 'string') parts = stringParts(message, depth);
    else return {text: '[消息]'};
    let forwards = parts.filter(part => part.type === 'forward');
    if (forwards.length === 2 && forwards[0].format !== forwards[1].format) {
      // QQ can put the Ark preview and its native record side by side in one envelope.
      const native = forwards.find(part => part.format === 'native');
      const ark = forwards.find(part => part.format === 'ark');
      const combined = { ...ark, id: native.id, rows: native.rows };
      parts[parts.indexOf(forwards[0])] = combined;
      parts.splice(parts.indexOf(forwards[1]), 1);
      forwards = [combined];
    }
    if (forwards.length === 1) forwards[0].outerId = outerId;
    const text = parts.map(part => part.text).join('');
    return parts.some(part => part.type !== 'text') ? { text, parts } : { text };
  }

  function destination(chatId) {
    const match = /^([ug]):([1-9]\d*)$/.exec(chatId);
    if (!match) throw new Error('会话编号无效。');
    const id = Number(match[2]);
    if (!Number.isSafeInteger(id)) throw new Error('会话编号超出支持范围。');
    const group = match[1] === 'g';
    return { group, params: group ? { group_id: id } : { user_id: id } };
  }

  function normalize(raw, selfId, defaultChat = '') {
    if (!raw || raw.message_id == null) return null;
    const reportedSender = [raw.sender?.user_id, raw.user_id].map(value => String(value ?? '')).find(value => /^[1-9]\d*$/.test(value));
    const own = raw.post_type === 'message_sent' || Boolean(selfId && reportedSender === selfId);
    const senderId = own && selfId ? selfId : reportedSender || '';
    let chatId = defaultChat;
    if (raw.message_type === 'group') {
      const groupId = raw.group_id ?? raw.peer_id;
      if (groupId != null) {
        if (defaultChat && defaultChat !== 'g:' + groupId) return null;
        chatId = 'g:' + groupId;
      }
    }
    if (!chatId && raw.message_type === 'private') {
      const peer = own ? (raw.target_id ?? raw.peer_id ?? raw.user_id) : reportedSender;
      if (peer != null && (!own || String(peer) !== selfId)) chatId = 'u:' + peer;
    }
    if (!/^[ug]:[1-9]\d*$/.test(chatId)) return null;
    const seconds = Number(raw.time), sequence = Number(raw.message_seq);
    return {
      id: String(raw.message_id), chatId, senderId,
      sequence: Number.isSafeInteger(sequence) && sequence > 0 ? sequence : null,
      senderName: String(raw.sender?.card || raw.sender?.nickname || senderId),
      senderTitle: typeof raw.sender?.title === 'string' ? raw.sender.title.trim().slice(0,128) : undefined,
      senderRole: ['owner','admin','member'].includes(raw.sender?.role) ? raw.sender.role : undefined,
      ...messageBody(raw.message ?? raw.raw_message, 0, forwardId(raw.message_id)),
      time: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now(),
      own
    };
  }

  function endpoint(address, token) {
    let url;
    try { url = new URL(address); } catch { throw new Error('请输入完整的 WebSocket 地址。'); }
    const local = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(?:\.\d+){3}$/.test(url.hostname);
    if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && local)) {
      throw new Error('远程连接请使用 wss://；SSH 隧道可使用 ws://127.0.0.1。');
    }
    if (url.username || url.password || url.hash) throw new Error('请在独立的令牌框填写访问令牌。');
    if (/\/(api|event)\/?$/.test(url.pathname)) throw new Error('请选择同时提供 API 与事件的通用 WebSocket 地址。');
    if (token) url.searchParams.set('access_token', token);
    return url.href;
  }

  class QQBridge {
    constructor({ onEvent = () => {}, onClose = () => {} } = {}) {
      this.onEvent = onEvent;
      this.onClose = onClose;
      this.session = null;
      this.sequence = 0;
    }

    async connect(address, token = '') {
      const url = endpoint(address, token);
      this.close();
      let socket;
      try { socket = new WebSocket(url); }
      catch { throw new Error('浏览器未能建立连接，请检查地址、页面协议和网络权限。'); }

      const session = { socket, pending: new Map(), profile: null, rejectOpen: null, openTimer: null,
        heartbeatTimer: null, probePending: null, lastProbeAt: 0, probeFailures: 0,
        forwards: new Map(), forwardPending: 0, forwardLanes: Array.from({ length: 3 }, () => Promise.resolve()) };
      this.session = session;
      try {
        await new Promise((resolve, reject) => {
          session.rejectOpen = reject;
          session.openTimer = setTimeout(() => reject(new Error('连接超时，请检查网关或 SSH 隧道。')), timeoutMs);
          socket.onopen = () => {
            clearTimeout(session.openTimer);
            session.rejectOpen = null;
            resolve();
          };
          socket.onerror = () => {
            session.rejectOpen?.(new Error('连接失败，请检查网关地址、令牌、证书或 SSH 隧道。'));
          };
          socket.onclose = () => {
            if (this.session !== session) return;
            const loggedIn = Boolean(session.profile);
            const reason = new Error('QQ 网关连接已断开。');
            this.close();
            if (loggedIn) this.onClose(reason);
          };
          socket.onmessage = event => this.receive(session, event.data);
        });
        if (this.session !== session) throw new Error('连接已取消。');
        const profile = await this.request('get_login_info');
        if (this.session !== session) throw new Error('连接已取消。');
        if (!profile || !/^[1-9]\d*$/.test(String(profile.user_id))) throw new Error('网关没有返回已登录的 QQ 账号。');
        session.profile = profile;
        session.lastProbeAt = Date.now();
        this.scheduleProbe(session, heartbeatMs);
        return profile;
      } catch (error) {
        if (this.session === session) this.close();
        throw error;
      }
    }

    scheduleProbe(session, delay) {
      clearTimeout(session.heartbeatTimer);
      session.heartbeatTimer = setTimeout(() => {
        if (this.session === session) this.probe(true);
      }, delay);
    }

    probe(fromTimer = false) {
      const session = this.session;
      if (!session?.profile) return Promise.resolve();
      if (session.probePending) return session.probePending;
      const started = Date.now();
      const elapsed = started - session.lastProbeAt;
      if (!fromTimer && elapsed >= 0 && elapsed < probeCooldownMs) {
        return Promise.resolve();
      }
      if (elapsed < 0 || elapsed > 2 * heartbeatMs) session.probeFailures = 0;
      clearTimeout(session.heartbeatTimer);
      let nextDelay = heartbeatMs;
      session.probePending = this.request('get_login_info').then(profile => {
        if (this.session !== session) return;
        if (!profile || !/^[1-9]\d*$/.test(String(profile.user_id))) throw new Error('Missing QQ identity');
        if (String(profile.user_id) !== String(session.profile.user_id)) {
          this.close();
          this.onClose(new Error('QQ 登录账号已切换，正在重新确认连接。'));
          return;
        }
        session.probeFailures = 0;
      }).catch(() => {
        if (this.session !== session) return;
        // A suspended page can deliver a very old timeout just as the network wakes up.
        const duration = Date.now() - started;
        if (duration < 0 || duration > timeoutMs + probeCooldownMs) session.probeFailures = 0;
        else session.probeFailures++;
        if (session.probeFailures >= 2) {
          this.close();
          this.onClose(new Error('连续两次没有收到 QQ 心跳确认，连接已断开。'));
          return;
        }
        nextDelay = probeCooldownMs;
      }).finally(() => {
        if (this.session !== session) return;
        session.probePending = null;
        session.lastProbeAt = Date.now();
        this.scheduleProbe(session, nextDelay);
      });
      return session.probePending;
    }

    close() {
      const session = this.session;
      if (!session) return;
      this.session = null;
      clearTimeout(session.openTimer);
      clearTimeout(session.heartbeatTimer);
      session.rejectOpen?.(new Error('连接已关闭。'));
      for (const call of session.pending.values()) {
        clearTimeout(call.timer);
        call.reject(new Error('连接已断开。' + (call.sending ? '发送结果未知，请核对会话后再试。' : '')));
      }
      session.pending.clear();
      session.socket.onmessage = null;
      session.socket.onclose = null;
      session.socket.onopen = null;
      session.socket.onerror = null;
      if (session.socket.readyState < WebSocket.CLOSING) session.socket.close();
    }

    receive(session, body) {
      if (session !== this.session) return;
      let packet;
      try { packet = JSON.parse(body); } catch { return; }
      if (!packet || typeof packet !== 'object') return;
      const call = session.pending.get(packet.echo);
      if (call) {
        session.pending.delete(packet.echo);
        clearTimeout(call.timer);
        if (packet.status === 'ok' && Number(packet.retcode) === 0) {
          call.resolve(packet.data);
        } else {
          const code = Number(packet.retcode);
          let detail = Number.isFinite(code) ? '（' + code + '）' : '';
          if (call.sending && packet.status === 'async') detail += '，已排队，送达结果待确认';
          const error = new Error('网关未确认 ' + call.action + detail + '。');
          error.code = code;
          error.queued = packet.status === 'async';
          call.reject(error);
        }
      } else if (packet.post_type === 'message' || packet.post_type === 'message_sent') {
        const selfId = String(session.profile?.user_id ?? packet.self_id ?? '');
        if (packet.self_id != null && selfId && String(packet.self_id) !== selfId) return;
        const message = normalize(packet, selfId);
        if (message) this.onEvent(message);
      }
    }

    request(action, params = {}) {
      const session = this.session;
      if (!session || session.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('请先连接 QQ 网关。'));
      const echo = String(++this.sequence);
      const sending = action === 'send_private_msg' || action === 'send_group_msg' || action === 'group_poke' || action === 'qingjian_forward_message';
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          session.pending.delete(echo);
          const error = new Error(sending ? '发送未收到回执，结果未知，请先核对会话。' : '网关请求超时：' + action);
          error.code = 'TIMEOUT';
          reject(error);
        }, (action==='qingjian_forward_message' || params.message?.some?.(p => p.data?.upload)) ? 180000 : action === 'get_forward_msg' ? 22000 : timeoutMs);
        session.pending.set(echo, { resolve, reject, timer, action, sending });
        try { session.socket.send(JSON.stringify({ action, params, echo })); }
        catch {
          clearTimeout(timer);
          session.pending.delete(echo);
          reject(new Error('连接不可用，未能提交请求。'));
        }
      });
    }

    async listContacts(action) {
      const session = this.session;
      const retryDelays = [600, 1400, 3000];
      for (let attempt = 0; ; attempt++) {
        if (!session || this.session !== session) throw new Error('连接已取消。');
        try {
          return await this.request(action);
        } catch (error) {
          // OpenQQ may still be building its friend cache just after login.
          const warmingUp = action === 'get_friend_list' && error.code === 1500;
          if ((!warmingUp && error.code !== 1503) || attempt >= retryDelays.length) throw error;
          await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]));
        }
      }
    }

    async list() {
      const [friends, groups] = await Promise.all([this.listContacts('get_friend_list'), this.listContacts('get_group_list')]);
      if (!Array.isArray(friends) || !Array.isArray(groups)) throw new Error('网关返回的联系人列表格式有误。');
      return [
        ...friends.filter(row => row && /^[1-9]\d*$/.test(String(row.user_id))).map(row => ({
          id: 'u:' + row.user_id, name: String(row.remark || row.nickname || row.user_id),
          type: 'friend', nickname: String(row.nickname || ''), remark: String(row.remark || '')
        })),
        ...groups.filter(row => row && /^[1-9]\d*$/.test(String(row.group_id))).map(row => ({
          id: 'g:' + row.group_id, name: String(row.group_name || row.group_id),
          type: 'group', memberCount: Number(row.member_count) || 0
        }))
      ];
    }

    static compareMessages(a, b) {
      // ACKs and some live events acquire their group sequence on the next read.
      // Until then their arrival order is stable after confirmed messages in the same second.
      return a.time - b.time || ((a.sequence ?? Infinity) - (b.sequence ?? Infinity) || 0);
    }

    async history(chatId, {count = 40, beforeId = 0} = {}) {
      const { group, params } = destination(chatId);
      let response;
      try {
        response = await this.request(group ? 'get_group_msg_history' : 'get_friend_msg_history',
          { ...params, count, message_seq: beforeId });
      } catch (error) {
        if (!beforeId && [404, 1404].includes(error.code)) {
          throw Object.assign(new Error('此网关未提供历史记录接口，可以继续接收实时消息。'), {code:'NO_HISTORY'});
        }
        throw error;
      }
      const rows = Array.isArray(response) ? response : response?.messages;
      if (!Array.isArray(rows)) throw new Error('网关未返回可读取的历史记录。');
      const selfId = String(this.session?.profile?.user_id ?? '');
      const unique = new Map();
      for (const raw of rows) {
        const message = normalize(raw, selfId, chatId);
        if (message) unique.set(message.id, message);
      }
      return Array.from(unique.values()).sort(QQBridge.compareMessages);
    }

    forwardDetails(part, { retry = false } = {}) {
      const session = this.session;
      const unavailable = { status: 'unavailable', rows: [] };
      if (part?.rows?.length) return Promise.resolve({ status: 'ok', rows: part.rows });
      const ids = [...new Set([resourceId(part?.id), forwardId(part?.outerId)].filter(Boolean))];
      if (!ids.length || !session?.profile) return Promise.resolve(unavailable);
      const key = JSON.stringify(ids);
      const cached = session.forwards.get(key);
      if (cached && (!cached.retryAt || (!retry && cached.retryAt > Date.now()))) return cached.result;
      if (session.forwardPending >= 64) return Promise.resolve(unavailable);

      // Share in-flight reads and positive results. A manual retry can renew a failed lookup.
      const previous = session.forwardLanes.shift();
      const entry = { complete: false, retryAt: 0 };
      session.forwardPending++;
      entry.result = previous.then(async () => {
        let status = 'unavailable';
        for (const id of ids) {
          if (this.session !== session) return unavailable;
          try {
            const result = await this.request('get_forward_msg', {id});
            if (this.session !== session) return unavailable;
            const rows = forwardPart({content: Array.isArray(result) ? result : result?.messages}, 0).rows;
            if (rows.length) return {status: 'ok', rows};
          } catch (error) {
            if (error.code === 1501 || error.code === 'TIMEOUT') status = 'timeout';
          }
        }
        entry.retryAt = Date.now() + 15000;
        return {status, rows: []};
      }).finally(() => {
        entry.complete = true;
        session.forwardPending--;
        if (session.forwards.size > 128) {
          for (const [key, item] of session.forwards) {
            if (item.complete) session.forwards.delete(key);
            if (session.forwards.size <= 128) break;
          }
        }
      });
      session.forwardLanes.push(entry.result.then(() => undefined, () => undefined));
      session.forwards.set(key, entry);
      return entry.result;
    }

    async forward(id) {
      return (await this.forwardDetails({id})).rows;
    }

    async pokeGroupMember(chatId, userId) {
      const {group, params} = destination(chatId);
      const profile = this.session?.profile;
      if (!group || !profile) {
        throw new Error('当前 QQ 会话无法向这个群发送戳一戳。');
      }
      if (!/^[1-9]\d{0,15}$/.test(String(userId)) || !Number.isSafeInteger(Number(userId))) {
        throw new Error('这条记录没有可用的群成员 QQ 号。');
      }
      try {
        await this.request('group_poke', {...params, user_id:Number(userId)});
      } catch (error) {
        if (error.queued || error.code === 'TIMEOUT') throw new Error('尚未收到 QQ 的确认，可到群里查看结果。');
        const reasons = {
          1400:'这次戳一戳的成员信息无效。',
          1403:'当前账号或群聊已变化，这次没有发送。',
          1404:'对方已不在当前群聊。',
          1429:'戳得太快了，请稍后再试。',
          1503:'暂时无法核对群成员，这次没有发送。'
        };
        if (Object.hasOwn(reasons, error.code)) throw new Error(reasons[error.code]);
        if (typeof error.code === 'number') throw new Error('QQ 未确认这次戳一戳（' + error.code + '）。');
        throw error;
      }
      return {sent:true};
    }

    async forwardMessage(source, messageId, target) {
      const result=await this.request('qingjian_forward_message',{source_chat_id:source,message_id:Number(messageId),target_chat_id:target});
      if(result?.message_id==null)throw new Error('转发结果待确认，请到目标会话查看。');
      return result;
    }

    markRead(chatId, messageId) {
      if (!this.usesServerDesktop || !this.session?.profile || !/^[ug]:[1-9]\d*$/.test(chatId) ||
          !/^-?[1-9]\d*$/.test(String(messageId)) || !Number.isSafeInteger(Number(messageId))) {
        return Promise.reject(new Error('这条消息无法同步已读。'));
      }
      return this.request('qingjian_mark_read',{chat_id:chatId,message_id:Number(messageId)});
    }

    async sendParts(chatId, parts, display) {
      if (!Array.isArray(parts) || !parts.length) throw new Error('请输入消息内容。');
      const {group,params} = destination(chatId), profile=this.session?.profile;
      if (!profile) throw new Error('请先连接 QQ 网关。');
      const response=await this.request(group?'send_group_msg':'send_private_msg',{...params,message:parts});
      if(response?.message_id==null) throw new Error('QQ 未返回消息编号，请先到会话中核实。');
      return {id:String(response.message_id),chatId,senderId:String(profile.user_id),
        senderName:String(profile.nickname || profile.user_id),text:display,time:Date.now(),own:true};
    }

    send(chatId,text) {
      if(typeof text!=='string' || !text.trim())return Promise.reject(new Error('请输入消息内容。'));
      return this.sendParts(chatId,[{type:'text',data:{text}}],text);
    }
  }

  window.QQBridge = QQBridge;
})();
