(() => {
  'use strict';
  const settleMs = 450, batchMs = 80, retryMs = 15000;
  const seen = new Map(), inFlight = new Set();
  let view = null, reading = null, timer = 0, scheduledAt = 0, pageActive = true;
  function visible() {
    return pageActive && view?.enabled && view.visibleLatest && view.bridge && view.account &&
      view.chatId && view.latestId != null && !document.hidden && document.hasFocus() &&
      !document.querySelector('dialog:modal');
  }
  function remember(key) {
    seen.set(key, true);
    if (seen.size > 512) seen.delete(seen.keys().next().value);
  }
  function messageKey(v) {
    return JSON.stringify([String(v.account), String(v.chatId), String(v.latestId)]);
  }
  // One QQ read receipt advances the whole conversation. Coalesce visible messages
  // while an acknowledgement is pending and never issue a receipt for an older view.
  const peers = typeof BroadcastChannel === 'function' ? new BroadcastChannel('qingjian.read.v1') : null;
  peers?.addEventListener('message', e => {
    if (typeof e.data === 'string' && e.data.length < 256) { remember(e.data); schedule(); }
  });
  function stopTimer() {
    clearTimeout(timer); timer = 0;
  }
  function leave() {
    stopTimer();
    reading = null;
  }
  function schedule() {
    if (!visible()) { leave(); return; }
    const scope = JSON.stringify([String(view.account), String(view.chatId)]);
    if (!reading || reading.bridge !== view.bridge || reading.scope !== scope) {
      reading = {scope, bridge:view.bridge, nextAt:performance.now() + settleMs};
    }
    if (inFlight.has(scope) || seen.has(messageKey(view))) { stopTimer(); return; }
    const due = reading.nextAt;
    if (timer && scheduledAt === due) return;
    stopTimer();
    scheduledAt = due;
    timer = setTimeout(flush, Math.max(0, due - performance.now()));
  }
  async function flush() {
    timer = 0;
    if (!visible()) { leave(); return; }
    const session = reading, v = view, key = messageKey(v);
    if (!session || inFlight.has(session.scope) || seen.has(key)) return;
    inFlight.add(session.scope);
    session.nextAt = performance.now() + batchMs;
    try {
      const send = async () => {
        if (reading !== session || !visible() || messageKey(view) !== key || seen.has(key)) return;
        await v.bridge.markRead(v.chatId, v.latestId);
        remember(key);
        peers?.postMessage(key);
      };
      if (globalThis.navigator?.locks) {
        await navigator.locks.request('qingjian.read.' + key, {ifAvailable:true}, async lock => {
          if (lock) await send();
          else session.nextAt = performance.now() + settleMs;
        });
      } else await send();
    } catch {
      session.nextAt = performance.now() + retryMs;
    } finally {
      inFlight.delete(session.scope);
      schedule();
    }
  }
  function observe(next) { view = next || null; schedule(); }
  document.addEventListener('visibilitychange', schedule);
  document.addEventListener('toggle', schedule, true);
  document.addEventListener('close', schedule, true);
  window.addEventListener('focus', schedule);
  window.addEventListener('blur', leave);
  window.addEventListener('pageshow', () => { pageActive = true; schedule(); });
  window.addEventListener('pagehide', () => { pageActive = false; leave(); });
  window.QQReadReceipts = {observe};
})();
