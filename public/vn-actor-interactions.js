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
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let scene = null, pressed = null, pending = null, pose = null, timer, nextPoke = 0;

    function layout() {
      hit.hidden = !scene?.person.id || figure.hidden || figure.classList.contains('vn-entering') ||
        !sprite.complete || !sprite.naturalWidth || sprite.hidden || !sprite.hasAttribute('src') ||
        sprite.dataset.vpPending === 'true';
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
      hit.title = hit.ariaLabel = '戳一戳 ' + scene.person.name;
    }
    new ResizeObserver(layout).observe(sprite);
    new MutationObserver(layout).observe(sprite, {attributes:true,
      attributeFilter:['src', 'hidden', 'data-vp-pending', 'data-vp-target']});
    new MutationObserver(layout).observe(figure, {attributes:true, attributeFilter:['hidden', 'class']});
    sprite.addEventListener('load', layout);
    function notify(text, waiting = false) {
      clearTimeout(timer);
      status.textContent = text;
      status.hidden = false;
      if (!waiting) timer = setTimeout(() => { status.hidden = true; }, 3200);
    }
    function reset() {
      clearTimeout(timer);
      pose?.cancel();
      pose = null;
      scene = pressed = pending = null;
      hit.hidden = status.hidden = true;
    }
    hit.addEventListener('pointerdown', event => {
      pressed = event.isPrimary && event.button === 0 ? {scene, target:sprite.dataset.vpTarget} : null;
    });
    hit.addEventListener('pointercancel', () => { pressed = null; });
    hit.addEventListener('click', async event => {
      const selected = scene, pointer = pressed;
      pressed = null;
      if (!event.isTrusted || !selected || hit.hidden || figure.hidden ||
          sprite.dataset.vpPending === 'true' || figure.classList.contains('vn-entering') ||
          document.querySelector('dialog:modal') || pending || performance.now() < nextPoke ||
          (event.detail && (pointer?.scene !== selected || pointer.target !== sprite.dataset.vpTarget))) return;
      pending = selected;
      nextPoke = performance.now() + 1500;
      notify('正在戳 ' + selected.person.name + '…', true);
      try {
        const result = await onPoke(selected.person);
        if (scene !== selected) return;
        if (!result?.sent && !result?.local) {
          notify('QQ 尚未确认这次戳一戳。');
          return;
        }
        if (!reduced.matches) {
          const actor = figure.classList.contains('vn-motion-ready') ? figure.querySelector('.vn-motion-canvas') : sprite;
          pose?.cancel();
          pose = actor?.animate([
            {rotate:'0deg', translate:'0 0'}, {offset:.24, rotate:'-3deg', translate:'-4px 12px'},
            {offset:.55, rotate:'2deg', translate:'3px -3px'}, {rotate:'0deg', translate:'0 0'}
          ], {duration:540, easing:'ease-in-out'});
        }
        notify(result.sent ? '你戳了戳 ' + selected.person.name : selected.person.name + ' 轻轻晃了晃 · 仅舞台效果');
      } catch (error) {
        if (scene === selected) notify(error.message || 'QQ 尚未确认这次戳一戳。');
      } finally {
        if (pending === selected) pending = null;
      }
    });

    return {
      geometry: () => null,
      show(message, bubble, {person}) {
        if (!person?.id) { reset(); return; }
        if (scene?.person.id === person.id && scene.messageId === message.id) scene.person = person;
        else { reset(); scene = {person, messageId:message.id}; }
        layout();
      },
      clear: reset
    };
  }
  window.qingjianActorInteractions = {attach};
})();
