(() => {
  'use strict';

  function attach(figure, sprite, motion, {onPoke}) {
    const hit = document.createElement('button');
    hit.type = 'button';
    hit.className = 'vn-act-head';
    hit.hidden = true;
    figure.append(hit);
    const status = document.createElement('span');
    status.className = 'vn-poke-note';
    status.setAttribute('role', 'status');
    status.hidden = true;
    figure.parentElement.append(status);
    let speaker = null, pressed = null, nextPoke = 0, timer, busy = false;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');

    function layout() {
      hit.hidden = !speaker || !sprite.complete || !sprite.naturalWidth || sprite.hidden ||
        !sprite.hasAttribute('src') || sprite.dataset.vpPending === 'true';
      if (hit.hidden) return;
      const box = sprite.getBoundingClientRect();
      const field = figure.getBoundingClientRect();
      const scale = Math.min(box.width / sprite.naturalWidth, box.height / sprite.naturalHeight);
      const width = scale * sprite.naturalWidth, height = scale * sprite.naturalHeight;
      Object.assign(hit.style, {
        left: (box.left - field.left + box.width / 2 - width * .25) + 'px',
        top: (box.bottom - field.top - height * .98) + 'px',
        width: (width * .5) + 'px', height: (height * .35) + 'px'
      });
      hit.title = hit.ariaLabel = '戳一戳 ' + speaker.name;
    }
    new ResizeObserver(layout).observe(sprite);
    new MutationObserver(layout).observe(sprite, {attributes: true, attributeFilter: ['src', 'hidden', 'data-vp-pending']});
    sprite.addEventListener('load', layout);
    function notify(text) {
      clearTimeout(timer);
      status.textContent = text; status.hidden = false;
      timer = setTimeout(() => { status.hidden = true; }, 3200);
    }
    hit.addEventListener('pointerdown', () => { pressed = speaker; });
    hit.addEventListener('pointercancel', () => { pressed = null; });
    hit.addEventListener('click', async event => {
      const recipient = speaker;
      if (!event.isTrusted || !recipient || hit.hidden || busy || performance.now() < nextPoke ||
          (event.detail && pressed !== recipient)) return;
      pressed = null; busy = true; nextPoke = performance.now() + 1500;
      const actor = figure.querySelector('.vn-motion-canvas') || sprite;
      if (!reduced.matches) actor.animate([
        {rotate: '0deg'}, {rotate: '-3deg', translate: '0 5px'}, {rotate: '1.5deg'}, {rotate: '0deg'}
      ], {duration: 440, easing: 'ease-out'});
      notify('正在戳 ' + recipient.name + '…');
      try {
        const result = await onPoke(recipient);
        if (recipient === speaker) notify(result?.sent ? '你戳了戳 ' + recipient.name : recipient.name + ' 轻轻晃了晃');
      } catch (error) {
        if (recipient === speaker) notify(error.message || 'QQ 尚未确认这次戳一戳。');
      } finally { busy = false; }
    });

    return {
      geometry: () => null,
      show(message, bubble, {person}) { speaker = person; pressed = null; status.hidden = true; layout(); },
      clear() { speaker = pressed = null; hit.hidden = status.hidden = true; clearTimeout(timer); }
    };
  }
  window.qingjianActorInteractions = {attach};
})();
