(() => {
  'use strict';
  const app = document.getElementById('app');
  const collapse = document.getElementById('sidebar-collapse');
  const restore = document.getElementById('sidebar-restore');
  const corner = restore.parentElement;
  const mobile = window.matchMedia('(max-width: 700px)');
  const storageKey = 'qingjian.sidebar.collapsed';

  function showSidebar(collapsed) {
    app.dataset.sidebar = collapsed ? 'collapsed' : 'expanded';
    corner.hidden = !collapsed;
    for (const button of [collapse, restore]) {
      button.setAttribute('aria-expanded', String(!collapsed));
    }
    if (collapsed) app.dataset.mobileView = 'chat';
  }

  function changeSidebar(collapsed, event) {
    showSidebar(collapsed);
    if (!collapsed && mobile.matches) app.dataset.mobileView = 'list';
    if (event.detail === 0) {
      (collapsed ? restore : collapse).focus({preventScroll: true});
    }
    try {
      if (collapsed) localStorage.setItem(storageKey, '1');
      else localStorage.removeItem(storageKey);
    } catch {}
  }

  collapse.addEventListener('click', event => changeSidebar(true, event));
  restore.addEventListener('click', event => changeSidebar(false, event));
  let collapsed = false;
  try { collapsed = localStorage.getItem(storageKey) === '1'; } catch {}
  showSidebar(collapsed);
})();
