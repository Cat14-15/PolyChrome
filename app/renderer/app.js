(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    app: $('app'), sidebar: $('sidebar'), list: $('chat-list'), picker: $('model-panel'), modelBtn: $('model-btn'), chipsRow: $('attach-chips'), messages: $('messages'), empty: $('empty'),
    input: $('input'), send: $('send'), composer: $('composer'), status: $('status'),
    folder: $('folder'), sugg: $('suggestions'), newChat: $('new-chat'),
    searchToggle: $('search-toggle'), searchWrap: $('search-wrap'), search: $('search'),
    collapse: $('collapse'), expand: $('expand'), resizer: $('resizer'),
    profileBtn: $('profile-btn'), pop: $('pop'),
    avatar: $('avatar'), pname: $('pname'),
  };
  const state = { heads: [], chats: [], projects: [], current: null, head: 'chroma', running: false, stream: null, query: '' };

  // Follow the stream only while the user stays near the bottom; scrolling up stops following and shows "맨 아래로".
  const toBottomBtn = $('to-bottom');
  // Native title bubbles follow the cursor. Anchor button hints to the control.
  function installButtonHints() {
    const hint = document.createElement('div');
    hint.className = 'button-hint';
    hint.popover = 'manual';
    hint.setAttribute('role', 'tooltip');
    document.body.append(hint);
    let active, timer;

    function dismiss() {
      clearTimeout(timer);
      if (hint.matches(':popover-open')) hint.hidePopover();
    }
    function leave() {
      dismiss();
      if (active && !active.hasAttribute('title')) active.title = hint.textContent;
      active = null;
    }
    document.addEventListener('pointerover', (event) => {
      const button = event.target.closest('button, [role="button"]');
      if (button === active || event.pointerType === 'touch') return;
      leave();
      if (!button?.title) return;
      active = button;
      hint.textContent = button.title;
      button.removeAttribute('title');
      timer = setTimeout(() => {
        if (!button.matches(':hover') || button.hasAttribute('title')) return leave();
        const rect = button.getBoundingClientRect();
        hint.showPopover();
        const left = rect.left + (rect.width - hint.offsetWidth) / 2;
        const above = rect.top - hint.offsetHeight - 10;
        hint.style.left = Math.max(8, Math.min(left, innerWidth - hint.offsetWidth - 8)) + 'px';
        hint.style.top = (above >= 8 ? above : rect.bottom + 16) + 'px';
      }, 400);
    });
    document.addEventListener('pointerout', (event) => {
      if (active && !active.contains(event.relatedTarget)) leave();
    });
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss, true);
    document.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', leave);
    window.addEventListener('blur', leave);
  }
  installButtonHints();

  let stick = true;
  let pinnedTop = 0;
  function pinToBottom() {
    els.messages.scrollTop = els.messages.scrollHeight;
    pinnedTop = els.messages.scrollTop;
  }
  // Include the floating composer in the scroll range as it grows or switches to voice.
  const chatFooter = toBottomBtn.closest('.composer-wrap');
  const trackChatLayout = new ResizeObserver(() => {
    chatFooter.style.setProperty('--scroll-gutter', (els.messages.offsetWidth - els.messages.clientWidth) + 'px');
    els.messages.style.setProperty('--footer-height', chatFooter.offsetHeight + 'px');
    if (stick && !els.messages.classList.contains('is-empty')) pinToBottom();
  });
  trackChatLayout.observe(chatFooter);
  trackChatLayout.observe(els.messages);
  // Images and progress panels can grow without resizing the scroll viewport.
  const messageSizes = new ResizeObserver(() => {
    if (stick) scrollToEnd(false);
  });
  const messageRows = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const row of change.removedNodes) {
        if (row.nodeType === Node.ELEMENT_NODE) messageSizes.unobserve(row);
      }
      for (const row of change.addedNodes) {
        if (row.nodeType === Node.ELEMENT_NODE) messageSizes.observe(row);
      }
    }
  });
  messageRows.observe(els.messages, { childList: true });
  const nearBottom = () => els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
  const updateToBottom = () => { if (toBottomBtn) toBottomBtn.hidden = nearBottom(); };
  // 12-07 답하는 중에는 점 세 개, 끝나면 아래 화살표
  const paintToBottom = () => { if (!toBottomBtn) return; const busy = !!state.running; toBottomBtn.classList.toggle('busy', busy); toBottomBtn.innerHTML = icon(busy ? 'dots' : 'down'); toBottomBtn.title = busy ? '맨 아래로 (답하는 중)' : '맨 아래로'; };
  const scrollToEnd = (force) => {
    if (force) {
      stick = true;
      els.messages.style.setProperty('--footer-height', chatFooter.offsetHeight + 'px');
    }
    if (stick) pinToBottom();
    updateToBottom();
  };
  els.messages.addEventListener('scroll', () => {
    // Restored images can grow before the first queued scroll event fires.
    if (stick && els.messages.scrollTop >= pinnedTop && !nearBottom()) {
      pinToBottom();
    } else {
      stick = nearBottom();
      if (stick) pinnedTop = els.messages.scrollTop;
    }
    updateToBottom();
  });
  toBottomBtn?.addEventListener('click', () => { stick = true; els.messages.scrollTo({ top: els.messages.scrollHeight, behavior: 'smooth' }); });

  /* ---------- tiny storage helpers (per-viewer UI prefs only) ---------- */
  const pref = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  };

  /* ---------- icons ---------- */
  const ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    files: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
    book: '<path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h9"/>',
    branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-11.5 7"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    slash: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m14 8-4 8"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
    edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    clip: '<path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/>',
    shield: '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z"/><path d="m9.5 12 2 2 3.5-4"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    sort: '<path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>',
    outline: '<circle cx="5" cy="7" r="1.8"/><circle cx="5" cy="17" r="1.8"/><path d="M11 7h10M11 17h7"/>',
    up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
    wave: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4"/>',
    pet: '<path d="M12 5h.01M9.5 9.5h.01M14.5 9.5h.01M7 14h.01M12 14h.01M17 14h.01M4.5 18.5h.01M9.5 18.5h.01M14.5 18.5h.01M19.5 18.5h.01" stroke-width="2.6"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2.5" fill="currentColor" stroke="none"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
    import: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    fwd: '<path d="m9 6 6 6-6 6"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"/>',
    at: '<circle cx="12" cy="12" r="4"/><path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    corner: '<path d="M6 5v6a3 3 0 0 0 3 3h9"/><path d="m14 10 4 4-4 4"/>',
    steer: '<path d="M20 5v5a3 3 0 0 1-3 3H5"/><path d="m9 9-4 4 4 4"/>',
    star: '<path d="m12 3.5 2.7 5.5 6 .9-4.4 4.2 1 6-5.3-2.8-5.3 2.8 1-6L3.3 9.9l6-.9z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    rename: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
    plug: '<path d="M9 3v5M15 3v5"/><path d="M7 8h10v3a5 5 0 0 1-10 0z"/><path d="M12 16v5"/>',
    download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
    pin: '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 15v5"/>',
    down: '<path d="M12 5v14M5 12l7 7 7-7"/>',
    back: '<path d="m15 6-6 6 6 6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
    shrink: '<path d="M4 14h6v6M10 14l-7 7M20 10h-6V4M14 10l7-7"/>',
    dots: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16v4M17 18h4"/>',
    brain: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
    monitor: '<rect x="2" y="4" width="20" height="14" rx="3"/><path d="M12 18v3m-4 0h8"/>',
    rec: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
    gone: '<rect x="4" y="5" width="16" height="14" rx="3" stroke-dasharray="3 3"/><path d="M8.5 15.5l7-7"/>',
    camera: '<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    incog: '<path d="M20.5 11.5a8.5 8 0 0 1-12.3 7.2L3.5 20l1.3-4.1A8.5 8 0 1 1 20.5 11.5z" stroke-dasharray="2.4 2.6"/>',
    space: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
    newchat: '<path d="M20.5 11.5a8.5 8 0 0 1-12.3 7.2L3.5 20l1.3-4.1A8.5 8 0 1 1 20.5 11.5z"/><path d="M12 8.2v6.6M8.7 11.5h6.6"/>',
    redo: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
    thumbUp: '<path d="M7 11v9H4v-9h3zM7 11l4-7a2 2 0 0 1 2 2v3h5.5a2 2 0 0 1 2 2.3l-1.2 6.5A2 2 0 0 1 17.3 20H7"/>',
    thumbDown: '<path d="M7 13V4H4v9h3zM7 13l4 7a2 2 0 0 0 2-2v-3h5.5a2 2 0 0 0 2-2.3l-1.2-6.5A2 2 0 0 0 17.3 4H7"/>',
  };
  Object.assign(ICONS, {
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.4 7-5.4s6.2 1.8 7 5.4"/>',
    help: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.4"/><path d="m5.6 5.6 3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/>',
    gift: '<rect x="4" y="9.5" width="16" height="10.5" rx="2"/><path d="M12 9.5V20M3.5 9.5h17"/><path d="M12 9.5c-2.6 0-4-1-4-2.4S9 4.8 10.2 5.5 12 9.5 12 9.5zm0 0c2.6 0 4-1 4-2.4s-1-2.3-2.2-1.6S12 9.5 12 9.5z"/>',
    phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M10.5 18h3"/>',
    kbd: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 10h.01M11 10h.01M15 10h.01M18 10h.01M8 14h8"/>',
  });
  const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
  document.querySelectorAll('[data-i]').forEach((el) => { el.innerHTML = icon(el.dataset.i); });
  paintToBottom();

  /* ---------- theme ---------- */
  function initLightFlow() {
    const canvas = document.getElementById('light-flow');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const root = document.documentElement;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame, last = 0, time = 0, grid, busyUntil = 0;
    function prioritizeInput() { busyUntil = performance.now() + 180; }
    document.addEventListener('scroll', prioritizeInput, {capture:true, passive:true});
    document.addEventListener('input', prioritizeInput);
    function makeGrid(w, h, step, waveScale) {
      const points = [];
      for (let x = 0; x < w; x += step) {
        const center = h * (.95 - .79 * x / w);
        for (let row = Math.ceil(-center / step); row * step <= h - center; row++) {
          const emphasis = Math.exp(-((row * step / (h * .2)) ** 2));
          points.push({x, y:center + row * step, phase:(x / w * 11 + row * .13) * waveScale,
            growth:.096 + .044 * emphasis, contrast:.32 + .28 * emphasis});
        }
      }
      return {w, h, points};
    }
    function draw(now) {
      frame = requestAnimationFrame(draw);
      if (now < busyUntil || now - last < 1000 / 15 - 1 || !innerWidth || !innerHeight) return;
      const chat = !els.messages.classList.contains('is-empty');
      if (chat && now - last < 99) return;
      time += Math.min(now - last, 100) * (chat ? .00048 : .00072);
      last = now;
      const w = Math.min(innerWidth, 1600), h = Math.round(w * innerHeight / innerWidth);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.clearRect(0, 0, w, h);
      const dark = root.dataset.theme === 'dark';
      const chroma = root.dataset.head === 'chroma';
      // Cover the viewport while keeping the original diagonal slightly brighter.
      const step = Math.max(7, w / 185);
      const alpha = (dark ? .48 : .47) * (chat ? .8 : 1);
      // A soft reflection travels with each crest, without shifting the wallpaper.
      const period = 2 * Math.PI;
      const waveScale = .65;
      const spacing = w * period / (11 * waveScale);
      ctx.globalAlpha = chat ? .12 : .22;
      for (let cx = (time % period) * spacing / period - spacing; cx < w + spacing; cx += spacing) {
        const cy = h * (.95 - .79 * cx / w);
        const size = Math.min(w * .17, step * 25);
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size);
        glow.addColorStop(0, dark ? (chroma ? '#b3baff' : '#ffca80') : '#ffffff');
        glow.addColorStop(1, dark ? (chroma ? '#b3baff00' : '#ffca8000') : '#ffffff00');
        ctx.fillStyle = glow;
        ctx.fillRect(cx - size, cy - size, 2 * size, 2 * size);
      }
      // Carry the wallpaper's cool-to-warm transition through the particle field.
      const tint = ctx.createLinearGradient(0, 0, w * .67, h);
      const palette = chroma
        ? (dark ? ['#81caff','#b5aeff','#ffad99','#e6acff'] : ['#508dc4','#b470a3','#ca5f55','#665fb0'])
        : (dark ? ['#9fb9dc','#ccd4ea','#ffcd87','#fff2d1'] : ['#6495bc','#98a2b4','#d19a4c','#c57d27']);
      palette.forEach((color,i) => tint.addColorStop([0,.4,.73,1][i],color));
      ctx.fillStyle = tint;
      const levels = Array.from({length:12}, () => new Path2D());
      if (!grid || grid.w !== w || grid.h !== h) grid = makeGrid(w, h, step, waveScale);
      for (const {x, y, phase, growth, contrast} of grid.points) {
        const crest = (1 + Math.cos(phase - time)) * .5;
        const lift = crest * crest * crest;
        const radius = step * (.136 + growth * lift);
        const level = Math.floor(12 * (.32 + contrast * lift));
        levels[level].moveTo(x + radius, y);
        levels[level].arc(x, y, radius, 0, period);
      }
      levels.forEach((path, index) => {
        ctx.globalAlpha = alpha * (index + .5) / levels.length;
        ctx.fill(path);
      });
      if (!chat) {
        // Apply the empty-state center fade inside the canvas to avoid
        // Chromium mask-image + mix-blend-mode + backdrop-filter seam artifacts.
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = 1;
        ctx.translate(w * .54, h * .46);
        ctx.scale(w * .33, h * .26);
        const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        fade.addColorStop(0, 'rgba(0,0,0,.667)');
        fade.addColorStop(.32, 'rgba(0,0,0,.667)');
        fade.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = fade;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
    }
    function sync() {
      cancelAnimationFrame(frame);
      if (!document.hidden && !document.body.classList.contains('space-open') && !reduced.matches && !document.body.classList.contains('incog')
          && ['chroma','luma'].includes(root.dataset.head)) frame = requestAnimationFrame(draw);
    }
    const observer = new MutationObserver(sync);
    observer.observe(root,{attributes:true,attributeFilter:['data-head']});
    observer.observe(document.body,{attributes:true,attributeFilter:['class']});
    document.addEventListener('visibilitychange',sync);
    reduced.addEventListener('change',sync);
    sync();
  }
  initLightFlow();
  let themeMode = pref.get('poly.theme', 'auto');
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const dark = themeMode === 'dark' || (themeMode === 'auto' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (window.poly.setTheme) window.poly.setTheme(dark);
    document.querySelectorAll('.theme-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === themeMode)));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.theme-seg button');
    if (!b) return;
    themeMode = b.dataset.v;
    pref.set('poly.theme', themeMode);
    applyTheme();
  });
  mq.addEventListener('change', applyTheme);
  applyTheme();

  function applyHead() { const pb = document.getElementById('pet-btn'); if (pb) pb.style.display = ['luma','chroma','jade'].includes(state.head) ? '' : 'none'; document.documentElement.dataset.head = state.head; document.documentElement.style.setProperty('--hc-now', color(state.head)); }

  /* ---------- profile ---------- */
  const userName = () => pref.get('poly.name', '사용자').trim() || '사용자';
  function applyProfile() {
    const name = userName();
    els.pname.textContent = name;
    const w = $('pop-who-name'); if (w) w.textContent = name;
    const ch = Array.from(name)[0].toUpperCase();
    const photo = pref.get('poly.avatar', '');
    document.querySelectorAll('.avatar').forEach(a => {
      a.textContent = photo ? '' : ch;
      if (photo) {
        const img = document.createElement('img');
        img.alt = ''; img.src = photo;
        a.append(img);
      }
    });
    const remove = document.querySelector('.pe-remove-photo');
    if (remove) remove.hidden = !photo;
  }
  applyProfile();
  // 12-07 프로필 메뉴(Codex 처럼): 이름 줄 · 프로필 · 설정(Ctrl+,) · 도움말 ▸ (사용법과 새 기능 / 휴대폰 연결 / 키보드 단축키)
  let helpTimer;
  function helpSub(open) { clearTimeout(helpTimer); const sub = $('pop-sub'); if (!sub) return; sub.hidden = !open; $('pop-help-btn').setAttribute('aria-expanded', String(!!open)); }
  function togglePop(force) {
    const open = force === undefined ? els.pop.hidden : force;
    els.pop.hidden = !open; helpSub(false);
    if (open) { applyProfile(); const f = els.pop.querySelector('.pop-item'); if (f) f.focus({ preventScroll: true }); }
  }
  els.profileBtn.addEventListener('click', () => togglePop());
  $('rail-profile').addEventListener('click', () => togglePop());
  $('rail-new').addEventListener('click', () => { if (state.running && state.streamChat && state.streamChat.temp) return; newChat(state.current && state.current.folder ? state.current.folder : null); });
  $('rail-search').addEventListener('click', () => { applyCollapsed(false); toggleSearch(true); });
  const helpGroup = els.pop.querySelector('.pop-help');
  $('pop-help-btn').addEventListener('click', () => helpSub(true));
  helpGroup.addEventListener('mouseenter', () => helpSub(true));
  helpGroup.addEventListener('mouseleave', () => {
    clearTimeout(helpTimer);
    helpTimer = setTimeout(() => helpSub(false), 240);
  });
  els.pop.addEventListener('focusin', e => {
    if (!helpGroup.contains(e.target)) helpSub(false);
  });
  els.pop.addEventListener('mousemove', e => {
    if ($('pop-sub').hidden || helpGroup.contains(e.target)) return;
    if (e.movementX <= 0 && e.target.closest('.pop-item, .pop-who')) helpSub(false);
  });
  els.pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    togglePop(false);
    const go = { profile: () => openProfile(), settings: () => openSettings('general'), phone: () => openSettings('phone'), keys: () => openSettings('keys'), guide: () => openGuide() }[b.dataset.act];
    if (go) go();
  });
  els.pop.addEventListener('keydown', (e) => {
    const items = [...els.pop.querySelectorAll('.pop-item')].filter((x) => x.offsetParent !== null);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'ArrowRight' && document.activeElement && document.activeElement.id === 'pop-help-btn') { e.preventDefault(); helpSub(true); const f = $('pop-sub').querySelector('.pop-item'); if (f) f.focus(); }
    else if (e.key === 'ArrowLeft' && !$('pop-sub').hidden) { e.preventDefault(); helpSub(false); $('pop-help-btn').focus(); }
  });
  document.addEventListener('mousedown', (e) => { if (!els.pop.hidden && !e.target.closest('.profile-wrap, #rail-profile, #pop')) togglePop(false); });

  /* ---------- sidebar: collapse + resize ---------- */
  const SB_MIN = 220, SB_MAX = 520, SB_DEFAULT = 280;
  let sbw = Math.min(SB_MAX, Math.max(SB_MIN, Number(pref.get('poly.sbw', SB_DEFAULT)) || SB_DEFAULT));
  function applyWidth() { els.app.style.setProperty('--sbw', sbw + 'px'); }
  function applyCollapsed(on) {
    els.app.dataset.collapsed = String(on);
    pref.set('poly.collapsed', on ? '1' : '0');
  }
  applyWidth();
  applyCollapsed(pref.get('poly.collapsed', '0') === '1');
  els.collapse.addEventListener('click', () => applyCollapsed(true));
  els.expand.addEventListener('click', () => applyCollapsed(false));

  els.resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { els.resizer.setPointerCapture(e.pointerId); } catch { /* synthetic/unsupported pointer */ }
    els.app.classList.add('dragging');
  });
  els.resizer.addEventListener('pointermove', (e) => {
    if (!els.app.classList.contains('dragging')) return;
    sbw = Math.min(SB_MAX, Math.max(SB_MIN, Math.round(e.clientX)));
    applyWidth();
  });
  const endDrag = () => { if (els.app.classList.contains('dragging')) { els.app.classList.remove('dragging'); pref.set('poly.sbw', String(sbw)); } };
  els.resizer.addEventListener('pointerup', endDrag);
  els.resizer.addEventListener('pointercancel', endDrag);
  els.resizer.addEventListener('dblclick', () => { sbw = SB_DEFAULT; applyWidth(); pref.set('poly.sbw', String(sbw)); });
  els.resizer.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    sbw = Math.min(SB_MAX, Math.max(SB_MIN, sbw + (e.key === 'ArrowRight' ? 16 : -16)));
    applyWidth();
    pref.set('poly.sbw', String(sbw));
  });

  /* ---------- search ---------- */
  function toggleSearch(force) {
    const open = force === undefined ? els.searchWrap.hidden : force;
    els.searchWrap.hidden = !open;
    if (open) els.search.focus(); else { els.search.value = ''; state.query = ''; renderList(); }
  }
  els.searchToggle.addEventListener('click', () => toggleSearch());
  // 12-07 대화가 150개를 넘으면 글 검색 후보를 DB 색인에서 받아 온다(그 아래는 지금처럼 화면에서 바로 찾음)
  let dbSearchT = 0;
  els.search.addEventListener('input', () => {
    state.query = els.search.value; const q = state.query.trim().toLowerCase();
    if (state.chats.length > 150 && q.length >= 2) {
      state.dbIds = null; state.dbPending = true; renderList(); clearTimeout(dbSearchT);
      dbSearchT = setTimeout(async () => { const ids = await window.poly.searchChats(q).catch(() => null); if (state.query.trim().toLowerCase() !== q) return; state.dbIds = Array.isArray(ids) ? new Set(ids) : null; state.dbQuery = q; state.dbPending = false; renderList(); }, 140);
      return;
    }
    state.dbIds = null; state.dbPending = false; renderList();
  });
  els.search.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleSearch(false); });

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.defaultPrevented && !e.isComposing && !e.repeat &&
        !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey &&
        !e.target.isContentEditable && !e.target.closest('input, textarea, select, [role="textbox"]') &&
        !document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]), .modal:not([hidden])') &&
        els.input.checkVisibility() && !els.input.disabled && !els.input.readOnly) {
      els.input.focus({ preventScroll: true });
      if (document.activeElement === els.input) e.preventDefault();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) { if (e.key === 'Escape') togglePop(false); return; }
    if (e.key === ',') { e.preventDefault(); openSettings('general'); return; }
    if (e.key === '/' && !e.shiftKey) { e.preventDefault(); openSettings('keys'); return; }
    if (e.key.toLowerCase() === 'b') { e.preventDefault(); applyCollapsed(els.app.dataset.collapsed !== 'true'); }
    if (e.key.toLowerCase() === 'k') { e.preventDefault(); applyCollapsed(false); toggleSearch(true); }
  });

  /* ---------- helpers ---------- */
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const headById = (id) => state.heads.find((h) => h.id === (id === 'prism' ? 'chroma' : id));
  const models = () => state.heads.filter(h => h.id === 'luma' || h.id === 'chroma');
  const color = (id) => (id === 'prism' ? 'var(--prism)' : `var(--${id})`);
  const baseName = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

  /* ---------- markdown + syntax highlight (no external libraries: CSP allows only local scripts) ---------- */
  const KW = {
    cs: 'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while async await yield record get set value',
    cpp: 'alignas auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false final float for friend goto if inline int long mutable namespace new noexcept nullptr operator override private protected public register return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while UCLASS USTRUCT UENUM UPROPERTY UFUNCTION GENERATED_BODY',
    js: 'async await break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield interface type enum implements readonly',
    py: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self',
    java: 'abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package private protected public return short static super switch this throw throws true false try void volatile while var',
    json: 'true false null',
    sh: 'if then else elif fi for while do done case esac function in echo cd ls export',
    // 12-08 언어 추가(Codex 처럼 색이 나오게). sql 은 대소문자 무시.
    sql: 'select from where and or not in is null as join left right inner outer full cross on group by order having limit offset insert into values update set delete create table index view drop alter add column primary key foreign references default unique distinct union all with recursive case when then else end exists between like asc desc count sum avg min max cast true false int integer varchar text date timestamp boolean begin commit rollback',
    yaml: 'true false null yes no on off',
    css: 'important inherit initial none auto flex grid block inline absolute relative fixed sticky solid',
    go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil iota string int int64 float64 bool byte rune error any',
    rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while Vec String Option Result Some None Ok Err i32 u32 i64 u64 usize f64 bool str',
    kt: 'abstract as break by catch class companion const constructor continue data do else enum false finally for fun if import in init inline interface internal is lateinit null object open operator override package private protected public return sealed super suspend this throw true try typealias val var when where while Int String Boolean List Map Unit Any',
    swift: 'as associatedtype break case catch class continue default defer do else enum extension fallthrough false for func guard if import in init inout let nil operator private protocol public repeat return self static struct subscript super switch throw throws true try typealias var where while Int String Bool Double Array Dictionary Optional some any async await',
    lua: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while self require',
    dart: 'abstract as assert async await break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory false final finally for Function get hide if implements import in interface is late library mixin new null on operator part required rethrow return set show static super switch sync this throw true try typedef var void while with yield int double String bool List Map Set Future Stream',
    html: '',
    gen: 'true false null nil none if else for while return function class const let var def import from',
  };
  const LANG = { sql: 'sql', mysql: 'sql', postgresql: 'sql', sqlite: 'sql', yaml: 'yaml', yml: 'yaml', toml: 'yaml', ini: 'yaml', css: 'css', scss: 'css', go: 'go', golang: 'go', rust: 'rust', rs: 'rust', kt: 'kt', kotlin: 'kt', swift: 'swift', lua: 'lua', dart: 'dart', html: 'html', xml: 'html', svg: 'html', vue: 'html', dockerfile: 'sh', docker: 'sh', makefile: 'sh', diff: 'gen', text: 'gen', txt: 'gen', ruby: 'py', rb: 'py', php: 'js', java: 'java', cs: 'cs', csharp: 'cs', 'c#': 'cs', c: 'cpp', cpp: 'cpp', 'c++': 'cpp', h: 'cpp', hpp: 'cpp', js: 'js', javascript: 'js', ts: 'js', typescript: 'js', jsx: 'js', tsx: 'js', json: 'json', py: 'py', python: 'py', sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', ps1: 'sh', powershell: 'sh', console: 'sh' };
  const kwSets = {};
  const kwSet = (k) => kwSets[k] || (kwSets[k] = new Set(KW[k].split(' ')));
  function highlight(code, lang) {
    const key = LANG[(lang || '').toLowerCase()] || (lang ? null : 'gen');
    if (!key) return esc(code);
    const hash = key === 'py' || key === 'sh' || key === 'yaml';
    const dash = key === 'sql' || key === 'lua';
    const slash = !hash && !dash && key !== 'json' && key !== 'html' && key !== 'gen';
    const html = key === 'html';
    const P = (r) => r.source; // 정규식 글자로 쓰면 \ 가 헷갈려서 리터럴의 source 를 쓴다
    const re = new RegExp([
      html ? P(/<!--[\s\S]*?(?:-->|$)/) : '', slash || key === 'gen' ? P(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/) : '', key === 'sql' ? P(/\/\*[\s\S]*?(?:\*\/|$)/) : '', dash ? P(/--[^\n]*/) : '', hash ? P(/#[^\n]*/) : '',
      html ? P(/<\/?[A-Za-z][\w:-]*/) : '',
      P(/@?"(?:[^"\\\n]|\\.)*"?/), P(/'(?:[^'\\\n]|\\.)*'?/), key === 'js' || key === 'sql' || key === 'kt' ? P(/`(?:[^`\\]|\\.)*`?/) : '',
      P(/\b\d[\d_]*(?:\.\d+)?(?:[fFdDmMuUlL]{0,2})\b/), html ? P(/[A-Za-z_:@-][\w:.-]*(?==)/) : '', P(/\b[A-Za-z_]\w*\b/),
    ].filter(Boolean).join('|'), 'g');
    let out = '', last = 0, m;
    const set = kwSet(key); const ci = key === 'sql';
    while ((m = re.exec(code))) {
      const t = m[0];
      out += esc(code.slice(last, m.index));
      last = m.index + t.length;
      let cls = '';
      const rest = code.slice(last, last + 40);
      if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('<!--') || t.startsWith('--') || (hash && t[0] === '#')) cls = 'c';
      else if (t[0] === '`' && key === 'sql') cls = 'f';
      else if (/^[@"'`]/.test(t)) cls = (key === 'yaml' && /^\s*:/.test(rest)) ? 'f' : 's';
      else if (/^\d/.test(t)) cls = 'n';
      else if (html && t[0] === '<') cls = 'k';
      else if (html && /^[A-Za-z_:@-]/.test(t) && rest[0] === '=') cls = 't';
      else if (set.has(ci ? t.toLowerCase() : t)) cls = 'k';
      else if (key === 'yaml' && /^[ \t]*:(\s|$)/.test(rest)) cls = 'f';
      else if (/^\s*\(/.test(rest) && key !== 'gen') cls = 'f';
      else if (/^[A-Z][A-Za-z0-9]*$/.test(t) && /^\s*[\w<[(]/.test(rest.slice(0, 3))) cls = 't';
      else if (ci && /^[A-Za-z_]\w*$/.test(t) && !/^\d/.test(t)) cls = 'f';
      out += cls ? `<span class="tk-${cls}">${esc(t)}</span>` : esc(t);
    }
    return out + esc(code.slice(last));
  }

  function inline(raw) {
    // Split on `code` first so nothing inside code is formatted.
    // 12-08: 코드 조각을 자리표시로 빼 두고 굵게/기울임을 먼저 처리한 뒤 되돌린다. (**헬스체크 + `코드`** 처럼 굵은 글씨 안에 코드가 있어도 ** 가 그대로 보이지 않게)
    const codes = [];
    const s = raw.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(`<code>${esc(c)}</code>`); return `\u0001${codes.length - 1}\u0002`; });
    return esc(s)
      .replace(/\*\*(?=\S)([^\n]+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<span class="link" data-url="$2" title="$2">$1</span>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)\]]+[^\s<)\].,;:!?])/g, '$1<span class="link" data-url="$2" title="$2">$2</span>')
      .replace(/\u0001(\d+)\u0002/g, (_, n) => codes[+n]);
  }

  const LIST_RE = /^\s*([-*•]|\d+[.)])\s+/;
  function renderBlocks(text) {
    const lines = text.split('\n');
    let html = '', i = 0;
    const isRow = (s) => /^\s*\|.*\|\s*$/.test(s || '');
    const isTable = (k) => isRow(lines[k]) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[k + 1] || '');
    while (i < lines.length) {
      const ln = lines[i];
      if (!ln.trim()) { i++; continue; }
      let m;
      if ((m = ln.match(/^(#{1,6})\s+(.*)$/))) { const n = Math.min(m[1].length + 1, 5); html += `<h${n} class="md-h">${inline(m[2])}</h${n}>`; i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(ln)) { html += '<hr>'; i++; continue; }
      if (isTable(i)) {
        const cells = (s) => s.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const head = cells(lines[i]); i += 2;
        let rows = '';
        while (i < lines.length && isRow(lines[i])) { rows += `<tr>${cells(lines[i]).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`; i++; }
        html += `<div class="tblwrap"><div class="tbl-bar"><button class="tbl-copy" type="button" title="표를 복사 (노션·엑셀·워드에 바로 붙여넣기)">표 복사</button><button class="tbl-md" type="button" title="마크다운 표로 복사">마크다운</button></div><div class="tbl"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
        continue;
      }
      if (/^\s*>\s?/.test(ln)) {
        const q = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        html += `<blockquote>${q.map(inline).join('<br>')}</blockquote>`; continue;
      }
      if (LIST_RE.test(ln)) {
        const ordered = /^\s*\d+[.)]\s+/.test(ln);
        const startNo = ordered ? parseInt(ln.match(/^\s*(\d+)/)[1], 10) : 1; // keeps 1,2,3 when nested bullets split the list
        let items = '';
        while (i < lines.length && LIST_RE.test(lines[i]) && /^\s*\d+[.)]\s+/.test(lines[i]) === ordered) {
          const indent = lines[i].match(/^\s*/)[0].length;
          let body = lines[i].replace(LIST_RE, ''); i++;
          // Continuation lines of this item: indented deeper and not a new marker.
          while (i < lines.length && lines[i].trim() && !LIST_RE.test(lines[i]) && lines[i].match(/^\s*/)[0].length > indent) { body += ' ' + lines[i].trim(); i++; }
          items += `<li class="${indent >= 2 ? 'sub' : ''}">${inline(body)}</li>`;
        }
        html += ordered ? `<ol start="${startNo}">${items}</ol>` : `<ul>${items}</ul>`; continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*>)/.test(lines[i]) && !LIST_RE.test(lines[i]) && !isTable(i)) { para.push(lines[i]); i++; }
      html += `<p>${para.map(inline).join('<br>')}</p>`;
    }
    return html;
  }

  // Keep formulas out of Markdown emphasis, table and line-break parsing.
  const mathCache = new Map();
  function markdownWithMath(part) {
    if (!window.katex || !/[$\\]/.test(part)) return renderBlocks(part);
    const formulas = [];
    const source = part.replace(/[\uE000\uE001]/g, ' ').replace(/`[^`\n]*`|\\\$|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|(?<!\$)\$(?![\s$])((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d|\$)/g,
      (raw, block, bracket, paren, dollar) => {
        const tex = block ?? bracket ?? paren ?? dollar;
        if (!tex || tex.length > 6000) return raw;
        let html = mathCache.get(raw);
        if (!html) {
          try {
            html = window.katex.renderToString(tex.trim(), {
              displayMode: block != null || bracket != null, trust: false, strict: 'ignore',
              throwOnError: true, maxExpand: 500, maxSize: 20
            });
            if (mathCache.size >= 160) mathCache.delete(mathCache.keys().next().value);
            mathCache.set(raw, html);
          } catch { html = esc(raw); }
        }
        return '\uE000' + (formulas.push(html) - 1) + '\uE001';
      });
    return renderBlocks(source).replace(/<[^>]*>|\uE000(\d+)\uE001/g, (raw, n) => n === undefined ? raw : formulas[n]);
  }

  function renderMarkdown(text) {
    const parts = text.split(/```/);
    let html = '';
    parts.forEach((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf('\n');
        const lang = nl >= 0 ? part.slice(0, nl).trim() : '';
        const code = nl >= 0 ? part.slice(nl + 1) : part;
        html += `<div class="codeblock"><div class="bar"><span>${esc(lang || 'code')}</span><span class="cb-acts"><button class="cb-save" type="button" title="파일로 저장 (다운로드\\PolyChrome)">저장</button><button class="copy" type="button">복사</button></span></div><pre><code>${highlight(code.replace(/\n$/, ''), lang)}</code></pre></div>`;
      } else if (part.trim()) {
        html += markdownWithMath(part);
      }
    });
    return html;
  }

  /* ---------- storage (chats + projects, shared file in userData) ---------- */
  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => window.poly.saveChats({ version: 2, chats: state.chats.filter((c) => !c.temp), projects: state.projects, trash: state.trash || [] }), 250);
  }
  function addProject(path) {
    if (path && !state.projects.some((p) => p.path === path)) state.projects.push({ path, collapsed: false });
  }
  function newChat(folder = null, section = 'general') {
    const blank = state.chats.find((c) => !c.temp && (folder || sectionOf(c) === section) && !c.messages.length && !c.memory && !c.forkOf && (c.folder || null) === (folder || null));
    if (blank) { state.chats = [blank, ...state.chats.filter((c) => c !== blank)]; state.current = blank; persist(); renderAll(); els.input.focus(); return; }
    const chat = { id: String(Date.now()), title: '새 대화', messages: [], folder, section, created: Date.now() };
    state.chats.unshift(chat);
    state.current = chat;
    const proj = state.projects.find((p) => p.path === folder);
    if (proj) proj.collapsed = false;
    persist();
    renderAll();
    els.input.focus();
  }

  /* ---------- sidebar (sections, menus, rename, move, pin, drag) ---------- */
  const secOpen = {
    pinned: pref.get('poly.sec.pinned', '1') === '1',
    general: pref.get('poly.sec.general', '1') === '1',
    projects: pref.get('poly.sec.projects', '1') === '1',
  };
  let renaming = null; // chat or project currently being renamed inline
  let dragging = null; // { kind: 'chat' | 'proj', item }

  const projName = (p) => p.name || baseName(p.path);
  const busyWith = (c) => state.running && c === (state.streamChat || state.current);

  function moveChat(c, folder, section = 'general') {
    if (busyWith(c)) return;
    c.folder = folder;
    c.section = section;
    if (!folder) expandSection(section);
    const proj = state.projects.find((p) => p.path === folder);
    if (proj) proj.collapsed = false;
    persist();
    renderAll();
  }
  async function deleteChat(c) {
    if (busyWith(c)) return;
    if (c.temp) { state.chats = state.chats.filter((x) => x !== c); newChat(); try { window.poly.cleanIncog(); } catch { /* 없음 */ } return; }
    const ok = await confirmDialog({ title: '대화를 삭제할까요?', body: `'${c.title}' · 최근 삭제로 옮기고 ${TRASH_DAYS}일 뒤 영구 삭제합니다`, ok: '삭제', danger: true });
    if (!ok || busyWith(c) || !state.chats.includes(c)) return;
    state.trash = [{ chat: c, at: Date.now() }, ...(state.trash || [])];
    state.chats = state.chats.filter((x) => x !== c);
    if (!state.chats.length) { newChat(); return; }
    if (state.current === c) state.current = state.chats[0];
    persist();
    renderAll();
  }
  function removeProject(p) {
    if (state.running) return;
    state.chats.forEach((c) => { if (c.folder === p.path) c.folder = null; });
    state.projects = state.projects.filter((x) => x !== p);
    persist();
    renderAll();
  }
  function moveProject(p, toIndex) {
    const from = state.projects.indexOf(p);
    if (from < 0) return;
    state.projects.splice(from, 1);
    state.projects.splice(Math.max(0, Math.min(toIndex, state.projects.length)), 0, p);
    persist();
    renderList();
  }
  async function addProjectFolder(thenMove) {
    const f = await window.poly.pickFolder();
    if (!f) return;
    addProject(f);
    if (thenMove) moveChat(thenMove, f); else { persist(); newChat(f); }
  }

  /* floating menu: items = [{ label, icon, run, danger, confirm, back, sep, disabled, check }] */
  const sbMenu = document.createElement('div');
  sbMenu.className = 'sb-menu';
  sbMenu.setAttribute('role', 'menu');
  sbMenu.hidden = true;
  document.body.appendChild(sbMenu);
  let sbAnchor = null;
  function closeSbMenu() { sbMenu.hidden = true; sbMenu.innerHTML = ''; if (sbAnchor) sbAnchor.classList.remove('menu-open'); sbAnchor = null; }
  function fillSbMenu(items) {
    sbMenu.innerHTML = '';
    items.forEach((it) => {
      if (it.sep) { sbMenu.insertAdjacentHTML('beforeend', '<div class="sb-sep"></div>'); return; }
      if (it.head) { sbMenu.insertAdjacentHTML('beforeend', `<div class="sb-head-t">${esc(it.head)}</div>`); return; }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sb-item' + (it.danger ? ' danger' : '');
      b.setAttribute('role', 'menuitem');
      b.disabled = !!it.disabled;
      b.innerHTML = `<span class="ic">${it.icon ? icon(it.icon) : ''}</span><span class="lb">${esc(it.label)}</span>${it.check ? `<span class="ck">${icon('check')}</span>` : ''}${it.more ? `<span class="mr">${icon('chev')}</span>` : ''}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (it.confirm && !b.classList.contains('armed')) {
          b.classList.add('armed');
          b.querySelector('.lb').textContent = it.confirm;
          return;
        }
        if (it.sub) { fillSbMenu(it.sub()); return; }
        closeSbMenu();
        it.run && it.run();
      });
      sbMenu.appendChild(b);
    });
  }
  // 12-07 대화를 Markdown 파일로(다운로드\PolyChrome). 사진은 이름만 적는다
  function exportChat(c) {
    const who = (m) => (m.role === 'user' ? '나' : (headById(m.head) || {}).name || 'Polychrome');
    const lines = [`# ${c.title || '대화'}`, '', `- 내보낸 때: ${new Date().toLocaleString('ko-KR')}`, ...(c.folder ? [`- 프로젝트 폴더: ${c.folder}`] : []), ''];
    for (const m of c.messages) {
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      lines.push(`## ${who(m)}`, '');
      if (m.images && m.images.length) lines.push(m.images.map((im) => `(사진: ${im.name || '사진'})`).join(' '), '');
      lines.push(String(m.content || '').trim() || '(내용 없음)', '');
    }
    const safe = String(c.title || '대화').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    saveOut(safe + '.md', lines.join('\n'), '대화를')
  }
  function openSbMenu(items, x, y, anchor) {
    closeMenus();
    closeSbMenu();
    fillSbMenu(items);
    sbMenu.hidden = false;
    sbAnchor = anchor || null;
    if (sbAnchor) sbAnchor.classList.add('menu-open');
    const r = sbMenu.getBoundingClientRect();
    sbMenu.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px';
    sbMenu.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
    const first = sbMenu.querySelector('.sb-item:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
  }
  document.addEventListener('mousedown', (e) => { if (!sbMenu.hidden && !sbMenu.contains(e.target) && !sbAnchor?.contains(e.target)) closeSbMenu(); });
  document.addEventListener('keydown', (e) => {
    if (sbMenu.hidden) return;
    if (e.key === 'Escape') { closeSbMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...sbMenu.querySelectorAll('.sb-item:not(:disabled)')];
      const i = all.indexOf(document.activeElement);
      const n = all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
      if (n) { n.focus(); e.preventDefault(); }
    }
  });
  window.addEventListener('blur', closeSbMenu);
  window.addEventListener('resize', closeSbMenu);

  function moveTargets(c) {
    const list = [{ back: true, label: '뒤로', icon: 'back', sub: () => chatMenu(c) }, { sep: true }, { head: '이동할 위치' }];
    for (const {id, name} of sections) {
      if (id === 'projects') continue;
      const here = !c.folder && sectionOf(c) === id;
      list.push({ label: name, icon: 'edit', check: here, disabled: here, run: () => moveChat(c, null, id) });
    }
    state.projects.forEach((p) => list.push({ label: projName(p), icon: 'folder', check: c.folder === p.path, disabled: c.folder === p.path, run: () => moveChat(c, p.path) }));
    list.push({ sep: true }, { label: '새 프로젝트 폴더…', icon: 'plus', run: () => addProjectFolder(c) });
    return list;
  }
  function chatMenu(c) {
    const busy = busyWith(c);
    return [
      { label: c.pinned ? '고정 해제' : '고정', icon: 'pin', run: () => { c.pinned = !c.pinned; persist(); renderList(); } },
      { label: '이름 바꾸기', icon: 'rename', run: () => { renaming = c; renderList(); } },
      { label: '대화 내보내기 (Markdown)', icon: 'download', disabled: !c.messages.length, run: () => exportChat(c) },
      { label: '탐색기에서 열기', icon: 'folder', disabled: !c.messages.length, run: async () => { const u = c.messages.find((x) => x.role === 'user'); const res = await window.poly.revealChatOut(u ? u.content : '', !!c.temp); if (!res || !res.ok) actionNotice('만든 파일이 아직 없어요', false); } },
      { label: '대화 이동', icon: 'folder', more: true, disabled: busy, sub: () => moveTargets(c) },
      { sep: true },
      { label: '삭제', icon: 'trash', danger: true, disabled: busy, run: () => deleteChat(c) },
    ];
  }
  // 12-15 채팅 목록 정렬: 구역·프로젝트마다 따로 고른다. 만든 순(기본, 지금 목록 순서) · 마지막 대화 순(채팅·이름 바꾸기 시각) · 이름순.
  const CHAT_SORTS = [['created', '만든 순'], ['active', '마지막 대화 순'], ['name', '이름순']];
  const chatNames = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
  function chatSortMap() { try { const o = JSON.parse(pref.get('poly.chatSort', '{}')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
  const chatSortOf = (scope) => chatSortMap()[scope] || 'created';
  const lastActive = (c) => c.updated || (c.messages || []).reduce((t, m) => Math.max(t, Number(m.created) || 0), 0) || c.created || 0;
  function sortChats(items, scope) {
    const mode = chatSortOf(scope);
    if (mode === 'active') return items.slice().sort((a, b) => lastActive(b) - lastActive(a));
    if (mode === 'name') return items.slice().sort((a, b) => chatNames.compare(a.title || '', b.title || ''));
    return items;
  }
  function sortMenuItem(scope, back) {
    return { label: '대화 정렬', icon: 'sort', more: true, sub: () => [
      { back: true, label: '뒤로', icon: 'back', sub: back }, { sep: true }, { head: '대화 정렬' },
      ...CHAT_SORTS.map(([k, n]) => ({ label: n, icon: 'sort', check: chatSortOf(scope) === k, run: () => { const m = chatSortMap(); m[scope] = k; pref.set('poly.chatSort', JSON.stringify(m)); renderList(); } })),
    ] };
  }
  function projMenu(p) {
    const i = state.projects.indexOf(p);
    return [
      { label: '새 대화', icon: 'newchat', run: () => newChat(p.path) },
      { label: '프로젝트 편집', icon: 'rename', run: () => editProject(p) },
      { label: '탐색기에서 열기', icon: 'folder', run: () => window.poly.revealFolder(p.path) },
      sortMenuItem('proj:' + p.path, () => projMenu(p)),
      { label: '위로 이동', icon: 'up', disabled: i <= 0, run: () => moveProject(p, i - 1) },
      { label: '아래로 이동', icon: 'down', disabled: i >= state.projects.length - 1, run: () => moveProject(p, i + 1) },
      { sep: true },
      { label: '목록에서 제거', icon: 'x', danger: true, disabled: state.running, confirm: '한 번 더 누르면 제거 (대화는 일반으로)', run: () => removeProject(p) },
    ];
  }

  function inlineRename(host, current, save) {
    const inp = document.createElement('input');
    inp.className = 'rename';
    inp.value = current;
    inp.maxLength = 80;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      renaming = null;
      if (ok) save(inp.value.trim());
      persist();
      renderList();
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('click', (e) => e.stopPropagation());
    host.replaceWith(inp);
    requestAnimationFrame(() => { inp.focus(); inp.select(); });
  }

  const searchHits = new Map(); // 대화 id -> { i: 메시지 번호, before, word, after }
  function contentHit(c, q) {
    const ms = c.messages || [];
    for (let i = 0; i < ms.length; i++) {
      const t = typeof ms[i].content === 'string' ? ms[i].content : ''; const k = t.toLowerCase().indexOf(q); if (k < 0) continue;
      const flat = (s) => s.replace(/\s+/g, ' ');
      return { i, before: (k > 8 ? '…' : '') + flat(t.slice(Math.max(0, k - 8), k)), word: t.slice(k, k + q.length), after: flat(t.slice(k + q.length, k + q.length + 60)) };
    }
    return null;
  }
  // 찾은 메시지로 내려가서 잠깐 표시
  function jumpToMsg(i) { setTimeout(() => { const el = els.messages.querySelector(`[data-idx="${i}"]`); if (!el) return; el.scrollIntoView({ block: 'center' }); el.classList.remove('msg-found'); void el.offsetWidth; el.classList.add('msg-found'); }, 60); }
  function chatRow(c, indent, depth = 0) {
    const b = document.createElement('div');
    b.className = 'chat-item' + (indent ? ' indent' : '') + (c === state.current ? ' active' : '') + (depth ? ' child d' + depth : '');
    b.setAttribute('role', 'button');
    b.tabIndex = 0;
    b.draggable = renaming !== c;
    b.title = c.title;
    const kids = state.chats.some((k) => k.parentId === c.id);
    b.innerHTML = `<span class="t">${esc(c.title)}</span>${kids ? `<button class="icon-btn kid-tog${c.kidsClosed ? ' closed' : ''}" type="button" aria-expanded="${!c.kidsClosed}" title="${c.kidsClosed ? '이어지는 대화 펼치기' : '이어지는 대화 접기'}">${icon('chev')}</button>` : ''}<button class="icon-btn more" type="button" aria-label="대화 메뉴" title="더 보기">${icon('dots')}</button>`;
    const hit = searchHits.get(c.id);
    if (hit) { b.classList.add('has-hit'); const s = document.createElement('span'); s.className = 'hit'; s.append(hit.before); const m = document.createElement('mark'); m.textContent = hit.word; s.append(m, hit.after); b.querySelector('.t').after(s); }
    const open = () => { if (state.running && state.streamChat && state.streamChat.temp && c !== state.streamChat) return; /* 시크릿 대화는 떠나면 사라지므로 답하는 중엔 머문다 */ state.current = c; renderAll(); if (hit) jumpToMsg(hit.i); }; // 답하는 중에도 다른 대화는 볼 수 있다
    const menuAt = (x, y) => openSbMenu(chatMenu(c), x, y, b);
    b.addEventListener('click', (e) => {
      const more = e.target.closest('.more');
      if (more) { const r = more.getBoundingClientRect(); menuAt(r.left, r.bottom + 4); return; }
      if (e.target.closest('.kid-tog')) { c.kidsClosed = !c.kidsClosed; persist(); renderList(); return; }
      open();
    });
    b.addEventListener('dblclick', (e) => { if (c === state.current && !e.target.closest('.more')) { renaming = c; renderList(); } });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); menuAt(e.clientX, e.clientY); });
    b.addEventListener('keydown', (e) => {
      if (e.target !== b) return;
      if (e.key === 'Enter') open();
      if (e.key === 'F2') { renaming = c; renderList(); }
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const r = b.getBoundingClientRect(); menuAt(r.left + 24, r.bottom); }
    });
    b.addEventListener('dragstart', (e) => { dragging = { kind: 'chat', item: c }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.title); b.classList.add('dragging'); els.list.classList.add('drag-on'); });
    b.addEventListener('dragend', endListDrag);
    if (renaming === c) inlineRename(b.querySelector('.t'), c.title, (v) => { if (v) { c.title = v; c.updated = Date.now(); } });
    return b;
  }

  function endListDrag() {
    clearSectionMark();
    dragging = null;
    els.list.classList.remove('drag-on');
    els.list.querySelectorAll('.dragging, .drop-in, .drop-before, .drop-after').forEach((n) => n.classList.remove('dragging', 'drop-in', 'drop-before', 'drop-after'));
  }
  // accept(d) -> true when this target takes the current drag; drop(d, e) performs it
  function dropTarget(el, accept, drop, edge) {
    el.addEventListener('dragover', (e) => {
      if (!dragging || !accept(dragging)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      el.classList.remove('drop-in', 'drop-before', 'drop-after');
      el.classList.add(edge ? edge(dragging, e) : 'drop-in');
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop-in', 'drop-before', 'drop-after'); });
    el.addEventListener('drop', (e) => {
      if (!dragging || !accept(dragging)) return;
      e.preventDefault();
      const d = dragging;
      const where = edge ? edge(d, e) : 'drop-in';
      endListDrag();
      drop(d, where);
    });
  }

  const sections = (() => {
    const defaults = { general: '일반', projects: '프로젝트' };
    try {
      const rows = JSON.parse(pref.get('poly.sections', '[]'));
      if (Array.isArray(rows) && rows.every(r => r?.name && typeof r.name === 'string' && /^(general|projects|group-[a-f0-9-]+)$/.test(r.id))
          && new Set(rows.map(r => r.id)).size === rows.length && Object.keys(defaults).every(id => rows.some(r => r.id === id))) return rows;
    } catch {}
    const ids = pref.get('poly.secOrder', '') === 'projects,general' ? ['projects','general'] : ['general','projects'];
    return ids.map(id => ({id, name: defaults[id]}));
  })();
  for (const {id} of sections) secOpen[id] = pref.get('poly.sec.' + id, '1') === '1';
  function sectionOf(c) { return sections.some(r => r.id !== 'projects' && r.id === c.section) ? c.section : 'general'; }
  function expandSection(id) { secOpen[id] = true; pref.set('poly.sec.' + id, '1'); }
  function saveSections() { pref.set('poly.sections', JSON.stringify(sections)); renderList(); }
  function positionSection(id, target, after) {
    const from = sections.findIndex(r => r.id === id);
    if (from < 0 || id === target || !sections.some(r => r.id === target)) return;
    const [row] = sections.splice(from, 1);
    sections.splice(sections.findIndex(r => r.id === target) + Number(after), 0, row);
    saveSections();
  }
  function addSectionAfter(key) {
    const row = document.createElement('div');
    row.className = 'sec-label';
    const host = document.createElement('span');
    row.append(host);
    const next = sections[sections.findIndex(r => r.id === key) + 1];
    const before = next && els.list.querySelector('[data-section="' + next.id + '"]');
    els.list.insertBefore(row, before || null);
    inlineRename(host, '새 구역', name => {
      if (!name) return;
      if (sections.some(r => r.name === name)) return flash('이미 있는 구역 이름입니다');
      const id = 'group-' + crypto.randomUUID();
      sections.splice(sections.findIndex(r => r.id === key) + 1, 0, {id, name});
      expandSection(id);
      saveSections();
    });
    row.querySelector('input').setAttribute('aria-label', '새 구역 이름');
    row.scrollIntoView({block:'nearest'});
  }
  els.list.addEventListener('contextmenu', e => {
    if (e.target !== els.list && !e.target.closest('.list-note')) return;
    e.preventDefault();
    openSbMenu([{label:'구역 추가', icon:'plus', run:() => addSectionAfter(sections.at(-1).id)}], e.clientX, e.clientY, els.list);
  });

  // Each section extends through its children, including the trailing blank area.
  function sectionDrop(y) {
    const headers = [...els.list.querySelectorAll('[data-section]')];
    const next = headers.find(h => {
      const r = h.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return next ? {target:next.dataset.section, marker:next, after:false}
      : {target:headers.at(-1).dataset.section, marker:els.list.lastElementChild, after:true};
  }
  function clearSectionMark() {
    els.list.querySelector('.sec-before,.sec-after')?.classList.remove('sec-before','sec-after');
  }
  els.list.addEventListener('dragover', e => {
    if (dragging?.kind !== 'sec') return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const {marker, after} = sectionDrop(e.clientY);
    clearSectionMark();
    marker.classList.add(after ? 'sec-after' : 'sec-before');
  });
  els.list.addEventListener('dragleave', e => {
    if (!els.list.contains(e.relatedTarget)) clearSectionMark();
  });
  els.list.addEventListener('drop', e => {
    if (dragging?.kind !== 'sec') return;
    e.preventDefault();
    const {target, after} = sectionDrop(e.clientY);
    const id = dragging.item;
    endListDrag();
    positionSection(id, target, after);
  });

  function sectionMenu(key, label) {
    const index = sections.findIndex(r => r.id === key);
    const rename = () => {
      label.draggable = false;
      inlineRename(label.querySelector('.st'), sections[index].name, name => {
        if (!name) return;
        if (sections.some(r => r.name === name && r.id !== key)) return flash('이미 있는 구역 이름입니다');
        sections[index].name = name;
        saveSections();
      });
    };
    const items = [
      { label:'구역 추가', icon:'plus', run:() => addSectionAfter(key) },
      { label:'이름 바꾸기', icon:'edit', run:rename },
      sortMenuItem('sec:' + key, () => sectionMenu(key, label)),
      { sep:true },
      { label:'위로 이동', icon:'up', disabled:index === 0, run:() => positionSection(key, sections[index-1].id, false) },
      { label:'아래로 이동', icon:'down', disabled:index === sections.length-1, run:() => positionSection(key, sections[index+1].id, true) }
    ];
    if (key.startsWith('group-')) items.push({label:'빈 구역 삭제', icon:'trash', danger:true,
      disabled:state.chats.some(c => !c.folder && c.section === key), run:() => { sections.splice(index,1); saveSections(); }});
    return items;
  }

  function secLabel(key, title, actions) {
    const label = document.createElement('div');
    label.className = 'sec-label';
    label.setAttribute('role', 'button');
    label.tabIndex = 0;
    label.setAttribute('aria-expanded', String(secOpen[key]));
    label.innerHTML = `<span class="st">${esc(title)}<span class="chev">${icon('chev')}</span></span><span class="acts">${actions || ''}</span>`;
    const toggle = () => { secOpen[key] = !secOpen[key]; pref.set('poly.sec.' + key, secOpen[key] ? '1' : '0'); renderList(); };
    label.addEventListener('click', (e) => { if (!e.target.closest('.acts')) toggle(); });
    label.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === label) toggle(); });
    els.list.appendChild(label);
    if (key !== 'pinned') {
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'icon-btn sec-more'; more.title = '구역 관리';
      more.setAttribute('aria-label', title + ' 구역 관리'); more.innerHTML = icon('dots');
      label.querySelector('.acts').append(more); // 12-15 "…"는 +의 오른쪽 끝에 둔다
      more.onclick = () => {
        const r = more.getBoundingClientRect();
        openSbMenu(sectionMenu(key, label), r.left, r.bottom + 4, more);
      };
      label.dataset.section = key;
      label.draggable = true;
      label.addEventListener('dragstart', (e) => { if (e.target.closest('.acts')) return; dragging = { kind: 'sec', item: key }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', title); label.classList.add('dragging'); els.list.classList.add('drag-on'); });
      label.addEventListener('dragend', endListDrag);
      label.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openSbMenu(sectionMenu(key, label), e.clientX, e.clientY, label);
      });
    }
    return label;
  }

  // 12-06 이어지는 대화(자식)는 부모 바로 밑에 한 단계 들여서 보여 준다.
  function withChildren(items) {
    const ids = new Set(items.map((c) => c.id)); const out = [];
    const add = (c, depth) => { out.push([c, depth]); if (c.kidsClosed && !state.query.trim()) return; items.filter((k) => k.parentId === c.id).forEach((k) => add(k, Math.min(depth + 1, 3))); };
    items.filter((c) => !c.parentId || !ids.has(c.parentId)).forEach((c) => add(c, 0));
    return out;
  }
  function renderList() {
    const q = state.query.trim().toLowerCase();
    // 12-07 제목뿐 아니라 대화 안의 글도 찾는다(두 글자부터). 글에서 찾았으면 줄 아래에 그 부분을 보여 준다
    searchHits.clear();
    const match = (c) => { if (c.temp) return false; if (!q || c.title.toLowerCase().includes(q)) return true; const h = q.length >= 2 && !state.dbPending && (state.dbIds && state.dbQuery === q && !state.dbIds.has(c.id) ? null : contentHit(c, q)); if (h) searchHits.set(c.id, h); return !!h; };   // 시크릿 대화는 목록에 안 보임
    const show = (key) => q || secOpen[key];
    els.list.innerHTML = '';

    // pinned
    const pinned = state.chats.filter((c) => c.pinned && match(c));
    if (pinned.length) {
      const lab = secLabel('pinned', '고정됨');
      dropTarget(lab, (d) => d.kind === 'chat' && !d.item.pinned, (d) => { d.item.pinned = true; persist(); renderList(); });
      if (show('pinned')) pinned.forEach((c) => els.list.appendChild(chatRow(c, false)));
    }

    const renderGeneral = ({id, name}) => {
      const chats = state.chats.filter(c => !c.pinned && !c.folder && sectionOf(c) === id && match(c));
      if (!chats.length && q) return;
      const lab = secLabel(id, name, '<button class="icon-btn add" type="button" title="새 대화" aria-label="새 대화">' + icon('plus') + '</button>');
      lab.querySelector('.add').onclick = () => { expandSection(id); newChat(null, id); };
      dropTarget(lab, d => d.kind === 'chat' && !busyWith(d.item) && (d.item.folder || d.item.pinned || sectionOf(d.item) !== id),
        d => { d.item.pinned = false; moveChat(d.item, null, id); });
      if (!show(id)) return;
      withChildren(sortChats(chats, 'sec:' + id)).forEach(([c, depth]) => els.list.appendChild(chatRow(c, false, depth)));
      if (!chats.length) els.list.insertAdjacentHTML('beforeend', '<div class="list-note">대화가 없습니다</div>');
    };
    const renderProjects = ({name}) => {
    // projects
    const lab = secLabel('projects', name, `<button class="icon-btn add" type="button" title="프로젝트 폴더 추가" aria-label="프로젝트 폴더 추가">${icon('plus')}</button>`);
    lab.querySelector('.add').addEventListener('click', () => addProjectFolder());
    if (!show('projects')) return;
    if (!state.projects.length && !q) els.list.insertAdjacentHTML('beforeend', '<div class="list-note">폴더를 추가하면 여기에 모입니다</div>');

    state.projects.forEach((p) => {
      const items = state.chats.filter((c) => !c.pinned && c.folder === p.path && match(c));
      if (q && !items.length) return;
      const open = q ? true : !p.collapsed;
      const row = document.createElement('div');
      row.className = 'proj';
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', String(open));
      row.tabIndex = 0;
      row.title = p.path;
      row.draggable = renaming !== p;
      row.innerHTML = `<span class="chev">${icon('chev')}</span>${icon('folder')}<span class="pn">${esc(projName(p))}</span>` +
        `<span class="acts"><button class="icon-btn more" type="button" title="더 보기" aria-label="프로젝트 메뉴">${icon('dots')}</button>` +
        `<button class="icon-btn add" type="button" title="이 프로젝트에서 새 대화" aria-label="새 대화">${icon('plus')}</button></span>`;
      const toggle = () => { p.collapsed = !p.collapsed; persist(); renderList(); };
      const menuAt = (x, y) => openSbMenu(projMenu(p), x, y, row);
      row.addEventListener('click', (e) => {
        if (e.target.closest('.add')) { newChat(p.path); return; }
        const more = e.target.closest('.more');
        if (more) { const r = more.getBoundingClientRect(); menuAt(r.left, r.bottom + 4); return; }
        toggle();
      });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); menuAt(e.clientX, e.clientY); });
      row.addEventListener('keydown', (e) => {
        if (e.target !== row) return;
        if (e.key === 'Enter') toggle();
        if (e.key === 'F2') { renaming = p; renderList(); }
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const r = row.getBoundingClientRect(); menuAt(r.left + 24, r.bottom); }
      });
      row.addEventListener('dragstart', (e) => { dragging = { kind: 'proj', item: p }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', projName(p)); row.classList.add('dragging'); els.list.classList.add('drag-on'); });
      row.addEventListener('dragend', endListDrag);
      dropTarget(row,
        (d) => (d.kind === 'chat' && (d.item.folder !== p.path || d.item.pinned) && !busyWith(d.item)) || (d.kind === 'proj' && d.item !== p),
        (d, where) => {
          if (d.kind === 'chat') { d.item.pinned = false; moveChat(d.item, p.path); return; }
          const to = state.projects.indexOf(p) + (where === 'drop-after' ? 1 : 0);
          moveProject(d.item, state.projects.indexOf(d.item) < to ? to - 1 : to);
        },
        (d, e) => {
          if (d.kind !== 'proj') return 'drop-in';
          const r = row.getBoundingClientRect();
          return e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after';
        });
      if (renaming === p) inlineRename(row.querySelector('.pn'), projName(p), (v) => { p.name = v && v !== baseName(p.path) ? v : undefined; });
      els.list.appendChild(row);
      if (open) {
        withChildren(sortChats(items, 'proj:' + p.path)).forEach(([c, d]) => els.list.appendChild(chatRow(c, true, d)));
        if (!items.length) els.list.insertAdjacentHTML('beforeend', '<div class="list-note indent">대화가 없습니다</div>');
      }
    });
    };
    sections.forEach(row => row.id === 'projects' ? renderProjects(row) : renderGeneral(row));
  }

  // 12-07 답 아래 '참고 자료 N' — 누르면 자료 창고에서 붙인 조각 목록, 항목을 누르면 원문을 창으로
  function refsChip(refs, wrap) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'refs-chip'; b.setAttribute('aria-expanded', 'false');
    b.title = '답할 때 함께 본 자료 창고 조각'; b.textContent = `참고 자료 ${refs.length}`;
    b.addEventListener('click', () => {
      let list = wrap.querySelector('.refs-list');
      if (list) { list.remove(); b.setAttribute('aria-expanded', 'false'); return; }
      list = document.createElement('div'); list.className = 'refs-list';
      refs.forEach((r) => {
        const it = document.createElement('button'); it.type = 'button'; it.className = 'refs-item';
        it.innerHTML = `<span class="refs-n">${Number(r.n) || ''}</span><span class="refs-h"></span><span class="refs-p"></span>`;
        it.querySelector('.refs-h').textContent = r.heading || r.doc || '';
        it.querySelector('.refs-p').textContent = r.packName || r.pack || '';
        if (r.url) { const lk = document.createElement('span'); lk.className = 'refs-link'; lk.setAttribute('role', 'link'); lk.title = r.url; lk.textContent = '원문 ↗'; lk.addEventListener('click', (ev) => { ev.stopPropagation(); window.poly.openLink(r.url).then((x) => { if (x && x.blocked) flash('지금은 인터넷 차단 모드라 바깥 브라우저로 열지 않습니다'); }); }); it.appendChild(lk); }
        it.addEventListener('click', () => openRef(r));
        list.appendChild(it);
      });
      wrap.appendChild(list); b.setAttribute('aria-expanded', 'true');
    });
    return b;
  }
  async function openRef(r) {
    let d = null; try { d = await window.poly.kbRead(r.pack, r.id); } catch { /* 없음 */ }
    openDialog((api) => {
      api.card.classList.add('dlg-wide');
      api.card.innerHTML = '<div class="dlg-title"></div><div class="dlg-sub"></div><pre class="dlg-pre"></pre><div class="dlg-acts">'+(r.url?'<button type="button" class="dlg-btn dlg-open">위키백과에서 열기</button>':'')+'<button type="button" class="dlg-btn dlg-ok">닫기</button></div>';
      api.card.querySelector('.dlg-title').textContent = r.heading || r.doc || '참고 자료';
      api.card.querySelector('.dlg-sub').textContent = (r.packName || r.pack || '') + (d && d.date ? ` · ${d.date}` : '');
      api.card.querySelector('.dlg-pre').textContent = d && !d.error && d.text && d.doc === r.doc ? d.text : '자료를 찾지 못했습니다 (팩이 지워졌거나 바뀜)';
      const ok = api.card.querySelector('.dlg-ok'); ok.addEventListener('click', () => api.close(true)); api.onEnter = () => api.close(true);
      const op = api.card.querySelector('.dlg-open'); if (op) op.addEventListener('click', () => window.poly.openLink(r.url).then((x) => { if (x && x.blocked) flash('지금은 인터넷 차단 모드라 바깥 브라우저로 열지 않습니다'); }));
      setTimeout(() => ok.focus(), 30);
    });
  }

  function metaText(m) {
    if (!m) return '';
    const bits = [];
    if (m.engine) bits.push('처리 모델 · ' + m.engine);
    if (m.swapped) bits.push(`모델 교체 ${Number(m.swapSeconds || 0).toFixed(1)}초`);
    if (m.tokensPerSecond) bits.push(`${m.tokensPerSecond.toFixed(1)} tok/s`);
    if (m.completionTokens != null) bits.push(`출력 ${m.completionTokens}토큰`);
    if (m.escalated) bits.push(`9B 답변 점검 실패 → 35B로 다시 답변 (${m.escalated.join(', ')})`);
    if (m.contextOmitted) bits.push(`이전 대화 ${m.contextOmitted}개 제외 · 원본 보존`);
    if (m.totalSeconds != null) bits.push(`전체 ${m.totalSeconds.toFixed(1)}초`);
    return bits.join(' · ');
  }

  // Model selection stays independent of the internal route.
  const labelOf = (m) => m.via || m.head;
  // Every assistant message carries its label, so the rule is the same everywhere.
  const whoNeeded = () => true;

  // 에이전트 수정안 카드: 파일별 diff 미리보기 + 적용 버튼. 적용을 누를 때만 파일에 쓴다.
  function agentCard(m) {
    const a = m.meta.agent;
    const card = document.createElement('div');
    card.className = 'agent-card';
    const files = a.files || [];
    card.innerHTML = files.map((f) => `<details class="agent-file"${files.length === 1 ? ' open' : ''}><summary>${esc(f.path)} <span class="ad">+${f.added} −${f.removed}</span></summary><pre class="agent-diff">${f.diff.split('\n').map((l) => `<span class="${l[0] === '+' ? 'dadd' : l[0] === '-' ? 'ddel' : ''}">${esc(l)}</span>`).join('')}</pre></details>`).join('');
    if (files.length) {
      // 적용 전: [적용] [버리기]. 적용 후: 작은 회색 "적용됨 · 파일 N개" + [되돌리기] (비활성 '적용됨' 버튼 없음). 백업 경로는 접이식 세부.
      const bar = document.createElement('div');
      bar.className = 'agent-bar';
      if (!m.applied && !m.reverted && a.applied) m.applied = `${a.applied.written.length}개 파일 자동 적용 · 백업: ${a.applied.backupDir}`;
      const mk = (cls, label) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; return b; };
      const render = () => {
        bar.innerHTML = '';
        if (m.applied) {
          const n = files.length;
          const st = document.createElement('span'); st.className = 'agent-state'; st.textContent = a.design ? '디자인 적용됨 · 앱을 재시작해 주세요' : `적용됨 · 파일 ${n}개`;
          const rv = mk('agent-apply agent-revert', '되돌리기');
          rv.addEventListener('click', async () => {
            rv.disabled = true;
            const r = await window.poly.agentRevert(a.id);
            if (r.error) { rv.disabled = false; st.textContent = r.error; return; }
            m.applied = null; m.reverted = true; persist(); render();
            const note = document.createElement('span'); note.className = 'agent-state'; note.textContent = `${r.restored.length}개 파일 복원` + (r.keptNewFiles.length ? ` · 새 파일은 삭제하지 않음: ${r.keptNewFiles.join(', ')}` : '');
            bar.appendChild(note);
          });
          bar.append(st, rv);
          const det = document.createElement('details'); det.className = 'agent-path';
          det.innerHTML = `<summary>세부</summary><div>${esc(String(m.applied))}</div>`;
          bar.appendChild(det);
        } else if (m.discarded) {
          const st = document.createElement('span'); st.className = 'agent-state'; st.textContent = '버렸음 · 파일은 바뀌지 않았습니다';
          bar.appendChild(st);
        } else {
          const apply = mk('agent-apply', m.reverted ? '다시 적용' : (a.solved ? '적용' : '그래도 적용'));
          const discard = mk('agent-apply agent-discard', '버리기');
          const note = document.createElement('span'); note.className = 'agent-state';
          apply.addEventListener('click', async () => {
            apply.disabled = true;
            const r = await window.poly.agentApply(a.id);
            if (r.error) { apply.disabled = false; note.textContent = r.error; return; }
            m.applied = (a.design ? "디자인 적용 완료 · 앱을 재시작해 주세요. " : "") + `${r.written.length}개 파일 적용 · 백업: ${r.backupDir}`; m.reverted = false; persist(); render();
          });
          discard.addEventListener('click', () => { m.discarded = true; persist(); render(); });
          bar.append(apply, discard, note);
        }
      };
      render();
      card.appendChild(bar);
    }
    return card;
  }

  function messageEl(m, showWho = true) {
    const wrap = document.createElement('div');
    wrap.className = `msg ${m.role}`;
    const h = m.role === 'assistant' ? headById(labelOf(m)) : null;
    if (h) wrap.style.setProperty('--hc', color(h.id));
    wrap.innerHTML = (m.role === 'assistant' ? '<div class="who"></div>' : '') + '<div class="body"></div>';
    if (m.role === 'user' && m.files && m.files.length) {
      const fc = document.createElement('div');
      fc.className = 'fchips';
      fc.innerHTML = m.files.map((f) => `<span class="achip">${icon('clip')}${esc(f.name)}${f.truncated ? ' (일부)' : ''}</span>`).join('');
      wrap.insertBefore(fc, wrap.firstChild);
    }
    const goneImgs = (m.gone || []).filter((g) => g.kind === 'image');
    if ((m.role === 'user' || m.role === 'assistant') && ((m.images && m.images.length) || goneImgs.length)) {
      const ui = document.createElement('div'); ui.className = 'uimgs' + (m.role === 'assistant' ? ' aimgs' : '');
      const bm = binBySig(); const imgs = m.images || []; const live = imgs.filter((im) => !bm.has(goneSig(im.url)));
      imgs.forEach((im) => {
        const be = bm.get(goneSig(im.url)); if (be) { ui.appendChild(goneCard(be, true)); return; }
        const el = document.createElement('img'); el.alt = im.name || '이미지'; el.src = im.url; el.title = '크게 보기';
        el.addEventListener('click', () => openLightbox(live, live.indexOf(im), { fromChat: true })); ui.appendChild(el);
      });
      goneImgs.forEach((g) => ui.appendChild(goneCard(g, false)));
      ui.oncontextmenu = e => {
        const img = e.target.closest('img');
        if (img) pictureContext(e, img, img.alt, ui.extraActions?.());
      };
      wrap.insertBefore(ui, wrap.querySelector('.body'));
    }
    const whoEl = wrap.querySelector('.who');
    if (m.meta) { wrap.dataset.meta = metaText(m.meta); if (whoEl) whoEl.title = wrap.dataset.meta; }
    if (m.role === 'assistant' && !showWho) wrap.classList.add('nowho');
    const body = wrap.querySelector('.body');
    if (m.role === 'user') { body.classList.add('md'); body.innerHTML = renderMarkdown(String(m.content || '')); decorateLinks(body); } // 12-15 내가 쓴 글도 마크다운(굵게·목록·표·코드)과 수식(LaTeX)으로 보여 준다(원문은 그대로 저장·복사)
    else if (m.error) body.innerHTML = `<span class="err">${esc(m.error)}</span>`;
    else if (m.aborted && !m.content) body.innerHTML = '<span class="muted-note">응답을 중단했습니다.</span>';
    else if (m.role === 'assistant' && m.meta && m.meta.model3d && (m.meta.model3d.png || m.meta.model3d.glb)) {
      body.innerHTML = renderMarkdown(String(m.content || '').replace(/\n*파일:\s*.+$/m, ''));
      const box = document.createElement('div'); box.className = 'vid-box'; body.appendChild(box);
      (async () => { try { const g = m.meta.model3d.glb && window.GlbView ? await window.poly.modelRead(m.meta.model3d.glb) : null; if (!box.isConnected) return; if (g && g.bytes) { const gvw = window.GlbView.create(box, g.bytes.buffer ? g.bytes.buffer.slice(g.bytes.byteOffset, g.bytes.byteOffset + g.bytes.byteLength) : g.bytes); if (box._set) box._set(gvw); return; } } catch (e) { box.textContent = ''; }
        if (!box.isConnected) return;
        const model = m.meta.model3d;
        const ok = await bindPreview(model.gif || model.png, box, () => {
          const im = document.createElement('img');
          im.alt = '3D 모델 미리보기';
          box.appendChild(im);
          return im;
        }, model.gif ? 'image/gif' : 'image/png');
        if (!ok) box.remove();
      })();
      let gv = null; box._set = (v) => { gv = v; };
      body.appendChild(moreRow(() => [...(gv ? [{ label: gv.spinning() ? '자동 회전 끄기' : '자동 회전 켜기', run: () => gv.toggleSpin() }, { label: '처음 시점으로', run: () => gv.resetView() }, { sep: true }] : []), { label: '지금 보이는 모습을 PNG 로 저장', run: async () => { if (!gv) return; const buf = await gv.snapshot(); if (!buf) { toast('이미지를 만들지 못했어요'); return; } const o = await window.poly.viewSave(new Uint8Array(buf)); if (o && o.error) toast(o.error); else { toast('PNG 로 저장했어요'); window.poly.showSaved(o.file); } } }, { label: 'Blender 로 열어서 직접 고치기', run: async () => { const o = await window.poly.modelOpenBlender(m.meta.model3d.glb); if (o && o.error) toast(o.error); } }, { label: '저장된 위치 보기', icon: 'folder', run: () => window.poly.showSaved(m.meta.model3d.glb) }]));
    }
    else if (m.role === 'assistant' && m.meta && m.meta.doc && m.meta.doc.file) {
      body.innerHTML = renderMarkdown(String(m.content || '').replace(/\n*파일:\s*.+$/m, ''));
      const kindName = { pdf: 'PDF', pptx: '발표 자료', docx: '문서', xlsx: '엑셀 표' }[m.meta.doc.type] || '문서';
      const card = document.createElement('div'); card.className = 'doc-card';
      card.innerHTML = '<div class="doc-ext">' + esc(String(m.meta.doc.type || '').toUpperCase()) + '</div><div class="doc-main"><div class="doc-name">' + esc(m.meta.doc.name || '') + '</div><div class="doc-sub">' + kindName + '</div></div><div class="doc-act"><button type="button" class="doc-btn doc-open">열기</button><button type="button" class="doc-btn doc-dir">폴더에서 보기</button></div>';
      if (m.meta.doc.type === 'pdf') {
        card.classList.add('pdf-card');
        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'doc-btn doc-preview';
        preview.textContent = '미리 보기';
        preview.addEventListener('click', () => {
          const file = m.meta.doc.file.replace(/\\/g, '/');
          const split = file.lastIndexOf('/');
          previewOpen(fileUrl(file.slice(0, split), file.slice(split + 1)));
        });
        card.querySelector('.doc-act').prepend(preview);
      }
      if (m.meta.doc.type !== 'pdf') {
        const open = card.querySelector('.doc-open');
        open.textContent = '미리 보기';
        open.onclick = () => openOfficePreview(m.meta.doc);
      } else card.querySelector('.doc-open').addEventListener('click', async () => { const r = await window.poly.docOpen(m.meta.doc.file).catch((e) => ({ error: e.message })); if (r && r.error) toast(r.error); });
      card.querySelector('.doc-dir').addEventListener('click', () => window.poly.showSaved(m.meta.doc.file));
      body.appendChild(card);
      const pvBox = document.createElement('div'); pvBox.className = 'pv-box'; body.appendChild(pvBox);
      if (m.meta.doc.type === 'pdf') buildPdfPreview(pvBox, m.meta.doc);
      else (async () => { const spec = await window.poly.docSpec(m.meta.doc.file).catch(() => null); if (!spec) { pvBox.remove(); return; } try { buildDocPreview(pvBox, spec); } catch (e) { pvBox.remove(); } })();
    }
    else if (m.role === 'assistant' && m.meta && m.meta.design && m.meta.design.file) {
      body.innerHTML = renderMarkdown(String(m.content || '').replace(/\n*파일:\s*.+$/m, ''));
      const box = document.createElement('div'); box.className = 'dsg-box'; body.appendChild(box);
      (async () => { const r = await window.poly.designRead(m.meta.design.file); if (!r || !r.html) { box.remove(); return; } const f = document.createElement('iframe'); f.className = 'dsg-frame'; f.setAttribute('sandbox', ''); f.title = '화면 시안'; f.srcdoc = r.html; box.appendChild(f); })();
      body.appendChild(moreRow(() => [{ label: 'PNG 이미지로 저장', run: async () => { toast('이미지로 만드는 중…'); const o = await window.poly.designPng(m.meta.design.file); if (o && o.error) toast(o.error); else { toast('PNG 로 저장했어요'); window.poly.showSaved(o.file); } } }, { label: '저장된 위치 보기', icon: 'folder', run: () => window.poly.showSaved(m.meta.design.file) }]));
    }
    else if (m.role === 'assistant' && m.meta && m.meta.video && m.meta.video.file) {
      body.innerHTML = renderMarkdown(String(m.content || '').replace(/\n+파일:\s*.+$/m, '')); // 12-15 줄 맨 앞의 "파일:"만 숨긴다(회의 요약 끝의 "녹음 파일: 경로"는 보여 준다)
      const vf = m.meta.video.file; const box = document.createElement('div'); box.className = 'vid-box'; body.appendChild(box);
      chatPreview(vf, box);

      if (m.meta.music && Array.isArray(m.meta.music.alts)) m.meta.music.alts.forEach((af, ai) => { const ab = document.createElement('div'); ab.className = 'vid-box'; const lb = document.createElement('div'); lb.className = 'muted'; lb.textContent = '후보 ' + (ai + 2); lb.style.cssText = 'font-size:12px;margin:8px 0 2px'; body.appendChild(lb); body.appendChild(ab); chatPreview(af, ab, lb); });
      const reelEd = m.meta.video.reel && m.meta.video.raw ? reelEditor(m) : null; if (reelEd) body.appendChild(reelEd);
      body.appendChild(moreRow(() => [...(reelEd ? [{ label: '구간 편집', run: () => reelEd._toggle() }] : []), { label: '저장된 위치 보기', icon: 'folder', run: () => window.poly.showSaved(m.meta.video.file) }]));
    }
    else if (m.role === 'assistant' && m.images && m.images.length && imgInfo(m)) {
      const ii = imgInfo(m); body.innerHTML = renderMarkdown(String(m.content || '').replace(/\n*요청문\(영어\):[\s\S]*$/, '').replace(/\n+파일:\s*[A-Za-z]:\\[^\n]*\s*$/, ''));
      // 12-12 프로젝트 폴더가 연결된 대화면 "프로젝트에 넣기"(누를 때만 파일을 쓴다): Unity 는 Assets/Polychrome/Generated 에 스프라이트/텍스처 설정과 함께
      if (ii.file) {
        // 12-13 그림 메뉴: "..." 버튼 또는 그림 우클릭. 되돌리기 / 고칠 곳 가리키기 / 프로젝트에 넣기
        const row = document.createElement('div'); row.className = 'igi-act';
        const doUndo = async () => {
          if (state.running) return flash('답을 만드는 중에는 바꿀 수 없어요');
          const setFile = (nf) => { const of = m.meta.image.file; m.content = String(m.content || '').split(of).join(nf); m.meta.image.file = nf; };
          if (!m.alt) {
            const r = await window.poly.imageRead({ file: ii.prev }).catch((e) => ({ error: e.message }));
            if (!r || !r.ok) return flash((r && r.error) || '이전 그림을 불러오지 못했어요');
            m.alt = { url: m.images[0].url, file: m.meta.image.file }; m.images[0] = { ...m.images[0], url: r.url }; setFile(ii.prev);
          } else { m.images[0] = { ...m.images[0], url: m.alt.url }; setFile(m.alt.file); m.alt = null; }
          try { persist(); } catch { /* 저장 실패는 무시 */ } renderMessages(); flash(m.alt ? '편집 전 그림으로 돌렸어요. 이어서 고치면 이 그림이 바탕이에요' : '편집한 그림으로 돌아왔어요');
        };
        const doPoint = () => {
          if (state.running) return flash('답을 만드는 중에는 쓸 수 없어요');
          openPointer(m.images[0].url, (box) => {
            if (state.images.length >= MAX_IMAGES) return flash('사진은 ' + MAX_IMAGES + '장까지');
            state.images.push({ name: '가리킨 그림', url: m.images[0].url, box }); renderImages(); renderCtx();
            flash('가리킨 곳을 표시했어요. 무엇을 할지 적어서 보내세요 (예: 파란색으로 바꿔줘, 지워줘)'); els.input.focus();
          });
        };
        const doImport = async () => {
          if (ii.imported) return;
          flash('프로젝트에 넣는 중…');
          const list = ii.files && ii.files.length ? ii.files : [ii.file]; const rels = []; let last = null, err = null;
          for (const f of list) { const r = await window.poly.imageImport({ file: f, folder: state.current.folder, prompt: ii.prompt }).catch((e) => ({ error: e.message })); if (r && r.ok) { rels.push(r.rel); last = r; } else { err = (r && r.error) || '넣지 못했어요'; break; } }
          if (rels.length) { ii.imported = rels.length > 1 ? rels[0] + ' 외 ' + (rels.length - 1) + '장' : rels[0]; try { persist(); } catch { /* 저장 실패는 무시 */ } flash(rels.length > 1 ? rels.length + '장을 프로젝트에 넣었어요' + (err ? ' (나머지는 실패: ' + err + ')' : '') : last.kind === 'sprite' ? (last.transparent ? '배경을 투명하게 만들어 ' : '') + '스프라이트로 넣었어요. Unity 창을 한 번 눌러 가져오기를 기다려 주세요' : last.kind === 'texture' ? '텍스처로 넣었어요. Unity 창을 한 번 눌러 가져오기를 기다려 주세요' : '프로젝트에 넣었어요'); }
          else flash(err || '넣지 못했어요');
        };
        const toBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const doTransparent = async () => { flash('배경을 지우는 중…'); const r = await window.poly.imageExport({ file: m.meta && m.meta.image ? m.meta.image.file : ii.file }).catch((e) => ({ error: e.message })); if (!r || !r.ok) return flash((r && r.error) || '내보내지 못했어요'); await saveOut(r.name, toBytes(r.b64), '투명 배경 그림을'); };
        const doPlain = async () => { const r = await window.poly.imageExport({ file: m.meta && m.meta.image ? m.meta.image.file : ii.file, plain: true }).catch((e) => ({ error: e.message })); if (!r || !r.ok) return flash((r && r.error) || '저장하지 못했어요'); await saveOut(r.name, toBytes(r.b64), '그림을'); };
        const doSheet = async () => { flash('한 장으로 이어 붙이는 중…'); const r = await window.poly.imageSheet({ files: ii.files }).catch((e) => ({ error: e.message })); if (!r || !r.ok) return flash((r && r.error) || '이어 붙이지 못했어요'); await saveOut(r.name, toBytes(r.b64), '이어 붙인 그림을'); };
        const items = () => [
          ...(ii.prev && m.meta && m.meta.image ? [{ label: m.alt ? '편집한 그림으로 돌아가기' : '편집 전 그림으로 되돌리기', icon: 'back', run: doUndo }] : []),
          { label: '저장된 위치 보기', icon: 'folder', run: () => window.poly.showSaved(m.meta && m.meta.image ? m.meta.image.file : ii.file) },
          { label: '고칠 곳 가리키기', icon: 'at', run: doPoint },
          { label: '그림 저장', icon: 'download', run: doPlain },
          { label: '투명 배경으로 저장', icon: 'download', run: doTransparent },
          ...(ii.files && ii.files.length > 1 ? [{ label: '한 장으로 이어 붙여 저장', icon: 'download', run: doSheet }] : []),
          ...(state.current && state.current.folder ? [{ sep: true }, { label: ii.imported ? '프로젝트에 넣음: ' + ii.imported : (ii.files && ii.files.length > 1 ? '프로젝트에 ' + ii.files.length + '장 넣기' : '프로젝트에 넣기'), icon: 'import', run: doImport }] : []),
        ];
        const mb = document.createElement('button'); mb.type = 'button'; mb.className = 'icon-btn igi-more'; mb.title = '그림 메뉴 (그림을 우클릭해도 열려요)'; mb.setAttribute('aria-label', '그림 메뉴'); mb.innerHTML = icon('dots');
        mb.addEventListener('click', (e) => { e.stopPropagation(); const r = mb.getBoundingClientRect(); openSbMenu(items(), r.left, r.bottom + 4, mb); });
        row.appendChild(mb);
        const pictures = wrap.querySelector('.uimgs');
        if (pictures) pictures.extraActions = items;
        body.appendChild(row);
      }
    }
    else body.innerHTML = renderMarkdown((m.gone && m.gone.length ? String(m.content || '').replace(/\n*요청문\(영어\):[\s\S]*$/, '').replace(/\n*파일:\s*.+$/m, '') : (m.content || ''))) + (m.aborted ? '<p class="muted-note">(여기서 중단했습니다)</p>' : '');
    { // 12-15 지운 3D·음악·영상 자리: 미리보기는 걷어 내고 "삭제된 파일" 카드(최근 삭제면 되돌리기)
      const mf = m.meta && ((m.meta.model3d && (m.meta.model3d.png || m.meta.model3d.glb)) || (m.meta.music && m.meta.music.file) || (m.meta.video && m.meta.video.file));
      const be = mf ? binBySig().get(mf) : null;
      if (be) { body.querySelectorAll('.vid-box, .igi-act').forEach((n) => n.remove()); body.appendChild(goneCard(be, true)); }
      (m.gone || []).filter((g) => g.kind === 'media').forEach((g) => body.appendChild(goneCard(g, false)));
    }
    if (m.role === 'assistant' && m.steps && m.steps.length) {
      body.insertAdjacentElement('beforebegin',stepsDone(m.steps,m.meta?.totalSeconds ?? m.meta?.ms/1000));
      const results=m.steps.filter(x=>x.shot && Number.isInteger(x.resultOrder)).sort((a,b)=>a.resultOrder-b.resultOrder);
      for(const shot of results){
        if(shot.caption){
          const title=document.createElement('h3');
          title.textContent=shot.caption; body.append(title);
        }
        appendShot(body,shot.shot,true);
      }
    }
    if (m.role === 'assistant' && m.meta && m.meta.agent) body.insertAdjacentElement('afterend', agentCard(m));
    const idx = state.current ? state.current.messages.indexOf(m) : -1;
    if (idx >= 0) wrap.dataset.idx = String(idx);
    if (m.role === 'user' && idx >= 0) {
      const uf = document.createElement('div'); uf.className = 'msg-foot';
      uf.innerHTML = '<span class="acts">' +
        `<button type="button" class="icon-btn act-copy" title="복사" aria-label="메시지 복사">${icon('copy')}</button>` +
        `<button type="button" class="icon-btn act-edit" title="수정해서 다시 보내기" aria-label="수정해서 다시 보내기"${state.running ? ' disabled' : ''}>${icon('edit')}</button></span>`;
      wrap.appendChild(uf);
    }
    if (m.role === 'user' && m.edited) wrap.classList.add('edited');
    // Footer row under finished assistant answers: tier tag, fallback note, then copy / regenerate / feedback.
    if (m.role === 'assistant' && idx >= 0 && !m.error && (m.content || (m.meta && m.meta.tier))) {
      const foot = document.createElement('div');
      foot.className = 'msg-foot';
      const note = m.meta && m.meta.note ? `<span class="note">${esc(m.meta.note)}</span>` : '';
      const fb = (v) => (m.feedback === v ? 'true' : 'false');
      foot.innerHTML = note + '<span class="acts">' +
        `<button type="button" class="icon-btn act-copy" title="답변 복사" aria-label="답변 복사">${icon('copy')}</button>` +
        `<button type="button" class="icon-btn act-regen" title="다시 생성" aria-label="다시 생성"${state.running ? ' disabled' : ''}>${icon('redo')}</button>` +
        `<button type="button" class="icon-btn act-fork" title="여기까지 갈래로 새 대화" aria-label="갈래 만들기">${icon('branch')}</button>` +
        `<button type="button" class="icon-btn act-up" title="좋아요" aria-label="좋아요" aria-pressed="${fb('up')}">${icon('thumbUp')}</button>` +
        `<button type="button" class="icon-btn act-down" title="별로예요" aria-label="별로예요" aria-pressed="${fb('down')}">${icon('thumbDown')}</button></span>`;
      wrap.appendChild(foot);
      if (m.meta && Array.isArray(m.meta.refs) && m.meta.refs.length) foot.insertAdjacentElement('afterbegin', refsChip(m.meta.refs, wrap));
    }
    return wrap;
  }

  var emptyShown = null; // 빈 화면이 바로 전에도 보였는지(다시 열 때만 새로 뽑기)
  function renderMessages(scroll = true) {
    if (state.editing && state.editing.chat !== state.current) endEdit(true);
    els.messages.querySelectorAll('.msg').forEach((n) => n.remove());
    const msgs = state.current ? state.current.messages : [];
    els.empty.style.display = msgs.length || (state.current && state.current.memory) ? 'none' : '';
    els.messages.classList.toggle('is-empty', els.empty.style.display !== 'none');
    if (els.empty.style.display !== 'none') { if (typeof renderSuggestions === 'function') renderSuggestions(emptyShown === false); emptyShown = true; } else emptyShown = false;
    const from = state.current && state.current.forkOf ? state.chats.find((c) => c.id === state.current.forkOf) : null;
    if (from) { const n = document.createElement('div'); n.className = 'msg branch-note'; n.innerHTML = `갈래 대화입니다 · 원래 대화: <button type="button">${esc(from.title)}</button>`; n.querySelector('button').addEventListener('click', () => { state.current = from; renderAll(); }); els.messages.appendChild(n); }
    const par = state.current && state.current.parentId ? state.chats.find((c) => c.id === state.current.parentId) : null;
    if (state.current && state.current.memory) {
      const n = document.createElement('div'); n.className = 'msg branch-note memory-note';
      n.innerHTML = `<div>이어지는 대화입니다${par ? ` · 이전 대화: <button type="button" class="to-par">${esc(par.title)}</button>` : ''} · 이전 내용은 요약으로 기억합니다</div><details><summary>기억하고 있는 요약 보기</summary><pre></pre></details>`;
      n.querySelector('pre').textContent = state.current.memory;
      const b = n.querySelector('.to-par'); if (b) b.addEventListener('click', () => { state.current = par; renderAll(); });
      els.messages.appendChild(n);
    }
    const cpv = cpValid(state.current, msgs) ? state.current.compact : null;
    msgs.forEach((m, i) => {
      if (cpv && i === cpv.upto) {
        const n = document.createElement('div'); n.className = 'msg branch-note memory-note compact-mark';
        n.innerHTML = `<div>여기까지 요약됨 · ${cpv.n}번째</div><details><summary>요약 보기</summary><pre></pre></details>`;
        n.querySelector('pre').textContent = cpv.text; els.messages.appendChild(n);
      }
      els.messages.appendChild(messageEl(m, m.role !== 'assistant' || whoNeeded(msgs, i)));
    });
    if (state.summary && state.summary.chat === state.current) showSummary(state.summary);
    if (state.current && state.current.next && !state.running) {
      const n = document.createElement('div'); n.className = 'msg branch-note compact-note';
      n.innerHTML = '다음 메시지 전송 시 앞부분을 요약 <button type="button">지금 압축</button>';
      n.querySelector('button').onclick = () => {
        if (!state.running) compactInPlace(state.current, 'manual');
      };
      els.messages.appendChild(n);
    }
    if (state.stream && state.streamChat && state.streamChat === state.current && !state.stream.el.isConnected) els.messages.appendChild(state.stream.el); // 다른 대화를 보고 돌아오면 답하는 중이던 화면을 다시 붙인다
    const lastEl = els.messages.querySelector('.msg:last-of-type');
    if (lastEl && lastEl.classList.contains('assistant')) lastEl.classList.add('latest');
    if (scroll) scrollToEnd(true);
  }

  function renderPicker() {
    $('head-picker').innerHTML = '';
    const cur = headById(state.head);
    if (cur) {
      els.modelBtn.innerHTML = `<span class="mname">${esc(cur.short)}</span><span id="selected-effort"></span>${icon('chev')}`;
      $('choose-model').innerHTML = `<span class="sw mark" data-h="${cur.id}"></span>${esc(cur.short)}${icon('chev')}`;
      renderEffort();
      els.modelBtn.title = cur.desc;
      els.modelBtn.disabled = false; // 답하는 중에도 열어 볼 수 있다(고르기만 막음)
    }
    models().forEach((h) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-item';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(h.id === state.head));
      b.disabled = !h.available || !!state.running;
      b.title = state.running ? '답하는 중에는 바꿀 수 없어요' : h.desc;
      b.innerHTML = `<span class="sw mark" data-h="${h.id}"></span><span class="mi-t"><strong>${esc(h.short)}</strong></span>`;
      b.addEventListener('click', () => { const changed = state.head !== h.id; state.head = h.id; pref.set('poly.lastHead', h.id); toggleMenu(false); applyHead(); renderPicker(); renderNote(); if (changed) swapNote(); els.input.focus(); });
      $('head-picker').appendChild(b);
    });
  }

  function toggleMenu(on) {
    if (on) { closeMenus(els.picker); showModels(false); }
    els.picker.hidden = !on;
    els.modelBtn.setAttribute('aria-expanded', String(!!on));
  }
  els.modelBtn.addEventListener('click', () => toggleMenu(els.picker.hidden));
  document.addEventListener('mousedown', (e) => { if (!els.picker.hidden && !e.target.closest('.model-sel')) toggleMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleMenu(false); });

  function renderNote() { /* model notes now live in the model menu */ }

  // The full conversation stays saved; CLM selects messages when the model budget requires it.
  const SWAP_WARN_PCT = 50;
  let swapTimer = null;
  function swapNote() {
    const el = $('swap-note');
    clearTimeout(swapTimer);
    const { used, max } = ctxInfo();
    const pct = Math.round((used / max) * 100);
    const has = state.current && state.current.messages.length > 0;
    if (!has || pct < SWAP_WARN_PCT) { el.hidden = true; return; }
    el.innerHTML = `<span>대화 ${pct}% · 오래된 메시지는 요청에서 빠질 수 있음</span><button type="button" aria-label="닫기">${icon('x')}</button>`;
    el.querySelector('button').addEventListener('click', () => { el.hidden = true; });
    el.hidden = false;
    swapTimer = setTimeout(() => { el.hidden = true; }, 10000);
  }

  function renderFolder() {
    const f = state.current && state.current.folder;
    els.folder.hidden = true; // 12-06 폴더는 왼쪽 바(프로젝트)에서만 정한다. 버튼은 + 메뉴 "폴더 연결"용으로 남김
    els.folder.querySelector('span').textContent = f ? baseName(f) : '';
    els.folder.title = f ? `${f}\n클릭: 폴더 변경 · 우클릭: 연결 해제` : '';
    syncRules(); renderSide();
  }

  // 12-07 다음 할 일 추천(유령 글씨): 답이 끝나고 입력창이 비어 있으면 회색으로 한 줄을 미리 보여 주고, Tab 으로 채운다.
  let DEFAULT_PH = '질문하거나 작업을 지시하세요';
  const ghostTab = document.createElement('kbd'); ghostTab.className = 'ghost-tab'; ghostTab.textContent = 'Tab'; ghostTab.hidden = true; ghostTab.setAttribute('aria-hidden', 'true');
  els.input.insertAdjacentElement('afterend', ghostTab);
  let ghost = { text: '', chat: null }, ghostGen = 0;
  const ghostLive = () => !!ghost.text && !state.running && state.current && state.current.id === ghost.chat && !els.input.value;
  function applyPlaceholder() {
    els.input.placeholder = state.running ? ('Enter 지금 지시 · Ctrl+Enter 대기') : ghostLive() ? ghost.text : DEFAULT_PH;
    ghostTab.hidden = !ghostLive();
    if (!ghostTab.hidden) {
      const style = getComputedStyle(els.input);
      const measure = document.createElement('canvas').getContext('2d');
      measure.font = style.font || style.fontSize + ' ' + style.fontFamily;
      const left = parseFloat(style.paddingLeft) + measure.measureText(ghost.text).width + 10;
      ghostTab.style.left = left + 'px';
      ghostTab.hidden = left + ghostTab.offsetWidth > els.input.clientWidth;
    }
    els.input.classList.toggle('has-ghost', ghostLive());
  }
  function setGhost(text) { ghost = { text: text || '', chat: state.current ? state.current.id : null }; applyPlaceholder(); }
  async function refreshGhost() {
    const chat = state.current; const gen = ++ghostGen; if (!chat) return;
    if(pref.get('poly.followUp','1')==='0'){setGhost('');return;}
    const msgs = chat.messages; const last = msgs[msgs.length - 1];
    if (!last || last.role !== 'assistant' || last.error || last.aborted) { setGhost(''); return; }
    setGhost(window.PolySuggest.nextStep(chat, last.head || state.head));
    // 이미 떠 있는 작은 Quartz 라우터가 있으면 짧게 물어 더 맞는 한 줄로 바꾼다(없거나 늦으면 규칙 그대로).
    if (pref.get('poly.ghostModel', '1') !== '1') return; // 12-08 기본 켬: 35B 가 쉬고 있으면 대화를 보고 직접 한 줄을 고른다(끄려면 poly.ghostModel=0)
    const user = [...msgs].reverse().find((m) => m.role === 'user');
    try {
      const raw = await window.poly.suggestNext({ user: user ? user.content : '', assistant: last.content, head: last.head || state.head });
      const t = window.PolySuggest.cleanModelLine(raw);
      if (t && gen === ghostGen && state.current === chat && ghostLive()) { setGhost(t); }
    } catch { /* 규칙 그대로 */ }
  }
  els.input.addEventListener('input', applyPlaceholder);
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.isComposing && ghostLive() && pop.hidden) {
      e.preventDefault(); const t = ghost.text; ghost = { text: '', chat: null }; els.input.value = t; autosize(); applyPlaceholder(); els.input.setSelectionRange(t.length, t.length); els.input.dispatchEvent(new Event('input'));
    }
  });
  function setRunning(on) {
    state.running = on; remoteSnap(); renderCtx();
    els.send.innerHTML = icon(on ? 'stop' : 'up');
    els.send.setAttribute('aria-label', on ? '중단' : '전송');
    els.send.title = on ? '생성 중단' : '전송 (Enter)';
    paintToBottom();
    els.send.classList.toggle('stop', on);
    document.querySelectorAll('.act-regen').forEach((b) => { b.disabled = on; });
    applyPlaceholder();
    renderPicker();
  }


  /* ---------- context meter (memory limit, not a bill) ---------- */
  const fmt = (n) => Math.max(0, Math.round(n)).toLocaleString('ko-KR');
  const estTokens = (t) => Math.ceil((t || '').length / 2.2);
  function ctxInfo() {
    const live = state.streamChat === state.current && state.stream?.usage;
    if (live) return {used:live.promptTokens + live.completionTokens, max:live.contextLimit, approx:false};
    let max = state.heads.find(h => h.id === state.head)?.ctx || state.heads[0]?.ctx || 8192;
    const msgs = state.current ? state.current.messages : [];
    const cp = cpValid(state.current, msgs) ? state.current.compact : null;
    const usageFrom = cp?.usageFrom ?? (cp?.fresh ? msgs.length : cp?.upto || 0);
    let used = 0, idx = -1, tps = null;
    for (let i = msgs.length - 1; i >= usageFrom; i--) {
      const m = msgs[i];
      if (m.meta && m.meta.promptTokens != null) { max = m.meta.contextLimit || max; used = m.meta.promptTokens + (m.meta.completionTokens || 0); idx = i; tps = m.meta.tokensPerSecond; break; }
    }
    if (idx < 0 && (cp || state.current?.memory)) {
      for (const m of buildSending(msgs, state.current)) used += estTokens(m.content) + 8;
    } else {
      for (let i = idx + 1; i < msgs.length; i++) used += estTokens(msgs[i].content + fileText(msgs[i].files)) + 8;
    }
    if (idx < 0 && (used || msgs.length || els.input.value || state.attach.length)) used += 300;
    const draft = estTokens(els.input.value + state.attach.map((f) => f.text).join(''));
    used += draft;
    const approx = idx < 0 || idx < msgs.length - 1 || draft > 0;
    return { used, max, approx: approx && used > 0, tps };
  }
  // 팝업으로 이동하는 동안 로고와 배경도 같은 상태로 유지한다.
  document.querySelectorAll('[data-ctx]').forEach(ctx => {
    let timer;
    ctx.addEventListener('pointerenter', () => {
      clearTimeout(timer);
      ctx.classList.remove('leaving');
    });
    ctx.addEventListener('pointerleave', () => {
      ctx.classList.add('leaving');
      timer = setTimeout(() => ctx.classList.remove('leaving'), 180);
    });
  });
  function renderCtx() {
    const { used, max, approx, tps } = ctxInfo();
    const chat = state.current;
    const enough = chat && chat.messages.length - (cpValid(chat, chat.messages) ? chat.compact.upto : 0) >= KEEP_TAIL + 2;
    const label = state.summary ? '요약 중…' : state.running ? '응답 후 압축 가능' : enough ? '압축하기' : '압축할 대화가 부족해요';
    const pct = Math.min(100, Math.round((used / max) * 100));

    const lvl = pct >= 92 ? 'crit' : pct >= 80 ? 'warn' : 'ok';
    const warn = pct >= 80 ? '<div class="warn">오래된 메시지는 요청에서 빠질 수 있음</div>' : '';
    const html = `<button type="button" class="ctx-btn" data-lvl="${lvl}" aria-label="컨텍스트 사용량 ${pct}%"><span aria-hidden="true" class="usage-track"><span style="width:${pct}%"></span></span><span class="ctx-pct">${pct}%</span></button>` +
      '<div class="ctx-tip" role="group" aria-label="컨텍스트 사용량"><div class="usage-line"><strong>컨텍스트 사용량</strong><b>'+pct+'%</b></div>' +
      '<meter min="0" max="100" value="'+pct+'" aria-label="사용률"></meter>' +
      '<div class="usage-line"><span>'+(approx?'추정 사용':'사용')+'</span><span>'+fmt(used)+' / '+fmt(max)+' 토큰</span></div>' +
      '<div class="usage-line"><span>'+(approx?'추정 잔여':'남음')+'</span><span>'+fmt(Math.max(0,max-used))+' 토큰</span></div>' +
      (tps?'<div class="usage-line"><span>마지막 응답</span><span>'+tps.toFixed(1)+' 토큰/초</span></div>':'')+warn+
      '<button type="button" class="ctx-compact"'+(state.running || !enough ? ' disabled' : '')+'>'+label+'</button></div>';
    document.querySelectorAll('[data-ctx]').forEach((n) => {
      n.innerHTML = html;
      n.querySelector('.ctx-compact').onclick = () => {
        if (!state.running && chat === state.current && enough) compactInPlace(chat, 'manual');
      };
    });
  }

  /* ---------- + menu, attachments, access scope ---------- */
  const TEXT_EXT = /\.(txt|md|markdown|json|jsonc|cs|cpp|cc|c|h|hpp|inl|py|js|mjs|ts|tsx|jsx|css|scss|html|htm|xml|yml|yaml|ini|cfg|conf|log|csv|tsv|uproject|uplugin|shader|hlsl|glsl|usf|ush|cginc|compute|sh|bat|ps1|toml|java|kt|go|rs|sql)$/i;
  const DOC_EXT = /\.(pdf|docx?|xlsx|xlsm|xls|ods|pptx|hwp|hwpx)$/i, ARCH_EXT = /\.(zip|7z|rar|ppt)$/i;
  const MAX_FILES = 10;
  const pdfSources = new WeakMap(); // 원본 경로는 대화 기록에 저장하지 않는다.
  // 첨부 글자 한도: Cyan(35B, 기억 20480) 은 크게, 다른 친구(8192)는 작게
  const bigCtx = () => state.head === 'cyan';
  const fileLimits = () => (bigCtx() ? { per: 24000, total: 30000 } : { per: 6000, total: 9000 });
  state.attach = []; state.attachFor = null;
  const fileText = (files) => (files || []).map((f) => f.text).join('');
  const fileBlock = (files) => (files || []).map((f) => `\n\n[첨부 파일: ${f.name}]\n${f.text}`).join('');

  function flash(msg) {
    const c = document.createElement('span');
    c.className = 'achip' + (/켰습니다|껐습니다|복사했|저장했|추가했|적용했|바꿨|열었|완료|되었습니다|됐습니다/.test(msg) ? '' : ' err');
    c.textContent = msg;
    els.chipsRow.hidden = false;
    els.chipsRow.appendChild(c);
    setTimeout(() => { c.remove(); if (!els.chipsRow.children.length) els.chipsRow.hidden = true; }, 3500);
  }
  function flashKeep(msg) { const c = document.createElement('span'); c.className = 'achip err busy'; c.textContent = msg; els.chipsRow.hidden = false; els.chipsRow.appendChild(c); return c; }
  // 문서 읽기: PDF 는 여기서(pdf.js), 나머지는 main(docread.js)
  let pdfjs = null;
  async function loadPdf() {
    if (pdfjs) return pdfjs;
    pdfjs = await import('../node_modules/pdfjs-dist/build/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', location.href).href;
    return pdfjs;
  }
  async function readDocument(f) {
    const buf = await f.arrayBuffer();
    if (!/\.pdf$/i.test(f.name)) return window.poly.extractDoc(f.name, new Uint8Array(buf));
    const lib = await loadPdf();
    const pdf = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    const n = pdf.numPages, parts = [];
    for (let i = 1; i <= Math.min(n, 200); i++) {
      const pg = await pdf.getPage(i); const tc = await pg.getTextContent();
      let line = '', out = ''; let lastY = null;
      for (const it of tc.items) { const y = it.transform ? it.transform[5] : null; if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) { out += line.trimEnd() + '\n'; line = ''; } line += it.str + (it.hasEOL ? '\n' : ''); lastY = y; }
      out += line; parts.push(`[${i}쪽]\n${out.trim()}`);
    }
    const text = parts.join('\n\n');
    const letters = text.replace(/\[\d+쪽\]|\s/g, '').length;
    // 글자가 거의 없으면 스캔본: 앞 4쪽을 사진으로 바꿔 그림 이해 모델이 읽게 한다
    if (letters < 40 * Math.min(n, 200)) {
      const room = MAX_IMAGES - state.images.filter((x) => !x.video).length;
      for (let i = 1; i <= Math.min(n, 4, room); i++) {
        const pg = await pdf.getPage(i); const vp0 = pg.getViewport({ scale: 1 }); const vp = pg.getViewport({ scale: Math.min(2.5, 1600 / Math.max(vp0.width, vp0.height)) });
        const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp, canvas: cv }).promise;
        state.images.push({ name: `${f.name} ${i}쪽`, url: cv.toDataURL('image/jpeg', 0.85), w: cv.width, h: cv.height });
      }
      renderImages();
      if (n > room) flash(`${f.name}: 스캔 문서라 앞 ${Math.min(n, 4, room)}쪽만 사진으로 넣었습니다`);
      return { kind: 'PDF 스캔본', pages: n, text: letters > 0 ? text : '' };
    }
    return { kind: 'PDF', pages: n, text };
  }
  function renderAttach() {
    if (state.current && state.attachFor !== state.current.id) { state.attach = []; state.attachFor = state.current.id; }
    const errs = Array.from(els.chipsRow.querySelectorAll('.err')); // keep transient warnings alive across re-renders
    els.chipsRow.innerHTML = '';
    state.attach.forEach((f, i) => {
      const c = document.createElement('span');
      c.className = 'achip';
      c.title = f.truncated ? '길이 제한으로 앞부분만 첨부됨' : f.name;
      c.innerHTML = `${icon('clip')}${esc(f.name)}${f.truncated ? ' (일부)' : ''}<button type="button" aria-label="첨부 제거">×</button>`;
      c.querySelector('button').addEventListener('click', () => { state.attach.splice(i, 1); renderAttach(); });
      els.chipsRow.appendChild(c);
    });
    errs.forEach((e) => els.chipsRow.appendChild(e));
    renderImages(); // 사진 칩도 다시 붙인다
    els.chipsRow.hidden = !els.chipsRow.children.length;
    renderCtx();
  }
  async function addFiles(files) {
    for (const f of Array.from(files)) {
      if (state.attach.length >= MAX_FILES) { flash(`파일은 최대 ${MAX_FILES}개까지 첨부할 수 있습니다`); break; }
      if (ARCH_EXT.test(f.name)) { flash(`${f.name}: 압축 파일·옛 파워포인트(.ppt)는 읽지 못합니다. 풀거나 .pptx 로 저장해 주세요`); continue; }
      const isPdf = /\.pdf$/i.test(f.name);
      let text, label = f.name;
      if (DOC_EXT.test(f.name)) {
        const chip = flashKeep(`${f.name} 읽는 중…`);
        const r = await readDocument(f).catch((e) => ({ error: e.message })); chip.remove();
        if (r.error) { flash(`${f.name}: ${r.error}`); continue; }
        text = r.text; label = `${f.name} (${r.kind}${r.pages ? ` ${r.pages}쪽` : ''})`;
        if (!text.trim() && !isPdf) continue;
      } else {
        if (f.size > 400 * 1024) { flash(`${f.name}: 파일이 너무 큽니다 (400KB 이하)`); continue; }
        text = await f.text();
        if (text.includes('\u0000') || (!TEXT_EXT.test(f.name) && (text.match(/\uFFFD/g) || []).length > text.length / 50)) { flash(`${f.name}: 읽을 수 있는 글자 파일이 아닙니다`); continue; }
      }
      const L = fileLimits();
      const room = L.total - state.attach.reduce((n, a) => n + a.text.length, 0);
      if (!isPdf && room <= 200) { flash('첨부 용량 한도에 도달했습니다'); break; }
      const limit = Math.max(0, Math.min(L.per, room));
      const truncated = text.length > limit;
      const entry = { name: label, text: truncated ? text.slice(0, limit) : text, truncated };
      if (isPdf) pdfSources.set(entry, window.poly.pathForFile?.(f) || '');
      state.attach.push(entry);
      if (truncated) flash(`${f.name}: 길어서 앞부분 ${limit.toLocaleString()}자만 넣었습니다`);
    }
    renderAttach();
  }
  const filePicker = document.createElement('input');
  filePicker.type = 'file';
  filePicker.multiple = true;
  filePicker.addEventListener('change', () => { addAny(filePicker.files).then(() => { filePicker.value = ''; }); });
  els.composer.addEventListener('dragover', (e) => { e.preventDefault(); els.composer.classList.add('dragover'); });
  els.composer.addEventListener('dragleave', () => els.composer.classList.remove('dragover'));
  els.composer.addEventListener('drop', (e) => {
    e.preventDefault();
    els.composer.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files.length) {
      addAny(e.dataTransfer.files);
    }
  });

  function closeMenus(except) {
    document.querySelectorAll('.menu').forEach((m) => { if (m !== except) m.hidden = true; });
    if (except !== $('access-menu')) $('access-btn').setAttribute('aria-expanded','false');
    if (except !== els.picker) els.modelBtn.setAttribute('aria-expanded', 'false');
  }
  function toggleLocalMenu(menu) { const open = menu.hidden; closeMenus(menu); menu.hidden = !open; }
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu-wrap, .model-sel')) closeMenus(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

  $('plus').addEventListener('click', () => { // 12-07 답하는 중에도 연다(첨부는 다음에 보낼 말에 붙는다)
    $('m-folder').hidden = !!(state.current && (state.current.folder || state.current.temp));   // 시크릿 대화는 폴더(작업 기록이 남음)를 붙이지 않는다
    toggleLocalMenu($('plus-menu'));
  });
  $('m-file').addEventListener('click', () => { closeMenus(); filePicker.click(); });
  // ---- 12-07 사진 찍기: 컴퓨터 카메라로 찍어서 이미지 첨부(state.images)로 넣는다 ----
  const cam = { stream: null, devices: [], idx: 0, shot: false };
  const camEl = (id) => $(id);
  function camMsg(t) { camEl('cam-msg').textContent = t || ''; }
  async function camStart() {
    camStop(); camMsg('카메라를 켜는 중…'); camEl('cam-take').disabled = true;
    try {
      const dev = cam.devices[cam.idx];
      cam.stream = await navigator.mediaDevices.getUserMedia({ video: dev ? { deviceId: { exact: dev.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      const v = camEl('cam-video'); v.srcObject = cam.stream; await v.play().catch(() => {});
      if (!cam.devices.length) { cam.devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); const cur = (cam.stream.getVideoTracks()[0] || { getSettings: () => ({}) }).getSettings().deviceId; cam.idx = Math.max(0, cam.devices.findIndex((d) => d.deviceId === cur)); }
      camEl('cam-switch').hidden = cam.devices.length < 2;
      const label = (cam.stream.getVideoTracks()[0] || {}).label || '';
      v.classList.toggle('nomirror', /back|rear|후면|document|obs/i.test(label));   // 뒤쪽·문서 카메라는 거울로 안 보여 준다
      camMsg(label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '')); camEl('cam-take').disabled = false;
    } catch (e) {
      const n = e && e.name;
      camMsg(n === 'NotFoundError' || n === 'OverconstrainedError' ? '카메라를 찾지 못했습니다' : n === 'NotAllowedError' ? '카메라 사용이 막혀 있습니다 (Windows 설정 > 개인 정보 > 카메라)' : n === 'NotReadableError' ? '다른 프로그램이 카메라를 쓰고 있습니다' : '카메라를 켜지 못했습니다');
    }
  }
  function camStop() { if (cam.stream) { cam.stream.getTracks().forEach((t) => t.stop()); cam.stream = null; } const v = camEl('cam-video'); if (v) v.srcObject = null; }
  function camMode(shot) {
    cam.shot = shot; camEl('cam-video').hidden = shot; camEl('cam-shot').hidden = !shot;
    camEl('cam-take').hidden = shot; camEl('cam-retake').hidden = !shot; camEl('cam-use').hidden = !shot; camEl('cam-switch').hidden = shot || cam.devices.length < 2;
  }
  function openCamera() {
    if (state.running) { flash('답을 만드는 중에는 첨부할 수 없습니다'); return; }
    if (state.images.filter((x) => !x.video).length >= MAX_IMAGES) { flash(`이미지는 최대 ${MAX_IMAGES}장까지 첨부할 수 있습니다`); return; }
    camEl('cam').hidden = false; camMode(false); camStart();
  }
  function closeCamera() { camStop(); camEl('cam').hidden = true; camMode(false); }
  function camTake() {
    const v = camEl('cam-video'); if (!cam.stream || !v.videoWidth) return;
    const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight)), c = camEl('cam-shot');
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);   // 찍힌 사진은 실제 방향 그대로(글자가 뒤집히지 않게)
    camMode(true); const box = c.parentElement; box.classList.remove('cam-flash'); void box.offsetWidth; box.classList.add('cam-flash');
  }
  function camUse() {
    const c = camEl('cam-shot'); const t = new Date();
    state.images.push({ name: `카메라 사진 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`, url: c.toDataURL('image/jpeg', 0.88), w: c.width, h: c.height });
    renderImages(); closeCamera();
    if (window.PolyVoiceMode && window.PolyVoiceMode.isOpen()) window.PolyVoiceMode.attachChanged && window.PolyVoiceMode.attachChanged(); else els.input.focus();
  }
  $('m-camera').addEventListener('click', () => { closeMenus(); openCamera(); });
  $('m-capture').onclick = async () => {
    closeMenus();
    const options = await openDialog(({card,close}) => {
      card.classList.add('capture-sheet');
      card.setAttribute('aria-label','화면 캡처·녹화');
      card.innerHTML = '<div class="dlg-title-row"><div class="dlg-title">화면 캡처·녹화</div><button class="icon-btn" aria-label="닫기">'+icon('x')+'</button></div>'+
        '<div class="cap-mode" role="group" aria-label="방식"><button data-mode="shot">'+icon('camera')+'캡처</button><button data-mode="rec">'+icon('rec')+'녹화</button></div>'+
        '<div class="cap-target" role="group" aria-label="대상"><button data-target="screen">'+icon('monitor')+'전체 화면</button><button data-target="app">'+icon('panel')+'이 앱 창</button></div>'+
        '<p class="cap-info" aria-live="polite"></p>'+
        '<div class="cap-sound" hidden><label><span>컴퓨터 소리<small>다른 앱과 알림 소리도 포함돼요.</small></span><input role="switch" type="checkbox" name="audio" checked></label><label>마이크<input role="switch" type="checkbox" name="mic"></label></div>'+
        '<button class="dlg-btn dlg-ok"></button>';
      const q=sel=>card.querySelector(sel), submit=q('.dlg-ok');
      let mode='shot', target=pref.get('poly.captureTarget','screen')==='app'?'app':'screen';
      const sound={screen:pref.get('poly.screenAudio','1')==='1',app:false};
      q('[name=audio]').checked=sound[target];
      function update(){
        const rec=mode==='rec', screen=target==='screen';
        card.querySelectorAll('[data-mode],[data-target]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.mode||b.dataset.target)===(b.dataset.mode?mode:target))));
        q('.cap-sound').hidden=!rec;
        q('.cap-info').textContent=rec ? (screen?'앱을 최소화하고 기본 모니터를 녹화해요.':'Polychrome 창만 녹화해요.')+' 정지하면 저장하고 대화에 첨부해요.' : (screen?'기본 모니터 전체를':'Polychrome 창만')+' 저장하고 클립보드에 복사해요. 대화에도 바로 첨부해요.';
        submit.textContent=rec?'녹화 시작':'캡처하기';
      }
      q('.icon-btn').onclick=()=>close(false);
      card.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;update();});
      card.querySelectorAll('[data-target]').forEach(b=>b.onclick=()=>{
        const audio=q('[name=audio]');
        sound[target]=audio.checked;
        target=b.dataset.target;
        audio.checked=sound[target];
        update();
      });
      submit.onclick=()=>close({mode,target,audio:q('[name=audio]').checked,mic:q('[name=mic]').checked,dark:document.documentElement.dataset.theme==='dark'});
      update(); card.tabIndex=-1; card.focus();
    });
    if(!options) return;
    await new Promise(resolve=>setTimeout(resolve,230));
    const {mode,...settings}=options;
    try {
      const result=mode==='rec'?await window.poly.recStart(settings):await window.poly.shotTake({target:settings.target});
      if(!result?.ok) actionNotice(result?.error||'화면 작업을 시작하지 못했어요',false);
    } catch(e) { actionNotice(e.message,false); }
  };
  window.poly.onShotDone && window.poly.onShotDone(async (d) => {
    const copyStatus = d.copied ? '클립보드에 복사했어요.' : '클립보드 복사에 실패했어요.';
    try {
      const r = await window.poly.videoRead(d.file);
      if (!r?.bytes || !await addImages([new File([r.bytes], d.name, { type: 'image/png' })])) return actionNotice('첨부 실패 · '+copyStatus+' 저장 위치: '+d.file,false);
    } catch { return actionNotice(copyStatus + ' 저장 위치: ' + d.file, false); }
    actionNotice('화면을 캡처해서 첨부했어요 · ' + (d.copied ? '클립보드에도 복사됨' : '클립보드 복사는 실패'), !!d.copied);
  });
  // 12-15 단축키로 끝낸 소리·회의 녹음: 대화에 미리 듣기 카드(플레이어 + 파일 위치)를 남기고 스페이스에도 들어간다
  window.poly.onRecSaved && window.poly.onRecSaved((d) => {
    const chat = state.current; if (!chat || !d || !d.file) return;
    chat.messages.push({ role: 'assistant', created: Date.now(), head: 'jade', content: '녹음을 저장했어요.\n저장 위치: ' + d.file, meta: { head: 'jade', tier: null, jade: 'meeting.audio', video: { file: d.file, kind: 'audio' } } });
    chat.updated = Date.now(); persist(); renderList(); if (!state.running) { renderMessages(); scrollToEnd(true); }
  });
  window.poly.onRecBusy && window.poly.onRecBusy((d) => actionNotice((d && d.text) || '저장하는 중'));
  window.poly.onRecDone && window.poly.onRecDone(async (d) => {
    if (!d || d.error) return actionNotice((d && d.error) || '녹화에 실패했어요', false);
    const saved = reason => openDialog(({card, close}) => {
      card.innerHTML = '<div class="dlg-title">녹화를 저장했어요</div><p class="muted"></p><div style="display:flex;justify-content:flex-end;gap:8px"><button class="btn">닫기</button><button class="btn primary">폴더에서 보기</button></div>';
      card.querySelector('p').textContent = reason + ' · ' + d.name;
      card.querySelector('.btn').onclick = () => close(false);
      card.querySelector('.primary').onclick = () => { window.poly.showSaved(d.file); close(true); };
    });
    if (!d.mp4) return saved('MP4 변환 실패로 WebM 원본을 보관했습니다');
    if (state.images.filter(x => x.video).length >= 6) return saved('영상 첨부 한도 6개를 채웠습니다');
    try {
      const r = await window.poly.videoRead(d.file);
      if (!r?.bytes) return saved(r?.big ? '300MB를 초과해 자동 첨부를 건너뛰었습니다' : '파일을 읽지 못했습니다');
      if (await addVideo(new File([r.bytes], d.name, {type:'video/mp4'}), d.file)) {
        actionNotice('녹화를 첨부했어요' + (d.sec ? ' · ' + d.sec + '초' : ''));
      } else saved('영상 첨부에 실패했습니다');
    } catch { saved('영상 첨부에 실패했습니다'); }
  });
  $('cam-close').addEventListener('click', closeCamera);
  $('cam-take').addEventListener('click', camTake);
  $('cam-retake').addEventListener('click', () => { camMode(false); });
  $('cam-use').addEventListener('click', camUse);
  $('cam-switch').addEventListener('click', () => { if (cam.devices.length > 1) { cam.idx = (cam.idx + 1) % cam.devices.length; camStart(); } });
  $('cam').addEventListener('mousedown', (e) => { if (e.target === $('cam')) closeCamera(); });
  document.addEventListener('keydown', (e) => {
    if ($('cam').hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeCamera(); }
    else if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (!cam.shot) camTake(); else camUse(); }
  }, true);

  $('m-folder').addEventListener('click', () => { closeMenus(); els.folder.click(); });
  // Unity 연결 패키지 제거: 왼쪽 프로젝트 줄 메뉴에서
  async function removeBridge(f) {
    const st = await window.poly.bridgeStatus(f).catch(() => null);
    if (!st || !st.installed) { flash('이 프로젝트에는 Unity 연결 패키지가 없습니다'); return; }
    const r = await window.poly.bridgeUninstall(f);
    flash(r.error ? ('연결 제거 실패: ' + r.error) : 'Unity 연결 패키지를 제거했습니다 (폴더는 휴지통)');
  }
  $('m-slash').addEventListener('click', () => { closeMenus(); els.input.value = '/'; els.input.focus(); els.input.setSelectionRange(1, 1); els.input.dispatchEvent(new Event('input')); });

  // 에이전트 권한 모드(전역 설정). 코드 수정·Unity 조작을 어떻게 승인할지. 모드와 무관한 안전선은 main 쪽 policy.js 가 강제한다.
  const ACCESS = [
    { id: 'ask', name: '승인 요청', desc: '모든 쓰기와 조작을 미리 보여 주고 승인해야 실행합니다. 읽기는 묻지 않습니다. (기본)' },
    { id: 'delegate', name: '나 대신 승인', desc: '삭제·다운로드·외부 실행 같은 위험한 작업만 물어봅니다.' },
    { id: 'all', name: '모두 승인', desc: '위험한 작업도 묻지 않습니다. 프로젝트 폴더 밖 쓰기와 검사 실패 코드 자동 적용은 계속 막습니다.' },
  ];
  state.agentMode = pref.get('poly.agentMode', 'ask');
  if (!ACCESS.some((a) => a.id === state.agentMode)) state.agentMode = 'ask';
  function renderAccess() {
    const cur = state.agentMode;
    const m = $('access-options');
    m.innerHTML = '';
    ACCESS.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-item';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(a.id === cur));
      b.innerHTML = `<span class="ic">${icon(({ask:'lock',delegate:'user',all:'shield'})[a.id])}</span><span class="mi-t"><strong>${a.name}</strong><small>${a.desc}</small></span>` + (a.id === cur ? `<span class="ic chk">${icon('check')}</span>` : '');
      b.addEventListener('click', () => { state.agentMode = a.id; pref.set('poly.agentMode', a.id); renderAccess(); closeMenus(); renderNet(); });
      m.appendChild(b);
    });
    const name = ACCESS.find((a) => a.id === cur).name;
    $('access-label').textContent = name;
    const trigger=$('access-btn');
    trigger.classList.toggle('online', state.net?.mode === 'open');
    trigger.title='작업 승인 및 인터넷 · '+name+' · '+(state.net?.mode==='open'?'인터넷 허용':'폐쇄망');
    trigger.setAttribute('aria-label',trigger.title);
  }


  // 12-06 밤 3단계: 낮음(생각 없음) · 중간(중요 순간 생각 + 점검표) · 높음(생각 더 + 새 눈 검토자 + 단계 더). 엑스트라/최대는 만들지 않아 뺐다.
  // Higher levels are slower; they are not verified to be more accurate yet. 엑스트라/최대 (compile-check retries, bigger model) are not built.
  const EFFORT = [
    { id: 'low', name: '낮음', desc: '바로 답합니다 · 가장 빠름', ready: true },
    { id: 'medium', name: '중간', desc: '필요할 때 생각하고 끝에 점검', ready: true },
    { id: 'high', name: '높음', desc: '오래 생각하고 한 번 더 검토 · 가장 느림', ready: true },
  ];
  state.web = pref.get('poly.web', '0');
  // 웹 검색은 인터넷 허용 모드에서만 켤 수 있다(폐쇄망에서는 스위치가 잠긴다. 켜 둔 값은 기억해 둔다)
  const webOn = () => state.web === '1' && state.net && state.net.mode === 'open';
  function renderWeb() {
    const closed = !state.net || state.net.mode !== 'open', on = webOn();
    $('web-chip').hidden = !on;
    $('m-web').disabled = closed;
    $('m-web-s').textContent = closed ? '인터넷 허용 모드에서만 쓸 수 있음' : on ? '켜짐' : '꺼짐';
    $('m-web').setAttribute('aria-pressed', String(on));
  }
  function toggleWeb() { if (!state.net || state.net.mode !== 'open') { flash('폐쇄망 모드라 웹 검색을 켤 수 없습니다'); return; } state.web = state.web === '1' ? '0' : '1'; pref.set('poly.web', state.web); renderWeb(); }
  $('m-web').addEventListener('click', () => { toggleWeb(); closeMenus(); });
  $('web-chip').addEventListener('click', toggleWeb);
  // 12-07 답 속 링크: 클릭은 정해 둔 곳(기본: 미리 보기), Ctrl+클릭은 반대쪽, 우클릭은 메뉴
  const linkBrowser = (u) => window.poly.openLink(u).then((r) => { if (r && r.blocked) flash('지금은 인터넷 차단 모드라 바깥 브라우저로 열지 않습니다'); });
  const linkWhere = () => pref.get('poly.linkOpen', 'preview');
  const linkGo = (u, where) => { if (where === 'browser') linkBrowser(u); else previewOpen(u); };
  document.addEventListener('click', (e) => { const l = e.target.closest && e.target.closest('.link[data-url]'); if (!l) return; e.preventDefault(); const w = linkWhere(); linkGo(l.dataset.url, (e.ctrlKey || e.metaKey) ? (w === 'browser' ? 'preview' : 'browser') : w); });
  document.addEventListener('contextmenu', (e) => {
    const l = e.target.closest && e.target.closest('.link[data-url]'); if (!l) return; e.preventDefault(); const u = l.dataset.url; const w = linkWhere();
    openSbMenu([
      { label: '미리 보기에서 열기', icon: 'globe', run: () => linkGo(u, 'preview') },
      { label: '기본 브라우저로 열기', icon: 'external', run: () => linkGo(u, 'browser') },
      { label: '주소 복사', icon: 'copy', run: () => { copyTextNotice(u); } },
      { sep: true },
      { label: '클릭하면 미리 보기로', check: w !== 'browser', run: () => { pref.set('poly.linkOpen', 'preview'); flash('링크를 누르면 미리 보기로 엽니다'); } },
      { label: '클릭하면 기본 브라우저로', check: w === 'browser', run: () => { pref.set('poly.linkOpen', 'browser'); flash('링크를 누르면 기본 브라우저로 엽니다'); } },
    ], e.clientX, e.clientY, l);
  });
  // ---- 12-07 네트워크 모드: 폐쇄망(기본, 인터넷 전혀 안 씀) / 인터넷 허용(웹 검색 가능, 나간 연결 기록) ----
  state.net = { mode: 'closed', blocked: 0, external: 0, recent: [] }; let netView = null, netCheckRes = null;
  const NET_MODES = [
    { id: 'closed', name: '폐쇄망', desc: '바깥 연결을 모두 막음', ic: 'lock' },
    { id: 'open', name: '인터넷 허용', desc: '웹 검색 가능 · 바깥 연결은 기록', ic: 'globe' },
  ];
  const hhmm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const WHERE = { main: '앱', screen: '화면', link: '링크' };
  function renderNet() {
    const st = state.net, closed = st.mode !== 'open';




    const m = $('net-menu'), trigger=$('access-btn');
    trigger.classList.toggle('online', !closed);
    trigger.title='작업 승인 및 인터넷 · '+$('access-label').textContent+' · '+(closed?'폐쇄망':'인터넷 허용');
    trigger.setAttribute('aria-label',trigger.title);
    if ($('access-menu').hidden) { renderWeb(); return; }
    m.innerHTML = '';
    NET_MODES.forEach((a) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'menu-item'; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(a.id === st.mode));
      b.innerHTML = `<span class="ic">${icon(a.ic)}</span><span class="mi-t"><strong>${a.name}</strong><small>${a.desc}</small></span>` + (a.id === st.mode ? `<span class="ic chk">${icon('check')}</span>` : '');
      b.addEventListener('click', async () => {
        if (a.id === st.mode) return;
        const r = await window.poly.netSetMode(a.id);
        if (r && !r.error) Object.assign(state.net, r);
        renderNet();
      });
      m.appendChild(b);
    });
    const s = document.createElement('div'); s.className = 'net-stat';
    s.innerHTML = closed ? `<span class="dot"></span><span>이번 실행 · 바깥 연결 <b>0건</b> · 막은 시도 <b>${st.blocked}건</b></span>` : `<span class="dot warn"></span><span>이번 실행 · 바깥 연결 <b>${st.external}건</b>${st.blocked ? ` · 막은 시도 ${st.blocked}건` : ''}</span>`;
    m.appendChild(s);
    const acts = document.createElement('div'); acts.className = 'net-acts';
    const btn = (label, view, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(netView === view)); b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); acts.appendChild(b); };
    btn('오프라인 점검', 'check', async () => { netView = 'check'; netCheckRes = null; renderNet(); netCheckRes = await window.poly.netCheck(state.current && state.current.folder); renderNet(); });
    btn(`연결 기록${st.recent.length ? ` (${st.recent.length})` : ''}`, 'log', () => { netView = netView === 'log' ? null : 'log'; renderNet(); });
    m.appendChild(acts);
    if (netView === 'check') {
      const l = document.createElement('div'); l.className = 'net-list';
      if (!netCheckRes) l.innerHTML = '<div class="empty">확인하는 중…</div>';
      else { let g = ''; netCheckRes.items.forEach((it) => { if (it.group !== g) { g = it.group; const h = document.createElement('div'); h.className = 'g'; h.textContent = g; l.appendChild(h); }
        const r = document.createElement('div'); r.className = 'r' + (it.ok ? '' : it.group === 'Unity' || it.group === '네트워크' ? ' soft' : ' no'); r.innerHTML = '<i></i><span></span><small></small>'; r.querySelector('span').textContent = it.name; r.querySelector('small').textContent = it.detail; r.title = it.detail; l.appendChild(r); });
        const f = document.createElement('div'); f.className = 'g'; f.textContent = netCheckRes.ok ? '인터넷 없이 쓸 준비가 됐습니다' : '빠진 것이 있습니다 — 빨간 항목을 확인하세요'; l.appendChild(f); }
      m.appendChild(l);
    } else if (netView === 'log') {
      const l = document.createElement('div'); l.className = 'net-list';
      if (!st.recent.length) l.innerHTML = `<div class="empty">${closed ? '바깥으로 나가려던 시도가 없습니다.' : '아직 바깥으로 나간 연결이 없습니다.'}</div>`;
      st.recent.forEach((e) => { const r = document.createElement('div'); r.className = 'r' + (e.action === 'blocked' ? ' soft' : ''); r.innerHTML = '<i></i><span></span><small></small>';
        r.querySelector('span').textContent = e.target.replace(/^dns:/, ''); r.querySelector('small').textContent = `${hhmm(e.t)} · ${WHERE[e.where] || e.where} · ${e.action === 'blocked' ? '막음' : '나감'}${e.n > 1 ? ` ×${e.n}` : ''}`; l.appendChild(r); });
      m.appendChild(l);
    }
    renderWeb();
  }
  const scopeButtons=document.querySelectorAll('#access-menu .scope-tabs button');
  scopeButtons.forEach(button=>button.addEventListener('click',()=>{
    scopeButtons.forEach(tab=>{
      const selected=tab===button;
      tab.setAttribute('aria-pressed',String(selected));
      $(tab.getAttribute('aria-controls')).hidden=!selected;
    });
    $('access-menu').scrollTop=0;
  }));
  $('access-btn').addEventListener('click', () => {
    const menu=$('access-menu');
    toggleLocalMenu(menu);
    $('access-btn').setAttribute('aria-expanded',String(!menu.hidden));
    if(menu.hidden)return;
    netView=null;
    renderAccess();
    renderNet();
    menu.scrollTop=0;
    window.poly.netStatus().then(st=>{Object.assign(state.net,st);renderNet();}).catch(()=>{});
  });
  window.poly.onNet((st) => { Object.assign(state.net, st); renderNet(); });
  window.poly.netStatus().then((st) => { Object.assign(state.net, st); renderNet(); }).catch(() => {});

  // One-time reset to "낮음" (Cyan uses 35B for any effort above low, so low is the sensible default).
  if (!pref.get('poly.effortResetV1', false)) { pref.set('poly.effort', 'low'); pref.set('poly.effortResetV1', true); }
  state.effort = pref.get('poly.effort', 'low');
  if (!EFFORT.some((e) => e.id === state.effort && e.ready)) state.effort = 'low';
  function showModels(open) {
    $('effort-view').hidden = open;
    $('model-view').hidden = !open;
  }
  $('choose-model').addEventListener('click', () => {
    showModels(true);
    $('model-back').focus();
  });
  $('model-back').addEventListener('click', () => {
    showModels(false);
    $('choose-model').focus();
  });
  const effortRange = $('effort-range');
  EFFORT.forEach(e => {
    const label = document.createElement('span');
    label.textContent = e.name;
    $('effort-steps').appendChild(label);
  });
  effortRange.addEventListener('input', () => setEffort(EFFORT[effortRange.valueAsNumber].id));
  function renderEffort() {
    const index = EFFORT.findIndex(e => e.id === state.effort);
    const current = EFFORT[index];
    effortRange.value = index;
    effortRange.setAttribute('aria-valuetext', current.name);
    effortRange.parentElement.style.setProperty('--step', index);
    if ($('selected-effort')) $('selected-effort').textContent = current.name;
    Array.from($('effort-steps').children).forEach((b,i) => b.classList.toggle('selected', i === index));
  }
  const QUALITY = [
    { id: 'fast', name: '빠르게', desc: '그림 몇 초 · 3D 약 4~5분 · 음악 후보 적게' },
    { id: 'normal', name: '보통', desc: '그림 · 3D 약 5~6분 · 음악 후보 여러 곡 중 고름' },
    { id: 'fine', name: '정교하게', desc: '그림 · 3D 약 6~7분 · 음악 후보를 가장 많이 만들어 고름' },
  ];
  state.quality = pref.get('poly.quality', 'normal'); if (!QUALITY.some((q) => q.id === state.quality)) state.quality = 'normal';
  window.poly.on('quality:ask', (r) => {
    const host = state.stream && state.stream.el;
    if (!host || pref.get('poly.qualityAsk', true) === false) { window.poly.qualityAnswer(r.id, 'normal'); return; }
    const card = document.createElement('div');
    card.className = 'appr-card quality-card';
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', r.title);
    card.innerHTML = `<div class="appr-title">${esc(r.title)}</div><div class="appr-why">${esc(r.why || '')}</div>
      <div class="quality-options">${QUALITY.map((q) => `<button type="button" data-q="${q.id}"><strong>${q.name}</strong><small>${esc(r.descs?.[q.id] || '')}</small></button>`).join('')}</div>
      <label class="quality-preference"><input type="checkbox">다음부터 보통으로 진행</label>`;
    const anchor = (state.stream.steps && state.stream.stepsRoot && !state.stream.stepsRoot.hidden) ? state.stream.steps : host.querySelector('.body');
    anchor.insertAdjacentElement('afterend', card); sfx('ask');
    const remember = card.querySelector('input');
    let done = false;
    card.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
      if (done) return;
      done = true;
      if (remember.checked) pref.set('poly.qualityAsk', false);
      const q = QUALITY.find((q) => q.id === b.dataset.q);
      card.className = 'appr-card done';
      card.innerHTML = `<span class="appr-res">${icon('check')}</span><span>${q.name}${q.id === 'normal' ? '으로' : ''} 만들게요${remember.checked ? ' · 다음부터 보통으로 진행' : ''}</span>`;
      window.poly.qualityAnswer(r.id, q.id);
    }));
    scrollToEnd(false);
  });
  /* ---------- 12-06 음성 대화 모드 연결 ---------- */
  // 12-08 회의 녹음(Jade): 마이크 -> 16kHz 모노 WAV(메모리에 쌓음, 최대 90분) -> 끝나면 main 이 임시 파일로 저장 -> whisper 로 글로 -> 요약. 녹음 중에는 화면 아래에 표시줄이 떠 있다.
  const meet = (() => {
    // 마이크 -> (100Hz 아래 제거 -> 소리 키우기 -> 압축기) -> 16kHz 모노. 90초마다 잘라 main 이 미리 글로 바꿔 두므로(실시간 요약 가능) 끝낼 때 오래 안 기다린다.
    const LIMIT = 16000 * 60 * 90, SEG = 16000 * 90, GAINS = { '보통': 1, '크게': 3, '아주 크게': 6 };
    let st = null;
    const note = () => { try { window.poly.meetingState(st ? { on: true, paused: !!st.paused, secret: !!st.secret } : { on: false }); } catch { /* 알림 실패해도 녹음은 계속 */ } };
    const snd = (n) => { if (st && st.secret) return; try { window.PolySfx && window.PolySfx.play(n); } catch { /* 소리 없이 */ } };
    const bar = document.createElement('div'); bar.id = 'meetBar'; bar.hidden = true;
    bar.innerHTML = '<i class="mb-dot"></i><span class="mb-t">회의 녹음 중 0:00</span><span class="mb-lv"><b></b></span>'
      + '<button type="button" class="dlg-btn sm mb-pause">일시정지</button><button type="button" class="dlg-btn sm mb-gain" title="멀리 있거나 작은 소리는 크게로 올리세요">소리 크기: 크게</button>'
      + '<label class="mb-keep"><input type="checkbox" class="mb-keepc"> 파일 저장</label><button type="button" class="dlg-btn sm mb-end">끝내기</button>';
    (document.querySelector('.composer-wrap') || document.body).appendChild(bar);
    const fmt = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
    const $b = (s) => bar.querySelector(s);
    const toWav = (parts, total, boost) => { // Int16 조각들 -> 16kHz 모노 WAV. boost>1 이면 그 배수만큼 키움(넘치지 않게 제한)
      const buf = new ArrayBuffer(44 + total * 2); const v = new DataView(buf); const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + total * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, total * 2, true);
      const out = new Int16Array(buf, 44, total); let o = 0; for (const c of parts) { if (boost === 1) out.set(c, o); else for (let i = 0; i < c.length; i++) { const x = c[i] * boost; out[o + i] = x > 32767 ? 32767 : x < -32768 ? -32768 : x; } o += c.length; }
      return buf;
    };
    const peakOf = (parts) => { let p = 1; for (const c of parts) for (let i = 0; i < c.length; i++) { const a = c[i] < 0 ? -c[i] : c[i]; if (a > p) p = a; } return p; };
    const boostFor = (parts, max) => Math.max(1, Math.min(max, 29000 / peakOf(parts))); // 작게 녹음된 것은 최대 max 배까지 키워 whisper 가 잘 듣게
    function cutSegment(final) { // 지금까지 쌓인 조각 중 아직 안 보낸 것을 main 으로 보내 글로 바꾸게 한다
      const s = st; const parts = s.chunks.slice(s.sent); const total = parts.reduce((a, c) => a + c.length, 0); s.sent = s.chunks.length; s.sentN = s.n;
      if (total < 16000 * 3) return Promise.resolve({ skipped: true });
      // 말소리가 거의 없는 조각(소음·무음)은 보내지 않는다: 소리를 키우면 소음도 커져서 whisper 가 없는 말을 지어내기 때문
      // 0.1초 단위로 조각 안의 가장 큰 소리가 문턱(조각 전체 최대치의 25%, 최소 150)을 넘는 구간을 센다
      const pkAll = peakOf(parts), thr = Math.max(150, pkAll * 0.25); let voicedN = 0, win = 0, wmax = 0;
      for (const c of parts) { for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > wmax) wmax = v; if (++win >= 1600) { if (wmax >= thr) voicedN++; win = 0; wmax = 0; } } }
      const voiced = voicedN / 10;
      if (peakOf(parts) < 120 || voiced < 2.5) return Promise.resolve({ skipped: true, voiced });
      return window.poly.meetingSegment(toWav(parts, total, boostFor(parts, 12)), s.idx++);
    }
    async function start(o) {
      if (st) return { error: '이미 녹음 중이에요' }; o = o || {};
      const level = GAINS[o.level] ? o.level : '크게';
      let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: level === '보통', noiseSuppression: level === '보통', autoGainControl: true } }); } catch { return { error: '마이크를 쓸 수 없어요(권한이나 장치를 확인해 주세요)' }; }
      await window.poly.meetingBegin();
      const ctx = new AudioContext({ sampleRate: 16000 }); const src = ctx.createMediaStreamSource(stream);
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 100; const gain = ctx.createGain(); gain.gain.value = GAINS[level];
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -30; comp.knee.value = 20; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.25;
      const an = ctx.createAnalyser(); an.fftSize = 1024; const node = ctx.createScriptProcessor(4096, 1, 1); const td = new Uint8Array(an.fftSize);
      src.connect(hp); hp.connect(gain); gain.connect(comp); comp.connect(an); comp.connect(node); node.connect(ctx.destination);
      const s = { stream, ctx, node, src, gain, an, td, level, chunks: [], n: 0, sent: 0, sentN: 0, idx: 0, paused: false, pausedMs: 0, pauseAt: 0, t0: Date.now(), quiet: 0, keep: !!o.keep || !!o.audio, audio: !!o.audio, secret: !!o.secret, pending: Promise.resolve(), timer: null };
      node.onaudioprocess = (e) => {
        if (s.paused || s.n >= LIMIT) return; const f = e.inputBuffer.getChannelData(0); const out = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const x = Math.max(-1, Math.min(1, f[i])); out[i] = x < 0 ? x * 32768 : x * 32767; }
        s.chunks.push(out); s.n += out.length;
        if (!s.audio && s.n - s.sentN >= SEG) s.pending = s.pending.then(() => cutSegment(false)).catch(() => {});
      };
      s.lvTimer = setInterval(() => { if (s.secret || s.paused) return; an.getByteTimeDomainData(td); let q = 0; for (let i = 0; i < td.length; i++) { const x = (td[i] - 128) / 128; q += x * x; } try { window.poly.meetingLv(Math.min(1, Math.sqrt(q / td.length) * 3)); } catch { /* Orb 없음 */ } }, 90);
      s.timer = setInterval(() => {
        const el = ((s.paused ? s.pauseAt : Date.now()) - s.t0 - s.pausedMs) / 1000; an.getByteTimeDomainData(td); let sum = 0; for (let i = 0; i < td.length; i++) { const x = (td[i] - 128) / 128; sum += x * x; } const lv = Math.min(1, Math.sqrt(sum / td.length) * 5);
        $b('.mb-lv b').style.width = Math.round((s.paused ? 0 : lv) * 100) + '%'; s.quiet = lv < 0.02 && !s.paused ? s.quiet + 0.5 : 0;
        $b('.mb-t').textContent = (s.paused ? '일시정지 ' : s.audio ? '녹음 중 ' : '회의 녹음 중 ') + fmt(el) + (s.n >= LIMIT ? ' (최대 길이)' : s.quiet >= 8 ? ' · 소리가 작아요(소리 크기를 올려 보세요)' : '');
      }, 500);
      st = s; $b('.mb-gain').textContent = '소리 크기: ' + level; $b('.mb-pause').textContent = '일시정지'; $b('.mb-keepc').checked = s.keep; bar.hidden = !!s.secret; note(); snd('rec'); return { ok: true, level, secret: !!s.secret };
    }
    const pause = () => { if (!st) return { error: '진행 중인 녹음이 없어요' }; if (st.paused) return { ok: true }; st.paused = true; st.pauseAt = Date.now(); $b('.mb-pause').textContent = '계속'; note(); snd('pause'); return { ok: true }; };
    const resume = () => { if (!st) return { error: '진행 중인 녹음이 없어요' }; if (!st.paused) return { ok: true }; st.pausedMs += Date.now() - st.pauseAt; st.paused = false; $b('.mb-pause').textContent = '일시정지'; note(); snd('resume'); return { ok: true }; };
    const setLevel = (lv) => { if (!st) return { error: '진행 중인 녹음이 없어요' }; if (!GAINS[lv]) return { error: '보통·크게·아주 크게 중에 골라 주세요' }; st.level = lv; st.gain.gain.value = GAINS[lv]; $b('.mb-gain').textContent = '소리 크기: ' + lv; return { ok: true, level: lv }; };
    const setKeep = (k) => { if (!st) return { error: '진행 중인 녹음이 없어요' }; st.keep = !!k; $b('.mb-keepc').checked = !!k; return { ok: true }; };
    async function flush() { // 지금까지를 글로 바꿔 받아 온다(녹음은 계속)
      if (!st) return { error: '진행 중인 녹음이 없어요' }; const s = st; await s.pending; await cutSegment(false); return await window.poly.meetingPeek();
    }
    async function stop() {
      if (!st) return { error: '진행 중인 녹음이 없어요' }; const s = st; if (!s.secret) snd('recStop'); st = null; note(); clearInterval(s.timer); clearInterval(s.lvTimer); bar.hidden = true;
      try { s.node.disconnect(); s.src.disconnect(); } catch { /* 이미 끊김 */ } try { s.stream.getTracks().forEach((t) => t.stop()); } catch { /* 이미 멈춤 */ } try { await s.ctx.close(); } catch { /* 이미 닫힘 */ }
      if (s.n < 16000 * 3) { await window.poly.meetingFinish(null); return { error: '녹음이 너무 짧아요(3초 미만)' }; }
      await s.pending; st = s; try { if (!s.audio) await cutSegment(true); } finally { st = null; }
      let wav = null; if (s.keep) wav = toWav(s.chunks, s.n, boostFor(s.chunks, 8));
      const fin = await window.poly.meetingFinish(wav); return s.audio && fin && !fin.error ? { ...fin, audioOnly: true } : fin;
    }
    $b('.mb-end').addEventListener('click', async () => { const btn = $b('.mb-end'); btn.disabled = true; bar.querySelector('.mb-t').textContent = '글로 바꾸는 중…'; const r = await stop(); btn.disabled = false; if (r && !r.error) { submit('방금 녹음 요약해줘', [], [], true); } else flash((r && r.error) || '녹음을 저장하지 못했어요'); });
    $b('.mb-pause').addEventListener('click', () => { if (st && st.paused) resume(); else pause(); });
    $b('.mb-gain').addEventListener('click', () => { if (!st) return; const order = ['보통', '크게', '아주 크게']; setLevel(order[(order.indexOf(st.level) + 1) % 3]); });
    $b('.mb-keepc').addEventListener('change', (e) => { if (st) st.keep = !!e.target.checked; });
    const setSecret = (hide) => { if (!st) return { error: '진행 중인 녹음이 없어요' }; st.secret = !!hide; bar.hidden = !!hide; note(); return { ok: true }; };
    const status = () => { if (!st) return { on: false }; const el = ((st.paused ? st.pauseAt : Date.now()) - st.t0 - st.pausedMs) / 1000; return { on: true, paused: !!st.paused, secret: !!st.secret, time: fmt(el) }; };
    return { start, stop, pause, resume, setLevel, setKeep, flush, setSecret, status, active: () => !!st };
  })();
  /* ---------------- 12-09 일정 카드 화면: 오늘부터 2주(앞뒤로 넘기기), 날짜별 카드에 일정·날짜 있는 할 일 ---------------- */
  const calView = (() => {
    let root = null, from = null;
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const WD = ['일', '월', '화', '수', '목', '금', '토'];
    const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    function build() {
      root = mk('div', 'cal-back'); root.hidden = true;
      const box = mk('div', 'cal-box'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '일정 카드');
      const head = mk('div', 'cal-head'); head.appendChild(mk('strong', 'cal-title', '일정 카드')); const sub = mk('span', 'cal-sub', ''); sub.id = 'calSub'; head.appendChild(sub);
      const nav = mk('div', 'cal-nav');
      for (const [t, f] of [['이전 2주', () => shift(-14)], ['오늘', () => { from = new Date(); from.setHours(12); render(); }], ['다음 2주', () => shift(14)], ['닫기', close]]) { const b = mk('button', 'dlg-btn sm', t); b.type = 'button'; b.addEventListener('click', f); nav.appendChild(b); }
      head.appendChild(nav); box.appendChild(head);
      const grid = mk('div', 'cal-grid'); grid.id = 'calGrid'; box.appendChild(grid);
      box.appendChild(mk('p', 'cal-foot', '읽기 전용이에요. 일정은 "캘린더 가져오기 파일.ics" 또는 구글 연결(설정 > 연결)로 들어오고, 바꾸려면 Jade 에게 말하세요.'));
      root.appendChild(box); root.addEventListener('mousedown', (e) => { if (e.target === root) close(); }); document.body.appendChild(root);
      document.addEventListener('keydown', (e) => { if (root && !root.hidden && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } }, true);
    }
    function shift(days) { from = new Date(from.getTime() + days * 86400000); from.setHours(12); render(); }
    async function render() {
      const grid = document.getElementById('calGrid'); const to = new Date(from.getTime() + 13 * 86400000);
      let data = { events: [], todos: [] }; try { data = (await window.poly.eventsRange(ymd(from), ymd(to))) || data; } catch { /* 비어 있음 */ }
      grid.textContent = ''; const today = ymd(new Date()); let total = 0;
      for (let i = 0; i < 14; i++) {
        const d = new Date(from.getTime() + i * 86400000), key = ymd(d);
        const evs = data.events.filter((e) => e.date === key), tds = data.todos.filter((t) => t.date === key); total += evs.length + tds.length;
        const card = mk('div', 'cal-card' + (key === today ? ' today' : '') + (evs.length + tds.length ? '' : ' none0') + (d.getDay() === 0 || d.getDay() === 6 ? ' wk' : ''));
        const h = mk('div', 'cal-day'); h.appendChild(mk('b', '', `${d.getMonth() + 1}월 ${d.getDate()}일`)); h.appendChild(mk('span', '', `(${WD[d.getDay()]})`)); if (key === today) h.appendChild(mk('em', 'cal-today', '오늘')); card.appendChild(h);
        for (const e of evs) { const r = mk('div', 'cal-item'); r.appendChild(mk('span', 'cal-time', e.time ? e.time + (e.endTime ? '~' + e.endTime : '') : '종일')); r.appendChild(mk('span', 'cal-name', e.title)); if (e.source) r.appendChild(mk('small', 'cal-src', e.source)); card.appendChild(r); }
        for (const t of tds) { const r = mk('div', 'cal-item todo'); r.appendChild(mk('span', 'cal-time', t.time || '할 일')); r.appendChild(mk('span', 'cal-name', t.title)); r.appendChild(mk('small', 'cal-src', '할 일')); card.appendChild(r); }
        if (!evs.length && !tds.length) card.appendChild(mk('div', 'cal-none', '일정 없음'));
        grid.appendChild(card);
      }
      document.getElementById('calSub').textContent = `${from.getMonth() + 1}월 ${from.getDate()}일 ~ ${to.getMonth() + 1}월 ${to.getDate()}일 · ${total}건`;
    }
    function open() { if (!root) build(); from = new Date(); from.setHours(12); root.hidden = false; render(); }
    function close() { if (root) root.hidden = true; }
    return { open, close, isOpen: () => !!root && !root.hidden };
  })();
  window.PolyApp = {
    openCal: () => calView.open(),
    meetingStart: (o) => meet.start(o), meetingStop: () => meet.stop(), meetingPause: () => meet.pause(), meetingResume: () => meet.resume(), meetingLevel: (l) => meet.setLevel(l), meetingKeep: (k) => meet.setKeep(k), meetingFlush: () => meet.flush(), meetingStatus: () => meet.status(), meetingSecret: (h) => meet.setSecret(h),
    submit: (t) => submit(t),
    running: () => state.running,
    pauseTasks: later => {
      const n=intervention.pause(state.current,state.queue,state.interrupt,later);
      state.interrupt=null;
      renderQueue();
      if(state.running)window.poly.abort();
      return n;
    },
    resumeTasks: () => {
      if(state.running)return false;
      const next=intervention.resume(state.current,state.queue);
      if(!next)return false;
      renderQueue();
      submit(next.text,next.files,[]);
      return true;
    },
    chatId: () => state.current?.id,
    head: () => state.head,
    heads: () => models().filter((h) => h.available !== false).map((h) => ({ id: h.id, name: h.name.replace(/^Polychrome\s+/i, ''), role: h.role })),
    setHead: (id) => { const h = headById(id); if (!models().includes(h) || !h.available || state.running) return false; const ch = state.head !== h.id; state.head = h.id; pref.set('poly.lastHead', h.id); applyHead(); renderPicker(); if (ch) swapNote(); return true; },
    // 12-07 음성 모드 입력칸의 @파일·/명령
    hasFolder: () => !!(state.current && state.current.folder),
    files: () => projectFiles(),
    commands: () => COMMANDS.filter((c) => VOICE_CMDS.includes(c.cmd)).map((c) => ({ cmd: c.cmd, desc: c.desc, args: c.arg ? (typeof c.arg === 'function' ? c.arg() : c.arg) : null })),
    runCommand: (cmd, arg) => { const c = COMMANDS.find((x) => x.cmd === cmd); if (!c) return false; c.run(arg); return true; },
    attachCount: () => state.attach.length + state.images.length,
    // 12-07 음성 화면 오른쪽 패널에 첨부 미리보기(사진은 작은 그림, 파일은 이름)·빼기
    attachments: () => ({ images: state.images.map((im) => ({ url: im.video ? ((im.frames && im.frames[0] && im.frames[0].url) || im.url) : im.url, name: im.name || '사진', video: !!im.video, duration: im.duration || 0 })),
      files: state.attach.map((f) => ({ name: f.name, truncated: !!f.truncated, chars: (f.text || '').length })) }),
    removeAttach: (kind, i) => { if (kind === 'image') state.images.splice(i, 1); else state.attach.splice(i, 1); renderAttach(); renderImages(); renderCtx(); },
    // 펫에서 한 말 = 일반 입력과 같은 경로(현재 대화에 쌓임, Jade 헤드로). 답 글을 돌려준다.
    petAsk: async (t) => {
      if (state.running) return { error: '앱에서 다른 답을 만드는 중이에요. 잠시 뒤에 다시 말씀해 주세요.' };
      await submit(String(t || ''), [], [], true);
      return { ok: true, text: window.PolyApp.lastAnswer() };
    },
    // Orb(펫) 대화창이 메인 대화와 같은 내용을 보이도록 최근 메시지를 내준다
    recent: () => ({ running: !!state.running, messages: ((state.current && state.current.messages) || []).filter((m) => m && (m.role === 'user' || m.role === 'assistant')).slice(-8).map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 1500) })) }),
    voiceTurn: () => {
      const chat=state.current;
      const live=chat && chat===state.streamChat ? state.stream : null;
      const messages=chat?.messages||[];
      const last=messages.at(-1);
      const done=!live && last?.role==='assistant' ? last : null;
      const user=messages.findLast(m=>m.role==='user');
      return {running:!!live, question:user?.content||'', answer:live?.text??done?.content??'',
        steps:live ? live.progress : done?.steps||[], error:done?.error, aborted:done?.aborted};
    },
    lastAnswer: () => { const ms = (state.current && state.current.messages) || []; for (let i = ms.length - 1; i >= 0; i--) if (ms[i].role === 'assistant') return String(ms[i].content || ''); return ''; },
  };
  if (window.PolyVoiceMode) {
    window.PolyVoiceMode.init();
    if (window.PolySfx) window.PolySfx.init(window.poly);
    $('voice-btn').addEventListener('click', () => window.PolyVoiceMode.open());
    $('pet-btn').addEventListener('click', () => { window.poly.petToggle().then((on) => { $('pet-btn').classList.toggle('on', !!on); flash(on ? 'Jade Orb 모드를 켰습니다' : 'Jade Orb 모드를 껐습니다'); }); });
    document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.code === 'Space') { e.preventDefault(); window.PolyVoiceMode.isOpen() ? window.PolyVoiceMode.close() : window.PolyVoiceMode.open(); } });
  }

  /* ---------- 12-06 받아쓰기: 길게 누르면 누르는 동안 녹음, 짧게 누르면 시작/끝 토글 ---------- */
  const mic = { rec: null, raf: 0, downAt: 0, held: false, busy: false };
  const recBar = $('rec-bar'), recWave = $('rec-wave'), recTime = $('rec-time');
  function drawWave() {
    if (!mic.rec) return;
    const c = recWave, dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    mic.hist = mic.hist || []; mic.hist.push(mic.rec.level()); const bw = 3, gap = 2, n = Math.floor(w / (bw + gap));
    if (mic.hist.length > n) mic.hist.splice(0, mic.hist.length - n);
    g.fillStyle = getComputedStyle(document.body).getPropertyValue('--fg') || '#888';
    mic.hist.forEach((v, i) => { const bh = Math.max(2, Math.min(h, v * h * 1.4)); const x = w - (mic.hist.length - i) * (bw + gap); g.globalAlpha = 0.35 + 0.65 * Math.min(1, v * 2); g.beginPath(); g.roundRect(x, (h - bh) / 2, bw, bh, 1.5); g.fill(); });
    const t = Math.floor(mic.rec.elapsed()); recTime.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    if (t >= 120) { micStop(false); return; }
    mic.raf = requestAnimationFrame(drawWave);
  }
  async function micStart() {
    if (mic.rec || mic.busy) return;
    if (!(await window.poly.sttReady())) { flash('받아쓰기 모델이 없습니다'); return; }
    try { mic.rec = await window.PolyVoice.startRecording(); }
    catch (e) { flash('마이크를 쓸 수 없습니다: ' + (e.message || e)); mic.rec = null; return; }
    mic.hist = []; els.composer.classList.add('recording'); recBar.hidden = false; recBar.classList.remove('busy');
    recBar.querySelector('.rec-busy')?.remove(); recWave.hidden = false; recTime.textContent = '0:00';
    drawWave();
  }
  async function micStop(cancel) {
    const rec = mic.rec; if (!rec) return; mic.rec = null; cancelAnimationFrame(mic.raf);
    if (cancel) { await rec.stop(true); micClose(); return; }
    mic.busy = true; recBar.classList.add('busy'); recWave.hidden = true;
    const b = document.createElement('span'); b.className = 'rec-busy'; b.textContent = '받아쓰는 중…'; recWave.after(b);
    try {
      const r = await rec.stop(false);
      if (!r || r.seconds < 0.3) { micClose(); return; }
      if (r.voiced < 0.25) { micClose(); flash('말소리가 들리지 않았습니다. 마이크를 확인해 주세요'); return; }
      const res = await window.poly.transcribe(r.wav, r.seconds);
      micClose();
      if (res.error) { flash(res.error); return; }
      if (!res.text) { flash('말소리를 알아듣지 못했습니다'); return; }
      const inp = els.input, a = inp.selectionStart ?? inp.value.length, z = inp.selectionEnd ?? a;
      const pre = inp.value.slice(0, a), sep = pre && !/\s$/.test(pre) ? ' ' : '';
      inp.value = pre + sep + res.text + inp.value.slice(z);
      const pos = (pre + sep + res.text).length; inp.focus(); inp.setSelectionRange(pos, pos);
      inp.dispatchEvent(new Event('input'));
    } catch (e) { micClose(); flash('받아쓰기 실패: ' + (e.message || e)); }
  }
  function micClose() { mic.busy = false; els.composer.classList.remove('recording'); recBar.hidden = true; recBar.classList.remove('busy'); recBar.querySelector('.rec-busy')?.remove(); recWave.hidden = false; }
  const micBtn = $('mic');
  micBtn.addEventListener('pointerdown', async (e) => {
    if (e.button !== 0) return;
    if (mic.rec) { mic.toggleStop = true; return; }
    mic.downAt = performance.now(); mic.held = true; await micStart();
  });
  micBtn.addEventListener('pointerup', () => {
    if (mic.toggleStop) { mic.toggleStop = false; micStop(false); return; }
    if (!mic.held) return; mic.held = false;
    if (performance.now() - mic.downAt > 450) micStop(false); // 길게 눌렀다 뗌 → 바로 받아쓰기, 짧게 눌렀으면 계속 녹음(토글)
  });
  micBtn.addEventListener('pointerleave', () => { if (mic.held && performance.now() - mic.downAt > 450) { mic.held = false; micStop(false); } });
  $('rec-cancel').addEventListener('click', () => micStop(true));
  $('rec-done').addEventListener('click', () => micStop(false));
  document.addEventListener('keydown', (e) => {
    if (!mic.rec) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); micStop(true); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); micStop(false); }
  }, true);


  /* ---------- idle prefill: pre-read the conversation while the user is away ---------- */
  const IDLE_MS = 45000;
  let idleTimer = null, warmedKey = '';
  function scheduleWarm() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(async () => {
      const chat = state.current;
      if (!chat || state.running) return;
      const last = chat.messages[chat.messages.length - 1];
      if (!last || last.role !== 'assistant' || last.error || !last.head) return;
      const key = `${chat.id}:${chat.messages.length}`;
      if (key === warmedKey) return;
      warmedKey = key;
      const sending = chat.messages.map((m) => ({ role: m.role, content: m.content + fileBlock(m.files) })).filter((m) => m.content);
      try { await window.poly.warm({ headId: last.head, messages: sending }); } catch { /* best effort */ }
    }, IDLE_MS);
  }
  ['keydown', 'mousedown', 'input'].forEach((ev) => document.addEventListener(ev, scheduleWarm, true));



  /* ---------- 12-07 앱 안 확인 창(OS 팝업 대신). Enter = 확인, Esc = 취소 ---------- */
  let dlgOpen = null;
  function openDialog(build) {
    if (dlgOpen) dlgOpen.close(false);
    const back = document.createElement('div'); back.className = 'dlg-back';
    const card = document.createElement('div'); card.className = 'dlg'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true');
    back.appendChild(card); document.body.appendChild(back);
    return new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const close = (v) => { if (dlgOpen !== api) return; dlgOpen = null; document.removeEventListener('keydown', onKey, true); back.classList.add('out'); setTimeout(() => back.remove(), 140); try { prevFocus && prevFocus.focus(); } catch { /* ignore */ } resolve(v); };
      const api = { close, card };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); } else if (e.key === 'Enter' && api.onEnter && !e.isComposing) { e.preventDefault(); e.stopPropagation(); api.onEnter(); } };
      document.addEventListener('keydown', onKey, true);
      back.addEventListener('mousedown', (e) => { if (e.target === back) close(false); });
      dlgOpen = api; build(api);
      requestAnimationFrame(() => back.classList.add('in'));
    });
  }
  // 12-07 프로젝트 편집(Codex 처럼 한 창에서): 이름 · 연결된 폴더 · 프로젝트 규칙 · (Unity 면) 연결 패키지 · 목록에서 제거
  async function editProject(p) {
    if (!p) return;
    const [rules, bridge] = await Promise.all([window.poly.rulesGet(p.path).catch(() => null), window.poly.bridgeStatus(p.path).catch(() => null)]);
    let folder = p.path; const extra = [...(p.extra || [])];
    const saved = await openDialog((api) => {
      const c = api.card; c.classList.add('dlg-wide', 'pe');
      c.innerHTML = `<div class="dlg-title-row"><div class="dlg-title">프로젝트 편집</div><button type="button" class="icon-btn pe-close" aria-label="닫기">${icon('x')}</button></div>
        <label class="pe-name"><span class="pe-ic">${icon('folder')}</span><input type="text" maxlength="80" spellcheck="false" aria-label="프로젝트 이름"></label>
        <div class="pe-h">연결된 폴더</div>
        <div class="pe-box pe-folders"><div class="pe-row"><span class="pe-ic">${icon('folder')}</span><span class="pe-t"><b class="pe-fn"></b><small class="pe-fp"></small></span><button type="button" class="dlg-btn sm pe-change">다른 폴더로 바꾸기</button></div><div class="pe-extra"></div><button type="button" class="pe-add">${icon('plus')}<span>폴더 추가</span></button></div>
        <div class="pe-h">프로젝트 규칙</div>
        <div class="pe-box"><div class="pe-row"><span class="pe-ic">${icon('book')}</span><span class="pe-t"><b class="pe-rn"></b><small>대화와 작업마다 모델에게 함께 알려 줍니다</small></span><button type="button" class="dlg-btn sm pe-rules"></button></div></div>
        ${bridge ? `<div class="pe-h">엔진 연결</div><div class="pe-box"><div class="pe-row"><span class="pe-ic">${icon('plug')}</span><span class="pe-t">${
          bridge.engine === 'unreal' ? '<b>Unreal 프로젝트</b><small>에디터 연결은 아직 없습니다. 코드 읽기·고치기는 됩니다</small>'
          : bridge.installed ? '<b>Unity · 연결 패키지 설치됨</b><small>에디터 안의 씬 보기·플레이 확인에 씁니다. 지우면 폴더는 휴지통으로</small>'
          : '<b>Unity 프로젝트</b><small>에디터 연결 패키지 없음. 씬 확인이 필요할 때 설치를 물어봅니다</small>'}</span>${bridge.engine === 'unity' && bridge.installed ? '<button type="button" class="dlg-btn sm danger pe-bridge">제거</button>' : ''}</div></div>` : ''}
        <div class="dlg-acts"><button type="button" class="dlg-btn pe-remove">목록에서 제거</button><span class="dlg-sp"></span><button type="button" class="dlg-btn pe-cancel">취소</button><button type="button" class="dlg-btn dlg-ok pe-save">저장</button></div>`;
      const name = c.querySelector('.pe-name input'); name.value = projName(p);
      const showFolder = () => { c.querySelector('.pe-fn').textContent = baseName(folder); c.querySelector('.pe-fp').textContent = folder; };
      showFolder();
      // 12-07 함께 쓰는 폴더(여러 개): 파일 탭에서 보이고, 입력창에 @폴더이름/경로 로 붙일 수 있다
      const showExtra = () => {
        const box = c.querySelector('.pe-extra'); box.innerHTML = '';
        extra.forEach((x, i) => {
          const r = document.createElement('div'); r.className = 'pe-row pe-xrow';
          r.innerHTML = `<span class="pe-ic">${icon('folder')}</span><span class="pe-t"><b></b><small></small></span><button type="button" class="icon-btn pe-xrm" title="이 폴더 빼기" aria-label="이 폴더 빼기">${icon('x')}</button>`;
          r.querySelector('b').textContent = baseName(x); r.querySelector('small').textContent = x;
          r.querySelector('.pe-xrm').addEventListener('click', () => { extra.splice(i, 1); showExtra(); });
          box.appendChild(r);
        });
      };
      showExtra();
      c.querySelector('.pe-add').addEventListener('click', async () => {
        const f = await window.poly.pickFolder(); if (!f) return;
        const norm = (s) => String(s).replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
        if (norm(f) === norm(folder) || extra.some((x) => norm(x) === norm(f))) { flash('이미 들어 있는 폴더입니다'); return; }
        if (norm(f).startsWith(norm(folder) + '\\') || norm(folder).startsWith(norm(f) + '\\')) { flash('기본 폴더 안이나 그 바깥 폴더는 넣을 수 없습니다'); return; }
        extra.push(f); showExtra();
      });
      c.querySelector('.pe-rn').textContent = rules ? rules.name : '규칙 파일 없음';
      c.querySelector('.pe-rules').textContent = rules ? '열기' : '만들기';
      c.querySelector('.pe-rules').addEventListener('click', () => { openRules(p.path); });
      c.querySelector('.pe-change').addEventListener('click', async () => {
        const f = await window.poly.pickFolder(); if (!f || f === folder) return;
        if (state.projects.some((x) => x !== p && x.path === f)) { flash('이미 목록에 있는 폴더입니다'); return; }
        folder = f; showFolder();
      });
      const br = c.querySelector('.pe-bridge');
      if (br) br.addEventListener('click', async () => { if (state.running) return; if (br.dataset.arm !== '1') { br.dataset.arm = '1'; br.textContent = '한 번 더 누르면 제거'; return; } br.disabled = true; await removeBridge(p.path); br.closest('.pe-row').querySelector('b').textContent = '연결 패키지 없음'; br.remove(); });
      const rm = c.querySelector('.pe-remove');
      rm.addEventListener('click', () => { if (state.running) return; if (rm.dataset.arm !== '1') { rm.dataset.arm = '1'; rm.classList.add('danger'); rm.textContent = '한 번 더 누르면 제거 (대화는 일반으로)'; return; } api.close('remove'); });
      c.querySelector('.pe-close').addEventListener('click', () => api.close(false));
      c.querySelector('.pe-cancel').addEventListener('click', () => api.close(false));
      const save = () => api.close({ name: name.value.trim(), folder, extra: [...extra] });
      c.querySelector('.pe-save').addEventListener('click', save);
      api.onEnter = save;
      setTimeout(() => { name.focus(); name.select(); }, 30);
    });
    if (saved === 'remove') { removeProject(p); return; }
    if (!saved || typeof saved !== 'object') return;
    if (saved.folder !== p.path && !state.running) {
      const old = p.path; p.path = saved.folder;
      state.chats.forEach((ch) => { if (ch.folder === old) ch.folder = saved.folder; });
      flash('연결된 폴더를 바꿨습니다. 이 프로젝트의 대화도 새 폴더를 씁니다');
    }
    p.name = saved.name && saved.name !== baseName(p.path) ? saved.name : undefined;
    p.extra = saved.extra && saved.extra.length ? saved.extra : undefined; fileCache.clear();
    persist(); renderAll();
  }
  function confirmDialog({ title, body, ok = '확인', cancel = '취소', danger = false }) {
    return openDialog((api) => {
      api.card.innerHTML = `<div class="dlg-title"></div><div class="dlg-body"></div><div class="dlg-acts"><button type="button" class="dlg-btn dlg-cancel"></button><button type="button" class="dlg-btn dlg-ok${danger ? ' danger' : ''}"></button></div>`;
      api.card.querySelector('.dlg-title').textContent = title;
      api.card.querySelector('.dlg-body').textContent = body || '';
      const okB = api.card.querySelector('.dlg-ok'), noB = api.card.querySelector('.dlg-cancel');
      okB.textContent = ok; noB.textContent = cancel;
      okB.addEventListener('click', () => api.close(true)); noB.addEventListener('click', () => api.close(false));
      api.onEnter = () => api.close(true);
      setTimeout(() => okB.focus(), 30);
    });
  }

  /* ---------- 12-07 최근 삭제: 지운 대화를 30일 동안 보관(chats.json 의 trash), 되살리기·영구 삭제 ---------- */
  const TRASH_DAYS = 30, DAY = 86400000;
  function purgeTrash() { const now = Date.now(); state.trash = (state.trash || []).filter((t) => t && t.chat && now - t.at < TRASH_DAYS * DAY); }
  function renderTrashRow() {
    const n = (state.trash || []).length; const row = $('trash-row');
    row.hidden = !n; $('trash-n').textContent = n ? String(n) : '';
  }
  const ago = (t) => { const d = Math.floor((Date.now() - t) / DAY); return d <= 0 ? '오늘' : d === 1 ? '어제' : `${d}일 전`; };
  function restoreChat(t) {
    state.trash = state.trash.filter((x) => x !== t);
    const c = t.chat; if (c.folder) addProject(c.folder);
    state.chats.unshift(c); persist(); renderAll(); flash(`'${c.title}' 대화를 되살렸습니다`);
  }
  function openTrash() {
    purgeTrash();
    openDialog((api) => {
      const draw = () => {
        const list = state.trash;
        api.card.className = 'spacev trash-view';
        api.card.innerHTML = `<div class="sp-top">
          <button type="button" class="icon-btn sp-x dlg-cancel" aria-label="돌아가기" title="돌아가기 (Esc)">${icon('back')}</button>
          <div class="sp-title">최근 삭제</div><div class="sp-sub">대화 ${list.length}개</div>
        </div>
        <div class="sp-tools"><span>삭제 후 ${TRASH_DAYS}일이 지나면 영구 삭제됩니다.</span>
          <button type="button" class="dlg-btn dlg-empty danger"${list.length ? '' : ' disabled'}>모두 영구 삭제</button>
        </div><div class="trash-list"></div>`;
        const box = api.card.querySelector('.trash-list');
        if (!list.length) box.innerHTML = '<div class="trash-empty">비어 있습니다</div>';
        list.forEach((t) => {
          const left = Math.max(1, TRASH_DAYS - Math.floor((Date.now() - t.at) / DAY));
          const r = document.createElement('div'); r.className = 'trash-item';
          r.innerHTML = `<div class="ti-t"><strong></strong><small></small></div><button type="button" class="dlg-btn sm ti-restore">되살리기</button><button type="button" class="dlg-btn sm ti-del" title="영구 삭제">${icon('trash')}</button>`;
          r.querySelector('strong').textContent = t.chat.title || '새 대화';
          r.querySelector('small').textContent = `${ago(t.at)} 삭제 · ${t.chat.messages.length}개 메시지 · ${left}일 뒤 영구 삭제${t.chat.folder ? ' · ' + t.chat.folder.split(/[\\/]/).pop() : ''}`;
          r.querySelector('.ti-restore').addEventListener('click', () => { restoreChat(t); if (state.trash.length) draw(); else api.close(true); });
          r.querySelector('.ti-del').addEventListener('click', async () => {
            api.close(true);
            if (await confirmDialog({ title: '영구 삭제할까요?', body: `'${t.chat.title}' 대화를 완전히 지웁니다. 되돌릴 수 없습니다.`, ok: '영구 삭제', danger: true })) { state.trash = state.trash.filter((x) => x !== t); persist(); renderTrashRow(); }
            if (state.trash.length) openTrash();
          });
          box.appendChild(r);
        });
        api.card.querySelector('.dlg-cancel').addEventListener('click', () => api.close(false));
        api.card.querySelector('.dlg-empty').addEventListener('click', async () => {
          const n = state.trash.length; api.close(true);
          if (await confirmDialog({ title: `${n}개 대화를 영구 삭제할까요?`, body: '최근 삭제에 있는 대화를 모두 완전히 지웁니다. 되돌릴 수 없습니다.', ok: '모두 영구 삭제', danger: true })) { state.trash = []; persist(); renderTrashRow(); }
          else openTrash();
        });
        api.onEnter = null;
      };
      draw();
    });
  }
  $('trash-row').addEventListener('click', openTrash);
  // ---- 12-07 시크릿 대화: 목록·파일에 저장하지 않고, 다른 대화로 가면 사라진다(이 컴퓨터 어디에도 남기지 않음) ----
  function newIncognito() {
    if (state.running) return;
    const chat = { id: 'x' + Date.now().toString(36), title: '시크릿 대화', messages: [], folder: null, temp: true };
    state.chats.unshift(chat); state.current = chat; renderAll(); els.input.focus();
  }
  const EMPTY_TXT = { h: els.empty.querySelector('h1').textContent, p: els.empty.querySelector('p').textContent };
  function toggleIncognito() {
    if (state.running || !state.current || state.current.messages.length) return;
    if (state.current.temp) { newChat(state.current.backFolder || null); return; }
    const back = state.current.folder || null; newIncognito(); if (state.current.temp) state.current.backFolder = back;
  }
  $('incog-btn').addEventListener('click', toggleIncognito);
  document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && !e.altKey && (e.key === 'N' || e.key === 'n')) { e.preventDefault(); if (state.current && state.current.messages.length && !state.running) { newIncognito(); } else toggleIncognito(); } });
  // 지금 보고 있지 않은 시크릿 대화는 버린다 + 화면 표시
  function syncIncog() {
    const before = state.chats.length;
    state.chats = state.chats.filter((c) => !c.temp || c === state.current);
    const on = !!(state.current && state.current.temp);
    if (!on && before !== state.chats.length) { try { window.poly.cleanIncog(); } catch { /* 없음 */ } }
    els.app.classList.toggle('incog', on); document.body.classList.toggle('incog', on);
    $('incog-badge').hidden = !on; $('top-title').hidden = on;
    const ib = $('incog-btn'); ib.setAttribute('aria-pressed', String(on)); ib.hidden = !!(state.current && state.current.messages.length);
    ib.title = on ? '시크릿 끄기 — 보통 대화로 (Ctrl+Shift+N)' : '시크릿 대화 — 대화 목록과 파일에 남지 않습니다 (Ctrl+Shift+N)';
    els.empty.querySelector('h1').textContent = on ? '시크릿 대화' : EMPTY_TXT.h;
    els.empty.querySelector('p').textContent = on ? '저장되지 않는 대화입니다' : EMPTY_TXT.p;
    els.empty.classList.toggle('incog', on);
    if (!state.running) els.input.placeholder = '질문하거나 작업을 지시하세요';
    return before !== state.chats.length;
  }
  // ---- 12-07 오른쪽 패널(변경 사항·파일) 너비 조절 ----
  {
    // 가운데(대화) 칸이 640px 아래로 줄지 않게: 입력칸 버튼들이 밀려나지 않는다
    const SD_MIN = 260, SD_DEFAULT = 340, sdMax = () => { const sb = els.app.dataset.collapsed === 'true' ? 56 : (parseInt(getComputedStyle(els.app).getPropertyValue('--sbw')) || 260); return Math.max(SD_MIN, Math.min(Math.floor(window.innerWidth * 0.6), window.innerWidth - sb - 640)); };
    let sdw = Math.min(sdMax(), Math.max(SD_MIN, Number(pref.get('poly.sdw', String(SD_DEFAULT))) || SD_DEFAULT));
    const apply = () => els.app.style.setProperty('--sdw', Math.min(sdw, sdMax()) + 'px'); apply();
    const h = $('side-resizer'); let drag = null;
    h.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, w: Math.min(sdw, sdMax()) }; h.classList.add('drag'); document.body.classList.add('side-dragging'); try { h.setPointerCapture(e.pointerId); } catch { /* ignore */ } e.preventDefault(); });
    h.addEventListener('pointermove', (e) => { if (!drag) return; sdw = Math.min(sdMax(), Math.max(SD_MIN, drag.w + (drag.x - e.clientX))); apply(); });
    const end = () => { if (!drag) return; drag = null; h.classList.remove('drag'); document.body.classList.remove('side-dragging'); pref.set('poly.sdw', String(sdw)); };
    h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
    h.addEventListener('dblclick', () => { sdw = SD_DEFAULT; apply(); pref.set('poly.sdw', String(sdw)); });
    h.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); sdw = Math.min(sdMax(), Math.max(SD_MIN, sdw + (e.key === 'ArrowLeft' ? 24 : -24))); apply(); pref.set('poly.sdw', String(sdw)); } });
    window.addEventListener('resize', () => { if (sdw > sdMax()) { sdw = sdMax(); apply(); } });
  }
  const trail = [];
  let cursor = -1;
  function syncTrail() {
    const c = state.current;
    if (!c || c.temp) { trail.length = 0; cursor = -1; }
    else if (trail[cursor] !== c.id) {
      trail.splice(cursor + 1, Infinity, c.id);
      if (trail.length > 100) trail.shift();
      cursor = trail.length - 1;
    }
    $('nav-prev').disabled = !destination(-1);
    $('nav-next').disabled = !destination(1);
  }
  function destination(step) {
    for (let i = cursor + step; i >= 0 && i < trail.length; i += step) {
      const chat = state.chats.find(c => c.id === trail[i] && !c.temp && c !== state.current);
      if (chat) return { chat, i };
    }
  }
  function travel(step) {
    const dest = destination(step);
    if (!dest || state.running) return;
    cursor = dest.i;
    state.current = dest.chat;
    renderAll();
  }
  function renderTitle() {
    syncTrail();
    const el = $('top-title');
    if (!el) return;
    const t = state.current ? state.current.title : '';
    el.textContent = t || '';
    el.title = t || '';
  }

  function renderAll() { applyPlaceholder(); remoteSnap(); syncIncog(); renderTrashRow(); renderWeb(); renderTitle(); renderEffort(); applyHead(); renderList(); renderMessages(); renderPicker(); renderNote(); renderFolder(); renderAttach(); renderAccess(); renderCtx(); }

  /* ---------- status events ---------- */
  // 12-12 그림 만드는 동안 답변 칸에 진행 카드(미리보기·단계·퍼센트·경과 시간)를 보여 준다. 퍼센트는 단계 가중치로 어림한 값이다.
  function igCard() {
    const st = state.stream; if (!st) return null; if (st.igEl && st.igEl.isConnected) return st.igEl;
    const c = document.createElement('div'); c.className = 'igprog'; c.setAttribute('role', 'progressbar'); c.setAttribute('aria-label', '그림 만드는 중');
    c.innerHTML = '<img class="ig-prev" alt="" hidden><canvas class="ig-surface" aria-hidden="true"></canvas><div class="ig-info"><span class="ig-label"></span><span class="ig-pct"></span><span class="ig-time"></span></div><div class="ig-bar"><i></i></div>';
    c.addEventListener('click', () => startGame(c));
    st.el.insertBefore(c, st.body); st.igEl = c;
    window.PolyVoiceMode.animateProgressSurface(c.querySelector('.ig-surface'));
    return c;
  }
  // 오래 걸리는 작업(음악, 3D 등)을 기다리는 동안 하는 작은 게임들. 진행 카드 전체를 쓰고, 위쪽 화살표로 게임을 넘기며, 아래 진행 표시는 그대로 둔다.
  const MINI_GAMES = [
    { name: '뱀', make(cv, say) {
      const g = cv.getContext('2d'); const cell = Math.max(10, Math.floor(Math.min(cv.width / 24, cv.height / 14))); const W = Math.floor(cv.width / cell), H = Math.floor(cv.height / cell); const ox = Math.floor((cv.width - W * cell) / 2), oy = Math.floor((cv.height - H * cell) / 2);
      let snake, dir, nd, food, score, alive, started, timer; const food0 = (getComputedStyle(document.documentElement).getPropertyValue('--a2') || '').trim() || '#C79B63';
      const rnd = () => { for (;;) { const p = { x: Math.floor(Math.random() * W), y: Math.floor(Math.random() * H) }; if (!snake.some((q) => q.x === p.x && q.y === p.y)) return p; } };
      const reset = () => { snake = [{ x: 6, y: Math.floor(H / 2) }, { x: 5, y: Math.floor(H / 2) }, { x: 4, y: Math.floor(H / 2) }]; dir = nd = { x: 1, y: 0 }; score = 0; alive = true; started = false; food = rnd(); say('방향키 또는 W A S D'); };
      const draw = () => { g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = food0; g.beginPath(); g.arc(ox + (food.x + .5) * cell, oy + (food.y + .5) * cell, cell * .36, 0, 7); g.fill(); snake.forEach((p, i) => { g.fillStyle = i ? 'rgba(255,255,255,.8)' : '#fff'; g.fillRect(ox + p.x * cell + 1, oy + p.y * cell + 1, cell - 2, cell - 2); }); };
      const tick = () => { if (!alive || !started) return; dir = nd; const h = { x: snake[0].x + dir.x, y: snake[0].y + dir.y }; if (h.x < 0 || h.y < 0 || h.x >= W || h.y >= H || snake.some((p) => p.x === h.x && p.y === h.y)) { alive = false; say('점수 ' + score + ' · 아무 방향키로 다시'); return; } snake.unshift(h); if (h.x === food.x && h.y === food.y) { score++; food = rnd(); say('점수 ' + score); } else snake.pop(); draw(); };
      reset(); draw(); timer = setInterval(tick, 115);
      return { key(k) { const m = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] }[k]; if (!m) return false; if (!alive) { reset(); draw(); } if (!started) { started = true; say('점수 0'); } if (m[0] !== -dir.x || m[1] !== -dir.y) nd = { x: m[0], y: m[1] }; return true; }, stop() { clearInterval(timer); } };
    } },
    { name: '2048', make(cv, say) {
      const g = cv.getContext('2d'); const N = 4; const size = Math.floor(Math.min(cv.width, cv.height) * 0.92); const gap = Math.max(6, Math.floor(size / 50)); const cs = Math.floor((size - gap * (N + 1)) / N); const ox = Math.floor((cv.width - size) / 2), oy = Math.floor((cv.height - size) / 2);
      let b, score, over; const shade = (v) => { const t = Math.min(11, Math.log2(v)); return 'rgba(255,255,255,' + (0.16 + t * 0.07).toFixed(2) + ')'; };
      const add = () => { const e = []; for (let i = 0; i < 16; i++) if (!b[i]) e.push(i); if (e.length) b[e[Math.floor(Math.random() * e.length)]] = Math.random() < 0.9 ? 2 : 4; };
      const reset = () => { b = new Array(16).fill(0); score = 0; over = false; add(); add(); say('방향키 또는 W A S D'); };
      const draw = () => { g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.roundRect(ox, oy, size, size, 10); g.fill(); for (let i = 0; i < 16; i++) { const x = ox + gap + (i % N) * (cs + gap), y = oy + gap + Math.floor(i / N) * (cs + gap); g.fillStyle = b[i] ? shade(b[i]) : 'rgba(255,255,255,.08)'; g.beginPath(); g.roundRect(x, y, cs, cs, 7); g.fill(); if (b[i]) { g.fillStyle = b[i] >= 8 ? '#fff' : 'rgba(255,255,255,.92)'; g.font = '600 ' + Math.floor(cs * (b[i] > 999 ? .3 : b[i] > 99 ? .36 : .44)) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(b[i]), x + cs / 2, y + cs / 2 + 1); } } };
      const line = (idx) => idx.map((i) => b[i]); const merge = (arr) => { const a = arr.filter(Boolean); const out = []; for (let i = 0; i < a.length; i++) { if (a[i] === a[i + 1]) { out.push(a[i] * 2); score += a[i] * 2; i++; } else out.push(a[i]); } while (out.length < N) out.push(0); return out; };
      const move = (dx, dy) => { const before = b.join(','); for (let r = 0; r < N; r++) { const idx = []; for (let c = 0; c < N; c++) idx.push(dx ? r * N + (dx > 0 ? N - 1 - c : c) : (dy > 0 ? N - 1 - c : c) * N + r); const m = merge(line(idx)); idx.forEach((id, k) => { b[id] = m[k]; }); } if (b.join(',') !== before) add(); draw(); say('점수 ' + score); if (!b.includes(0)) { let can = false; for (let i = 0; i < 16; i++) { if ((i % N < N - 1 && b[i] === b[i + 1]) || (i < 12 && b[i] === b[i + 4])) can = true; } if (!can) { over = true; say('더 움직일 수 없어요 · 점수 ' + score + ' · 아무 방향키로 다시'); } } };
      reset(); draw();
      return { key(k) { const m = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] }[k]; if (!m) return false; if (over) { reset(); draw(); return true; } move(m[0], m[1]); return true; }, stop() {} };
    } },
    { name: '벽돌 깨기', make(cv, say) {
      const g = cv.getContext('2d'); const w = cv.width, h = cv.height; const rows = 5, cols = 10; const bw = Math.floor((w - 40) / cols), bh = Math.max(14, Math.floor(h / 16)); const bx0 = Math.floor((w - bw * cols) / 2), by0 = 22;
      let px, pw, ball, vx, vy, bricks, lives, score, running, over, timer, left = 0, right = 0; const R = Math.max(5, Math.floor(h / 40));
      const reset = (full) => { pw = Math.max(60, Math.floor(w / 6)); px = (w - pw) / 2; ball = { x: w / 2, y: h - 46 }; const sp = Math.max(4, h / 70); vx = sp * (Math.random() < .5 ? -.7 : .7); vy = -sp; running = false; if (full) { bricks = []; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) bricks.push({ r, c, on: true }); lives = 3; score = 0; over = false; } say(full ? '마우스 또는 좌우 방향키 · 눌러서 시작' : '눌러서 시작 · 남은 기회 ' + lives); };
      const draw = () => { g.clearRect(0, 0, w, h); bricks.forEach((b) => { if (b.on) { g.fillStyle = 'rgba(255,255,255,' + (0.9 - b.r * 0.12).toFixed(2) + ')'; g.beginPath(); g.roundRect(bx0 + b.c * bw + 2, by0 + b.r * bh + 2, bw - 4, bh - 4, 4); g.fill(); } }); g.fillStyle = '#fff'; g.beginPath(); g.roundRect(px, h - 26, pw, 9, 5); g.fill(); g.fillStyle = (getComputedStyle(document.documentElement).getPropertyValue('--a2') || '').trim() || '#C79B63'; g.beginPath(); g.arc(ball.x, ball.y, R, 0, 7); g.fill(); };
      const tick = () => { if (left) px = Math.max(0, px - 9); if (right) px = Math.min(w - pw, px + 9); if (!running || over) { if (!running && !over) ball.x = px + pw / 2; draw(); return; }
        ball.x += vx; ball.y += vy; if (ball.x < R || ball.x > w - R) vx = -vx; if (ball.y < R) vy = Math.abs(vy);
        if (ball.y > h - 34 && ball.y < h - 14 && ball.x > px - R && ball.x < px + pw + R && vy > 0) { const t = (ball.x - (px + pw / 2)) / (pw / 2); const sp = Math.hypot(vx, vy); vx = sp * t * 0.85; vy = -Math.sqrt(Math.max(1, sp * sp - vx * vx)); }
        for (const b of bricks) { if (!b.on) continue; const x = bx0 + b.c * bw, y = by0 + b.r * bh; if (ball.x > x - R && ball.x < x + bw + R && ball.y > y - R && ball.y < y + bh + R) { b.on = false; vy = -vy; score++; say('점수 ' + score); break; } }
        if (!bricks.some((b) => b.on)) { over = true; say('모두 깼어요 · 점수 ' + score + ' · 눌러서 다시'); }
        if (ball.y > h) { lives--; if (lives <= 0) { over = true; say('끝 · 점수 ' + score + ' · 눌러서 다시'); } else reset(false); }
        draw(); };
      const press = () => { if (over) { reset(true); return; } if (!running) { running = true; say('점수 ' + score); } };
      reset(true); draw(); timer = setInterval(tick, 16);
      return { key(k) { if (k === 'arrowleft' || k === 'a') { left = 1; setTimeout(() => { left = 0; }, 90); press(); return true; } if (k === 'arrowright' || k === 'd') { right = 1; setTimeout(() => { right = 0; }, 90); press(); return true; } if (k === ' ' || k === 'enter') { press(); return true; } return false; },
        move(x) { px = Math.max(0, Math.min(w - pw, x - pw / 2)); }, click: press, stop() { clearInterval(timer); } };
    } },
    { name: '블록 쌓기', make(cv, say) {
      const g = cv.getContext('2d'); const C = 10; const cell = Math.max(12, Math.floor(Math.min((cv.width - 20) / C, (cv.height - 8) / 20))); const R = Math.max(10, Math.floor((cv.height - 8) / cell)); const ox = Math.floor((cv.width - C * cell) / 2), oy = Math.floor((cv.height - R * cell) / 2);
      const SH = [[[1, 1, 1, 1]], [[1, 1], [1, 1]], [[0, 1, 0], [1, 1, 1]], [[1, 0, 0], [1, 1, 1]], [[0, 0, 1], [1, 1, 1]], [[0, 1, 1], [1, 1, 0]], [[1, 1, 0], [0, 1, 1]]];
      let grid, p, score, over, timer, started, speed; const rot = (m) => m[0].map((_, i) => m.map((r) => r[i]).reverse());
      const fits = (m, x, y) => m.every((row, j) => row.every((v, i) => !v || (x + i >= 0 && x + i < C && y + j < R && (y + j < 0 || !grid[y + j][x + i]))));
      const spawn = () => { const m = SH[Math.floor(Math.random() * SH.length)]; p = { m, x: Math.floor((C - m[0].length) / 2), y: 0 }; if (!fits(p.m, p.x, p.y)) { over = true; say('끝 · 점수 ' + score + ' · 아무 방향키로 다시'); } };
      const reset = () => { grid = Array.from({ length: R }, () => new Array(C).fill(0)); score = 0; over = false; started = false; speed = 520; spawn(); say('좌우 이동 · 위 방향키 회전 · 아래 빠르게 · 스페이스 떨어뜨리기'); };
      const draw = () => { g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(ox, oy, C * cell, R * cell); const sq = (x, y, a) => { g.fillStyle = 'rgba(255,255,255,' + a + ')'; g.beginPath(); g.roundRect(ox + x * cell + 1, oy + y * cell + 1, cell - 2, cell - 2, 3); g.fill(); }; grid.forEach((row, j) => row.forEach((v, i) => { if (v) sq(i, j, 0.62); })); if (p) p.m.forEach((row, j) => row.forEach((v, i) => { if (v) sq(p.x + i, p.y + j, 0.96); })); };
      const lock = () => { p.m.forEach((row, j) => row.forEach((v, i) => { if (v && p.y + j >= 0) grid[p.y + j][p.x + i] = 1; })); let n = 0; for (let j = R - 1; j >= 0; j--) { if (grid[j].every(Boolean)) { grid.splice(j, 1); grid.unshift(new Array(C).fill(0)); n++; j++; } } if (n) { score += [0, 100, 300, 500, 800][n] || 800; speed = Math.max(140, 520 - Math.floor(score / 400) * 40); say('점수 ' + score); restart(); } spawn(); };
      const step = () => { if (over || !started) return; if (fits(p.m, p.x, p.y + 1)) p.y++; else lock(); draw(); };
      const restart = () => { clearInterval(timer); timer = setInterval(step, speed); };
      reset(); draw(); restart();
      return { key(k) { const keys = ['arrowleft', 'a', 'arrowright', 'd', 'arrowdown', 's', 'arrowup', 'w', ' ']; if (!keys.includes(k)) return false; if (over) { reset(); draw(); return true; } if (!started) { started = true; say('점수 ' + score); } if (k === 'arrowleft' || k === 'a') { if (fits(p.m, p.x - 1, p.y)) p.x--; } else if (k === 'arrowright' || k === 'd') { if (fits(p.m, p.x + 1, p.y)) p.x++; } else if (k === 'arrowdown' || k === 's') { if (fits(p.m, p.x, p.y + 1)) p.y++; else lock(); } else if (k === 'arrowup' || k === 'w') { const r2 = rot(p.m); if (fits(r2, p.x, p.y)) p.m = r2; } else { while (fits(p.m, p.x, p.y + 1)) p.y++; lock(); } draw(); return true; }, stop() { clearInterval(timer); } };
    } },
    { name: '점프', make(cv, say) {
      const g = cv.getContext('2d'); const w = cv.width, h = cv.height; const bx = Math.floor(w * 0.22); const gap = Math.max(110, Math.floor(h * 0.36)); const pw = 46;
      let y, vy, pipes, score, over, started, timer, frame; const accent = (getComputedStyle(document.documentElement).getPropertyValue('--a2') || '').trim() || '#C79B63';
      const reset = () => { y = h / 2; vy = 0; pipes = []; score = 0; over = false; started = false; frame = 0; say('스페이스, 위 방향키 또는 클릭으로 뛰어올라요'); };
      const flap = () => { if (over) { reset(); return; } started = true; vy = -Math.max(6.2, h / 52); };
      const draw = () => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.55)'; pipes.forEach((q) => { g.fillRect(q.x, 0, pw, q.top); g.fillRect(q.x, q.top + gap, pw, h - q.top - gap); }); g.fillStyle = accent; g.beginPath(); g.arc(bx, y, 12, 0, 7); g.fill(); };
      const tick = () => { if (over) return; if (!started) { y = h / 2 + Math.sin(frame++ / 12) * 6; draw(); return; } vy += Math.max(.38, h / 800); y += vy; pipes.forEach((q) => { q.x -= 3.2; }); if (!pipes.length || pipes[pipes.length - 1].x < w - 230) pipes.push({ x: w, top: 30 + Math.random() * (h - gap - 60), done: false }); pipes = pipes.filter((q) => q.x > -pw - 4);
        for (const q of pipes) { if (!q.done && q.x + pw < bx) { q.done = true; score++; say('점수 ' + score); } if (bx + 12 > q.x && bx - 12 < q.x + pw && (y - 12 < q.top || y + 12 > q.top + gap)) over = true; }
        if (y > h || y < 0) over = true; if (over) say('끝 · 점수 ' + score + ' · 눌러서 다시'); draw(); };
      reset(); draw(); timer = setInterval(tick, 16);
      return { key(k) { if (k === ' ' || k === 'arrowup' || k === 'w' || k === 'enter') { flap(); return true; } return false; }, click: flap, stop() { clearInterval(timer); } };
    } },
    { name: '짝 맞추기', make(cv, say) {
      const g = cv.getContext('2d'); const N = 4; const size = Math.floor(Math.min(cv.width, cv.height) * 0.94); const gap = 10; const cs = Math.floor((size - gap * (N + 1)) / N); const ox = Math.floor((cv.width - size) / 2), oy = Math.floor((cv.height - size) / 2);
      let cards, open, matched, moves, lock, sel; const tint = ['#E2B4C0', '#B9D3E6', '#F1D9A8', '#BFE0C8', '#D5C4EA', '#F0C3A8', '#C2DCE0', '#E9E2B0'];
      const reset = () => { const a = []; for (let i = 0; i < 8; i++) a.push(i, i); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } cards = a; open = []; matched = new Set(); moves = 0; lock = false; sel = 0; say('같은 모양 두 장을 찾아요 · 클릭 또는 방향키 + 엔터'); };
      const shape = (id, cx, cy, r) => { g.fillStyle = tint[id]; g.strokeStyle = tint[id]; g.lineWidth = 4; g.beginPath(); if (id === 0) g.arc(cx, cy, r, 0, 7); else if (id === 1) g.rect(cx - r, cy - r, 2 * r, 2 * r); else if (id === 2) { g.moveTo(cx, cy - r); g.lineTo(cx + r, cy + r); g.lineTo(cx - r, cy + r); g.closePath(); } else if (id === 3) { g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath(); } else if (id === 4) { g.arc(cx, cy, r, 0, 7); g.arc(cx, cy, r * 0.5, 0, 7, true); } else if (id === 5) { g.rect(cx - r, cy - r * 0.35, 2 * r, r * 0.7); } else if (id === 6) { g.rect(cx - r * 0.35, cy - r, r * 0.7, 2 * r); g.rect(cx - r, cy - r * 0.35, 2 * r, r * 0.7); } else { g.arc(cx - r * 0.5, cy, r * 0.42, 0, 7); g.moveTo(cx + r * 0.92, cy); g.arc(cx + r * 0.5, cy, r * 0.42, 0, 7); } g.fill('evenodd'); };
      const draw = () => { g.clearRect(0, 0, cv.width, cv.height); for (let i = 0; i < 16; i++) { const x = ox + gap + (i % N) * (cs + gap), y = oy + gap + Math.floor(i / N) * (cs + gap); const shown = open.includes(i) || matched.has(i); g.fillStyle = shown ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.1)'; g.beginPath(); g.roundRect(x, y, cs, cs, 10); g.fill(); if (i === sel && !shown) { g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 2; g.beginPath(); g.roundRect(x, y, cs, cs, 10); g.stroke(); } if (shown) shape(cards[i], x + cs / 2, y + cs / 2, cs * 0.28); } };
      const pick = (i) => { if (lock || open.includes(i) || matched.has(i)) return; open.push(i); draw(); if (open.length === 2) { moves++; lock = true; const [a, b] = open; setTimeout(() => { if (cards[a] === cards[b]) { matched.add(a); matched.add(b); } open = []; lock = false; draw(); if (matched.size === 16) say('모두 찾았어요 · ' + moves + '번 · 아무 키나 클릭으로 다시'); else say('시도 ' + moves + '번'); }, 600); } };
      reset(); draw();
      return { key(k) { if (matched.size === 16) { if (k) { reset(); draw(); return true; } } const m = { arrowup: -4, w: -4, arrowdown: 4, s: 4, arrowleft: -1, a: -1, arrowright: 1, d: 1 }[k]; if (m) { sel = Math.max(0, Math.min(15, sel + m)); draw(); return true; } if (k === 'enter' || k === ' ') { pick(sel); return true; } return false; },
        click(x, y) { if (matched.size === 16) { reset(); draw(); return; } for (let i = 0; i < 16; i++) { const cx = ox + gap + (i % N) * (cs + gap), cy = oy + gap + Math.floor(i / N) * (cs + gap); if (x >= cx && x <= cx + cs && y >= cy && y <= cy + cs) { sel = i; pick(i); return; } } }, stop() {} };
    } },
  ];
  function startGame(card) {
    if (card.querySelector('.ig-game')) return;
    const wrap = document.createElement('div'); wrap.className = 'ig-game';
    wrap.innerHTML = '<div class="ig-gbar"><button type="button" class="ig-gprev" aria-label="이전 게임"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button><span class="ig-gname"></span><button type="button" class="ig-gnext" aria-label="다음 게임"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></button><span class="ig-gmsg"></span><button type="button" class="ig-gx" aria-label="게임 닫기"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><canvas></canvas>';
    card.appendChild(wrap); const cv = wrap.querySelector('canvas'); const msg = wrap.querySelector('.ig-gmsg'); const nameEl = wrap.querySelector('.ig-gname');
    let idx = 0, cur = null; try { idx = Math.max(0, Math.min(MINI_GAMES.length - 1, parseInt(localStorage.getItem('poly.game') || '0', 10) || 0)); } catch { idx = 0; }
    const load = () => { if (cur) cur.stop(); const r = wrap.getBoundingClientRect(); cv.width = Math.max(200, Math.floor(r.width)); cv.height = Math.max(120, Math.floor(r.height - 96)); nameEl.textContent = MINI_GAMES[idx].name; try { localStorage.setItem('poly.game', String(idx)); } catch { /* 저장 실패 무시 */ } cur = MINI_GAMES[idx].make(cv, (t) => { msg.textContent = t; }); };
    const go = (d) => { idx = (idx + d + MINI_GAMES.length) % MINI_GAMES.length; load(); };
    const stop = () => { if (cur) cur.stop(); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', load); wrap.remove(); };
    const key = (e) => { if (!card.isConnected) { stop(); return; } const k = e.key.toLowerCase(); if (k === 'escape') { e.preventDefault(); stop(); return; } if (k === 'pageup') { e.preventDefault(); go(-1); return; } if (k === 'pagedown') { e.preventDefault(); go(1); return; } if (cur && cur.key(k, e)) { e.preventDefault(); e.stopPropagation(); } };
    wrap.querySelector('.ig-gx').addEventListener('click', (e) => { e.stopPropagation(); stop(); });
    wrap.querySelector('.ig-gprev').addEventListener('click', (e) => { e.stopPropagation(); go(-1); }); wrap.querySelector('.ig-gnext').addEventListener('click', (e) => { e.stopPropagation(); go(1); });
    cv.addEventListener('mousemove', (e) => { const r = cv.getBoundingClientRect(); if (cur && cur.move) cur.move((e.clientX - r.left) * (cv.width / r.width)); }); cv.addEventListener('click', (e) => { e.stopPropagation(); const r = cv.getBoundingClientRect(); if (cur && cur.click) cur.click((e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)); });
    wrap.addEventListener('click', (e) => e.stopPropagation()); document.addEventListener('keydown', key, true); window.addEventListener('resize', load);
    const chk = setInterval(() => { if (!card.isConnected) { clearInterval(chk); stop(); } else if (!wrap.isConnected) clearInterval(chk); }, 800);
    load();
  }
  window.poly.on('imgprog', (d) => {
    const st = state.stream; if (!st) return;
    if (d.done) { if (st.igEl) { st.igEl.remove(); st.igEl = null; } return; }
    const c = igCard(); if (!c) return;
    c.querySelector('.ig-label').textContent = d.label || '';
    const pct = Math.max(0, Math.min(100, d.pct));
    if (pct >= 87) c.classList.add('ig-reveal');
    c.style.setProperty('--progress', pct + '%');
    c.querySelector('.ig-pct').textContent = pct + '%';
    c.setAttribute('aria-valuenow', String(pct));
    if (d.elapsed) {
      c._t0 = Date.now() - d.elapsed;
      const time = c.querySelector('.ig-time');
      const tick = () => {
        if (!c.isConnected) { clearInterval(c._tm); return; }
        time.textContent = Math.round((Date.now() - c._t0) / 1000) + '초';
      };
      tick();
      if (!c._tm) c._tm = setInterval(tick, 1000);
    }
    if (d.preview) { const im = c.querySelector('.ig-prev'); im.src = d.preview; im.hidden = false; }
    const pv = c.querySelector('.ig-prev'); if (!pv.hidden) pv.style.filter = 'blur(' + Math.max(2, Math.round(16 - d.pct / 7)) + 'px) saturate(1.1)';
    scrollToEnd(false);
  });
  // 12-15 진행 기록은 답변 칸(아래)에만 보여 준다. 위쪽 진행 표시는 없앴다.
  const fmtSecs = seconds => {
    if (seconds < 1) return '1초 미만';
    const n = Math.floor(seconds);
    return (n >= 60 ? Math.floor(n / 60) + '분 ' : '') + n % 60 + '초';
  };
  window.poly.on('status', (s) => {
    if (state.stream && s.text && s.state !== 'ready') {
      recordProgress(s.text,s.state==='error'?'err':'run');
      appendProgress(state.stream.jobLog, { t: Date.now(), text: s.text });
      renderJobLog();
    }
    els.status.dataset.state = s.state;
    if ((s.state === 'ready' || s.state === 'error') && state.stream && state.stream.igEl) { state.stream.igEl.remove(); state.stream.igEl = null; }
    document.documentElement.dataset.head = state.head;
    // 12-08 답변 칸에 이미 '답변을 만드는 중…'이 있으니 위쪽에서는 같은 말을 되풀이하지 않는다(점만 남기고 말풍선 설명은 마우스를 올리면)
    els.status.querySelector('span').textContent = (s.state === 'busy' && state.stream && /응답 중/.test(s.text || '')) ? '' : s.text; els.status.title = (s.text || '') + (s.note ? ` · ${s.note}` : '');
    // While no token has arrived yet, the prism animation carries the live step ("분류 중", "모델 불러오는 중", …).
    if (state.stream && state.stream.thinking && s.state !== 'ready' && s.state !== 'error') {
      const t = state.stream.el.querySelector('.think-text');
      if (t) t.textContent = s.state === 'busy' && !/생각|웹|찾|검색/.test(s.text) ? '답변을 만드는 중…' : s.text;
    }
  });
  /* ---------- 진행 단계(이모지 없음: 진행 중만 스피너, 끝난 단계는 흐린 체크) ---------- */
  const stepHtml = (kind, text, elapsed) => `<div class="step" data-k="${kind}"><span class="si"><i class="spin"></i>${icon('check')}${icon('x')}<i class="dot"></i></span><span class="st">${esc(text.replace(/^생각 중 (\d+)\/\d+$/, "생각 중 $1회차"))}</span>${Number.isFinite(elapsed) ? '<span class="step-time">'+fmtSecs(elapsed)+'</span>' : ''}</div>`;
  function appendProgress(log, entry) {
    const last = log.at(-1);
    if (!entry.text || last?.text === entry.text) return;
    const stage = entry.text.match(/^(.+?)\s+\d+(?:\.\d+)?%$/)?.[1];
    if (stage && last && last.kind === entry.kind && !entry.shot && !last.shot &&
        last.text?.replace(/\s+\d+(?:\.\d+)?%$/, '') === stage && last.text.endsWith('%')) {
      log[log.length - 1] = entry;
    } else log.push(entry);
  }
  function recordProgress(text,kind){
    appendProgress(state.stream.progress, {text,kind});
  }
  function addStep(st) {
    if (!state.stream || !state.stream.steps) return;
    if (st.kind === 'usage') {
      state.stream.usage = st;
      renderCtx();
      return;
    }
    if (st.kind === 'tasks') { renderTasks(st.items || []); return; }
    const elapsed = (Date.now() - state.stream.t0) / 1000;
    state.stream.stepTimes.push(elapsed);
    recordProgress(st.text,st.kind);
    if (st.step) updateStepsHead({ n: st.step, max: st.max });
    if (state.stream.stepsRoot) state.stream.stepsRoot.hidden = false;
    const box = state.stream.steps;
    box.querySelectorAll('.step[data-k="run"]').forEach((e) => { e.dataset.k = 'done'; });
    box.insertAdjacentHTML('beforeend', stepHtml(st.kind === 'ok' || st.kind === 'warn' || st.kind === 'err' ? st.kind : 'run', st.text, elapsed));
    if(st.shot)appendShot(box,st.shot);
    scrollToEnd(false);
  }
  window.poly.on('agent:step', addStep);
  // 완료된 대화에 남기는 접힌 작업 기록
  function stepsDone(steps, secs) {
    const d = document.createElement('details');
    d.className = 'steps-done';
    const duration=Number.isFinite(secs)?(secs<1?'1초 미만':fmtSecs(secs))+' 작업함':'작업 기록';
    d.innerHTML='<summary>'+duration+'</summary><div class="steps"></div>';
    const list=d.lastElementChild;
    const rows = [];
    for (const step of steps) {
      if (step.shot || !step.text || !/\d%$/.test(step.text)) rows.push(step);
      else appendProgress(rows, {...step, text:step.text.replace('그래픽 메모리를 비우는 중 (35B 를 잠시 내려요)', '그림 생성을 준비하는 중')});
    }
    for(const x of rows){
      list.insertAdjacentHTML('beforeend',stepHtml(x.kind==='run'?'done':x.kind,x.text,x.elapsed));
      if(x.shot)appendShot(list,x.shot);
    }
    return d;
  }
  function appendShot(parent,url,final=false){
    if(!/^data:image\/(png|jpeg);base64,/.test(url))return;
    const b=document.createElement('button'), img=new Image();
    b.type='button'; b.className='work-shot'+(final?' latest':'');
    img.alt=final?'결과 화면':'작업 중 확인한 화면';
    img.loading='lazy'; img.src=url; b.append(img);
    b.onclick=()=>openLightbox([{url,name:img.alt}],0);
    parent.append(b);
  }
  /* ---------- 인라인 승인 카드(Enter=허용, Esc=거부). 위험 작업은 경고색, '항상 허용' 숨김 ---------- */
  const alwaysAllowed = new WeakMap(); // chat -> Set(op key)
  let pendingAppr = null;
  function showApproval(r) {
    const chat = state.current;
    const set = alwaysAllowed.get(chat);
    if (set && set.has(r.key) && !r.risky) { addStep({ kind: 'ok', text: '자동 허용: ' + r.title }); window.poly.agentApproval(r.id, true); return; }
    const host = state.stream && state.stream.el;
    if (!host) { window.poly.agentApproval(r.id, false); return; }
    const card = document.createElement('div');
    card.className = 'appr-card' + (r.risky ? ' risky' : '');
    card.setAttribute('role', 'alertdialog');
    card.innerHTML = `<div class="appr-title">${esc(r.title)}</div>` +
      (r.why ? `<div class="appr-why">${esc(r.why)}</div>` : '') +
      (r.risky ? '<div class="appr-warn">되돌릴 수 없는 작업입니다</div>' : '') +
      (r.detail && r.detail !== r.why ? `<details class="appr-detail"><summary>세부 내용</summary><pre>${esc(r.detail)}</pre></details>` : '') +
      `<div class="appr-actions">` + (Array.isArray(r.options) && r.options.length ? r.options.map((o, i) => `<button type="button" class="appr-allow appr-opt" data-i="${i}">${esc(o)}</button>`).join('') : '<button type="button" class="appr-allow">허용</button>') + `<button type="button" class="appr-deny">거부</button>` +
      (r.canAlways ? '<button type="button" class="appr-always">이 대화에서 항상 허용</button>' : '') +
      `<span class="appr-keys">Enter 허용 · Esc 거부</span></div>`;
    // 12-15 단계 상자가 숨겨져 있으면(화면 작업처럼 단계가 없을 때) 그 안에 넣으면 카드가 안 보인다 -> 본문 바로 아래에 둔다
    const anchor = (state.stream.steps && state.stream.stepsRoot && !state.stream.stepsRoot.hidden) ? state.stream.steps : host.querySelector('.body');
    anchor.insertAdjacentElement('afterend', card);
    const finish = (ok, always, choice) => {
      if (!pendingAppr || pendingAppr.card !== card) return;
      pendingAppr = null;
      if (always) { const st = alwaysAllowed.get(chat) || new Set(); st.add(r.key); alwaysAllowed.set(chat, st); }
      card.dataset.done = ok ? 'allow' : 'deny';
      card.className = 'appr-card done';
      card.innerHTML = `<span class="appr-res">${icon(ok ? 'check' : 'x')}</span><span>${ok ? '허용됨' : '거부됨'} · ${esc(r.title)}${ok && Number.isInteger(choice) && r.options ? ' · ' + esc(r.options[choice]) : ''}</span>`;
      if (state.stream && state.stream.stepLog) state.stream.stepLog.push({ kind: ok ? 'ok' : 'warn', text: (ok ? '허용됨: ' : '거부됨: ') + r.title });
      window.poly.agentApproval(r.id, ok, choice);
    };
    pendingAppr = { card, finish, id: r.id }; sfx('ask');
    card.querySelectorAll('.appr-allow').forEach((b) => b.addEventListener('click', () => finish(true, false, b.dataset.i != null ? +b.dataset.i : undefined)));
    card.querySelector('.appr-deny').addEventListener('click', () => finish(false, false));
    const al = card.querySelector('.appr-always'); if (al) al.addEventListener('click', () => finish(true, true));
    scrollToEnd(false);
    card.querySelector('.appr-allow').focus({ preventScroll: true });
  }
  document.addEventListener('keydown', (e) => {
    if (!pendingAppr) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); pendingAppr.finish(false, false); }
    else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !(document.activeElement === els.input && els.input.value.trim()) && !(document.activeElement && document.activeElement.matches('.appr-deny, .appr-always'))) { e.preventDefault(); e.stopImmediatePropagation(); pendingAppr.finish(true, false); }
  }, true);
  window.poly.on('agent:approve', showApproval);
  // 12-07 휴대폰에서 승인·거절하면 PC 의 승인 카드도 같은 결과로 닫는다
  window.poly.on('agent:approve-done', (d) => { if (d && pendingAppr && pendingAppr.id === d.id) pendingAppr.finish(!!d.ok, false); });
  /* ---------- 12-07 휴대폰 원격 연결 ---------- */
  const pidOf = (p) => { let h = 5381; for (const ch of String(p)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); }; // 휴대폰에는 폴더 경로 대신 이 짧은 번호만 보낸다
  var remoteOn = false, snapTimer = null; // var: renderAll 이 이 줄보다 먼저 불려도 괜찮게
  function remoteSnap() {
    if (!remoteOn) return; clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      const base = (p) => (p ? String(p).split(/[\\/]/).filter(Boolean).pop() : '');
      const cut = (t) => { t = String(t || ''); return t.length > 6000 ? t.slice(0, 6000) + '\n…(PC 에서 전체 보기)' : t; };
      const c = state.current;
      const cur = c ? { id: c.id, title: c.title, temp: !!c.temp, folder: base(c.folder), messages: c.messages.slice(-30).map((m) => ({ role: m.role, content: cut(m.content), nImg: m.images ? m.images.length : undefined, nFile: m.files ? m.files.length : undefined, head: m.role === 'user' ? undefined : ((headById(m.via || m.head) || {}).name || m.via || m.head || ''), error: m.error || undefined })) } : null;
      window.poly.remoteSnapshot({ running: !!state.running, current: cur, projects: state.projects.map((p) => ({ id: pidOf(p.path), name: projName(p) })), chats: state.chats.filter((x) => !x.temp).slice(0, 80).map((x) => ({ id: x.id, title: x.title, folder: base(x.folder), pid: x.folder && state.projects.some((p) => p.path === x.folder) ? pidOf(x.folder) : '' })) });
    }, 250);
  }
  window.poly.on('remote:prompt', ({ text, chatId, files, images }) => {
    if (state.running) return;
    if (chatId && (!state.current || state.current.id !== chatId)) { const c = state.chats.find((x) => x.id === chatId); if (c) { state.current = c; renderAll(); } }
    const fs = (Array.isArray(files) ? files : []).slice(0, 5).filter((f) => f && typeof f.text === 'string').map((f) => ({ name: String(f.name || '파일').slice(0, 80), text: f.text.slice(0, fileLimits().per), truncated: f.text.length > fileLimits().per }));
    const ims = (Array.isArray(images) ? images : []).slice(0, 4).filter((i) => i && typeof i.url === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(i.url)).map((i) => ({ name: String(i.name || '휴대폰 사진').slice(0, 80), url: i.url, w: Number(i.w) || 0, h: Number(i.h) || 0 }));
    submit(String(text || ''), fs.length ? fs : undefined, ims.length ? ims : undefined);
  });
  window.poly.on('remote:open', ({ chatId }) => { const c = state.chats.find((x) => x.id === chatId); if (c) { state.current = c; renderAll(); } });
  // 12-07 휴대폰이 폴더 추가를 요청하면 대화 화면 맨 아래에 허락 카드를 띄운다(OS 팝업 없음). 허용해야만 프로젝트에 들어간다.
  window.poly.on('remote:addfolder', ({ path: fp }) => {
    if (!fp || state.projects.some((p) => p.path === fp)) { remoteSnap(); return; }
    const card = document.createElement('div'); card.className = 'appr-card'; card.setAttribute('role', 'alertdialog');
    card.innerHTML = `<div class="appr-title">휴대폰이 이 폴더를 프로젝트로 추가하려고 합니다</div><div class="appr-why"></div><div class="appr-actions"><button type="button" class="appr-allow">허용</button><button type="button" class="appr-deny">거부</button></div>`;
    card.querySelector('.appr-why').textContent = fp;
    const done = (ok) => { card.className = 'appr-card done'; card.innerHTML = `<span class="appr-res">${icon(ok ? 'check' : 'x')}</span><span></span>`; card.lastChild.textContent = (ok ? '추가됨 · ' : '거부됨 · ') + fp; if (ok) { addProject(fp); persist(); renderAll(); remoteSnap(); } };
    card.querySelector('.appr-allow').addEventListener('click', () => done(true));
    card.querySelector('.appr-deny').addEventListener('click', () => done(false));
    els.messages.appendChild(card); scrollToEnd(false); card.querySelector('.appr-allow').focus({ preventScroll: true });
  });
  window.poly.on('remote:new', (d) => { const p = d && d.projectId ? state.projects.find((x) => pidOf(x.path) === d.projectId) : null; newChat(p ? p.path : d && d.projectId === '' ? null : (state.current && !state.current.temp ? state.current.folder || null : null)); });
  // 12-07 설정 창의 '휴대폰 연결' 분류
  function renderPhonePane(c, setSum) {
    c.innerHTML = `<div class="phd-row"><span class="pe-t"><b>휴대폰에서 이 앱에 지시하기</b><small>켜 두면 같은 와이파이의 휴대폰이 아래 QR 로 들어와 대화를 보고, 지시를 보내고, 승인할 수 있습니다.</small></span><button type="button" class="kb-sw phd-sw" role="switch" aria-checked="false" aria-label="휴대폰 연결"><i></i></button></div>
      <div class="phd-body" hidden><div class="phd-qr"></div><div class="phd-side"><div class="phd-url"></div><div class="phd-cl"></div><div class="phd-acts"><button type="button" class="dlg-btn sm phd-copy">주소 복사</button><button type="button" class="dlg-btn sm phd-regen">주소 새로 만들기</button></div></div></div>
      <details class="set-fold"><summary><span>연결 안내</span></summary><div class="mcp-note phd-note">휴대폰과 PC 가 같은 와이파이에 있어야 합니다. 처음 켤 때 Windows 방화벽 창이 뜨면 "개인 네트워크" 허용을 직접 눌러 주세요. 주소를 새로 만들면 전에 연결한 휴대폰은 끊깁니다.</div></details>`;
    setSum('확인하는 중…');
    const sw = c.querySelector('.phd-sw'), body = c.querySelector('.phd-body');
    const draw = (i) => {
      if (!i || i.error) { flash((i && i.error) || '켜지 못했습니다'); return; }
      remoteOn = !!i.on; sw.setAttribute('aria-checked', String(!!i.on)); body.hidden = !i.on;
      setSum(!i.on ? '꺼짐' : i.clients ? `켜짐 · 휴대폰 ${i.clients}대 연결됨` : '켜짐 · 연결을 기다리는 중');
      if (!i.on) return;
      if (!i.url) { c.querySelector('.phd-qr').innerHTML = ''; c.querySelector('.phd-url').textContent = '와이파이 주소를 찾지 못했습니다. PC 가 와이파이(또는 공유기)에 연결돼 있는지 확인해 주세요.'; return; }
      if (c.querySelector('.phd-url').dataset.u !== i.url) { try { c.querySelector('.phd-qr').innerHTML = window.PolyQR.svg(i.url); } catch (e) { c.querySelector('.phd-qr').textContent = e.message; } const u = c.querySelector('.phd-url'); u.dataset.u = i.url; u.textContent = i.url; }
      c.querySelector('.phd-cl').textContent = i.clients ? `연결된 휴대폰 ${i.clients}대` : '휴대폰 카메라로 QR 을 찍어 들어오세요';
    };
    window.poly.remoteInfo().then(draw);
    const poll = setInterval(() => { if (!document.body.contains(c)) { clearInterval(poll); return; } if (remoteOn) window.poly.remoteInfo().then(draw); }, 2000);
    sw.addEventListener('click', async () => { const on = sw.getAttribute('aria-checked') !== 'true'; const i = on ? await window.poly.remoteStart() : await window.poly.remoteStop(); draw(i); if (remoteOn) remoteSnap(); });
    c.querySelector('.phd-copy').addEventListener('click', () => { const u = c.querySelector('.phd-url').dataset.u; if (u) { copyTextNotice(u); } });
    c.querySelector('.phd-regen').addEventListener('click', async (e) => { const b = e.currentTarget; if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = '한 번 더 누르면 바뀝니다'; return; } b.dataset.arm = ''; b.textContent = '주소 새로 만들기'; draw(await window.poly.remoteRegenerate()); remoteSnap(); });
  }
  const openPhone = () => openSettings('phone');
  window.poly.remoteInfo().then((i) => { remoteOn = !!(i && i.on); if (remoteOn) remoteSnap(); }).catch(() => {});
  window.poly.on('route', () => { /* shown in message meta */ });
  // 9B answer failed the quick check and 35B answers again: start the visible answer over.
  window.poly.on('reset', () => {
    if (!state.stream) return;
    state.stream.text = '';
    state.stream.body.innerHTML = '';
    state.stream.body.classList.remove('cursor');
    state.stream.thinking = true;
    startThinking(state.stream.el, '점검 후 다시 답하는 중…');
  });
  window.poly.on('delta', (d) => {
    if (!state.stream) return;
    state.stream.text += d.text;
    if (state.stream.thinking) stopThinking(state.stream.el);
    state.stream.thinking = false;
    state.stream.body.innerHTML = renderMarkdown(state.stream.text);
    state.stream.body.classList.add('cursor');
    scrollToEnd(false);
  });

  // "Thinking" state lives in the label row itself: the model logo sweeps with light and the live step text sits beside the name.
  function startThinking(msgEl, text) {
    const who = msgEl && msgEl.querySelector('.who');
    if (!who) return;
    who.classList.add('thinking');
    who.insertAdjacentHTML('beforeend', `<span class="think-text">${esc(text)}</span><span class="job-title">진행 내역</span><span class="think-chev">${icon('chev')}</span>`);
    // 12-15 진행 줄을 누르면 지금까지 한 일이 펼쳐진다(일반 대화·이미지·영상 모두 같은 기록)
    who.style.cursor = 'pointer'; who.title = '눌러서 진행 내역 보기';
    who.onclick = () => { const ex = msgEl.querySelector('.job-log'); if (ex) { ex.remove(); who.classList.remove('open'); return; } who.classList.add('open'); const d = document.createElement('div'); d.className = 'job-log'; who.insertAdjacentElement('afterend', d); renderJobLog(); };
  }
  function renderJobLog() {
    const st = state.stream, d = st && st.el && st.el.querySelector('.job-log'); if (!d) return;
    const log = st.jobLog || [];
    d.innerHTML = log.length ? log.map((x, i) => `<div class="jl-r${i === log.length - 1 ? ' live' : ''}"><i></i><span>${esc(x.text)}</span><em>${fmtSecs(Math.max(0, (x.t - st.t0) / 1000))}</em></div>`).join('') : '<div class="jl-r"><span>기록이 아직 없어요</span></div>';
  }
  function stopThinking(msgEl) {
    const who = msgEl && msgEl.querySelector('.who');
    if (!who) return;
    who.classList.remove('thinking');
    who.querySelectorAll('.think-text, .job-title, .think-chev').forEach((n) => n.remove()); who.onclick = null; who.style.cursor = ''; who.title = ''; who.classList.remove('open');
    // 첫 글자가 나와도 펼쳐 둔 내역은 남겨 둔다
  }
  if (location.hash === '#selftest') window.__thinking = { start: startThinking, stop: stopThinking };
  if (location.hash === '#selftest') window.__chatFolder = (f) => { if (state.current) { state.current.folder = f; renderAll(); } }; if (location.hash === '#selftest') window.__extraSet = (xs) => { window.__extraTest = xs; fileCache.clear(); renderAll(); };

  /* ---------- sending ---------- */
  // While an answer is being written:
  //   Enter       -> stop it and answer again with the new message (unanswered questions are merged into one request)
  //   Ctrl+Enter  -> queue the message; it is sent when the current answer is finished
  state.queue = [];
  const intervention=window.PolyIntervention.create();
  state.interrupt = null;

  const takeAttachments = () => {
    const files = state.attach.slice();
    state.attach = [];
    renderAttach();
    return files;
  };

  function interruptWith(text, files) {
    if (state.interrupt) { state.interrupt.text += '\n\n' + text; state.interrupt.files.push(...files); return; }
    state.interrupt = { text, files };
    window.poly.abort();
  }

  document.addEventListener('click', () => document.querySelectorAll('.q-menu').forEach((m) => { m.hidden = true; }));

  function renderQueue() {
    const box = $('queue-list');
    if (!box) return;
    box.innerHTML = '';
    state.queue.forEach((q) => {
      const row = document.createElement('div');
      row.className = 'queue-item';
      row.innerHTML = `<span class="q-ic">${icon('corner')}</span><span class="q-text"></span>`
        + `<button type="button" class="q-now" title="지금 중단하고 이 메시지로 답변받기">${icon('steer')}<span>지금 보내기</span></button>`
        + `<button type="button" class="q-del" aria-label="삭제" title="대기열에서 삭제">${icon('trash')}</button>`
        + `<button type="button" class="q-more" aria-label="더 보기">${icon('dots')}</button>`
        + `<div class="q-menu" hidden><button type="button" class="q-edit">${icon('edit')}<span>입력창으로 가져와 수정</span></button></div>`;
      row.querySelector('.q-text').textContent = q.text + (q.files.length ? `  (파일 ${q.files.length})` : '');
      const drop = () => { state.queue.splice(state.queue.indexOf(q), 1); renderQueue(); };
      row.querySelector('.q-del').addEventListener('click', drop);
      const menu = row.querySelector('.q-menu');
      row.querySelector('.q-more').addEventListener('click', (e) => { e.stopPropagation(); const open = menu.hidden; box.querySelectorAll('.q-menu').forEach((m) => { m.hidden = true; }); menu.hidden = !open; });
      row.querySelector('.q-edit').addEventListener('click', () => {
        drop();
        els.input.value = els.input.value ? els.input.value + '\n' + q.text : q.text;
        q.files.forEach((f) => state.attach.push(f));
        renderAttach(); autosize(); renderCtx(); els.input.focus();
      });
      row.querySelector('.q-now').addEventListener('click', () => { drop(); if (state.running) interruptWith(q.text, q.files); else submit(q.text, q.files); });
      box.appendChild(row);
    });
    box.hidden = !state.queue.length;
  }

  // Requests sent to the model: skip empty stopped answers, and merge consecutive messages of the same role so
  // questions that never got an answer are read together.
  const cpValid = (chat, msgs) => !!(chat && chat.compact && chat.compact.upto <= msgs.length && (chat.compact.sig === undefined || String(msgs[chat.compact.upto - 1].content || '').slice(0, 120) === chat.compact.sig));
  function buildSending(messages, chat) {
    const out = [];
    const cp = cpValid(chat, messages) ? chat.compact : null;
    const mem = [chat && chat.memory ? `[이전 대화(부모)의 요약]\n${chat.memory}` : '', cp ? `[이 대화 앞부분의 요약]\n${cp.text}` : ''].filter(Boolean).join('\n\n');
    if (mem) out.push({ role: 'user', content: `${mem}\n\n(위 요약을 기억하고 이어서 진행)` }, { role: 'assistant', content: '네, 요약한 내용을 기억하고 이어서 하겠습니다.' });
    for (const m of (cp ? messages.slice(cp.upto) : messages)) {
      if (m.aborted && !m.content) continue;
      const content = m.content + fileBlock(m.files) + audioBlock(m.images);
      if (!content) continue;
      const prev = out[out.length - 1];
      if (prev && prev.role === m.role) prev.content += '\n\n' + content;
      else out.push({ role: m.role, content });
    }
    return out;
  }

  // 12-06 기억 관리 2단계: 60% 넘으면 같은 대화 안에서 앞부분을 요약(압축). 압축 직후에도 70% 넘거나 3번 압축했으면 이어서 대화로.
  const COMPACT_AT = 0.6, KEEP_TAIL = 4;
  function showSummary(job) {
    if (job.text) els.messages.appendChild(messageEl({role:'user', content:job.text}, false));
    const note = document.createElement('div');
    note.className = 'msg branch-note compact-note';
    note.textContent = job.label;
    els.messages.appendChild(note);
  }
  async function summarize(chat, text, messages, memory, label) {
    state.summary = { chat, text, label };
    state.streamChat = chat;
    try {
      setRunning(true);
      renderMessages();
      scrollToEnd(true);
      const result = await window.poly.summarizeChat({headId:state.head, messages:buildSending(messages), memory});
      if (result?.aborted || state.summary.cancelled) return {aborted:true};
      return result?.text?.trim() ? result : {error:result?.error || '요약이 비었습니다.'};
    } catch (e) {
      return state.summary.cancelled ? {aborted:true} : {error:e.message};
    } finally {
      state.summary = null;
      state.streamChat = null;
      setRunning(false);
      renderMessages();
    }
  }
  async function compactInPlace(chat, why, text) {
    if (chat.compact && !cpValid(chat, chat.messages)) chat.compact = null;
    const from = chat.compact ? chat.compact.upto : 0;
    const upto = chat.messages.length - KEEP_TAIL;
    if (upto - from < 2) {
      chat.next = null;
      persist();
      renderMessages();
      if (why === 'manual') flash('압축할 대화가 부족해요');
      return chat;
    }
    const prev = [chat.memory || '', chat.compact?.text].filter(Boolean).join('\n\n');
    const r = await summarize(chat, text, chat.messages.slice(from, upto), prev, '대화 앞부분을 압축하는 중…');
    if (r.aborted) return null;
    if (r.error) { flash('압축 실패 · ' + r.error); return chat; }
    chat.compact = { upto, usageFrom: chat.messages.length, sig: String(chat.messages[upto - 1].content || '').slice(0, 120), text: r.text, n: (chat.compact ? chat.compact.n : 0) + 1, fresh: true, at: Date.now() };
    chat.next = null; persist(); renderAll(); renderCtx();
    if (why === 'manual') flash('압축 완료 · 최근 ' + KEEP_TAIL + '개 메시지는 유지했습니다.');
    return chat;
  }
  const ctxOfHead = (id) => { const h = state.heads.find((x) => x.id === id); return (h && h.ctx) || 8192; };
  // 지금 대화를 요약해 바로 밑에 '이어지는 대화'를 만들고 그쪽으로 옮긴다. 원래 대화는 그대로 남는다.
  async function continueInChild(chat, why, text) {
    if (!chat || !chat.messages.length) return chat;
    if (chat.temp) { if (why === 'manual') flash('시크릿 대화는 이어지는 대화로 넘길 수 없습니다 (저장되지 않음)'); chat.next = null; return chat; }
    const cp = cpValid(chat, chat.messages) ? chat.compact : null;
    const r = await summarize(chat, text, chat.messages.slice(cp?.upto || 0), [chat.memory, cp?.text].filter(Boolean).join('\n\n'), '이어지는 대화를 준비하는 중…');
    if (r.aborted) return null;
    if (r.error) { flash('요약 실패 · ' + r.error); return chat; }
    const n = state.chats.filter((c) => c.parentId === chat.id).length;
    const child = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: `${chat.title.replace(/ · 이어서( \d+)?$/, '')} · 이어서${n ? ' ' + (n + 1) : ''}`, messages: [], section: chat.section, folder: chat.folder || null, created: Date.now(), parentId: chat.id, memory: r.text, memoryWhy: why || 'auto' };
    chat.next = null; chat.kidsClosed = false;
    const at = state.chats.indexOf(chat); state.chats.splice(at >= 0 ? at : 0, 0, child);
    state.current = child; persist(); renderAll();
    return child;
  }
  const sfx = (n) => { try { if (n && window.PolySfx) window.PolySfx.play(n); } catch { /* 소리 없이 */ } };
  async function submit(text, filesArg, imagesArg, assistantTask = false) {
    if ((!text.trim() && !state.images.length) || state.running) return;
    let chat = state.current;
    if (!state.editing && !assistantTask && !filesArg?.length && !imagesArg?.length && !state.images.length && !state.attach.length) {
      let notice;
      try { notice = window.PolyRecall.manage(chat, text); }
      catch { notice = '기억 저장소를 열 수 없습니다. 변경하지 않았습니다.'; }
      if (notice) { window.alert(notice); return; }
    }
    if (state.editing && state.editing.chat === chat) { /* 수정 재전송: 같은 대화에서 이어 간다 */ }
    else if (chat.next === 'compact' || chat.next === 'fork') {
      chat = await compactInPlace(chat, 'auto', text);
      if (!chat || chat !== state.current) {
        els.input.value = [text, els.input.value].filter(Boolean).join('\n');
        if (filesArg) state.attach.push(...filesArg);
        renderAttach(); autosize(); renderCtx();
        return;
      }
    }
    const files = filesArg || takeAttachments();
    const images = imagesArg || await takeImages();
    const mentioned = await attachMentions(text);
    mentioned.forEach((f) => { if (!files.some((x) => x.name === f.name)) files.push(f); });
    if (!text.trim()) text = images.some((x) => x.video) ? '이 영상을 봐 줘.' : '이 이미지를 봐 줘.';
    const vids = [...new Set(images.filter((x) => x.video).map((x) => x.video))];
    if (vids.length) { const fr = images.filter((x) => x.video); const times = fr.map((x) => (/\(([\d.]+)초\)/.exec(x.name || '') || [])[1]).filter(Boolean); text = text.trim() + `\n\n(첨부 영상 ${vids.join(', ')}: 처음부터 끝까지 뽑은 장면 ${fr.length}장, 시간순${times.length ? ' — 각 장면의 시각: ' + times.map((t) => t + '초').join(', ') : ''}. 장면 사이에 일어난 일은 사진으로 보이지 않으니 추측하지 말고, 보이는 것만 시각과 함께 말해 주세요)`; }
    const ed = state.editing && state.editing.chat === chat ? state.editing : null;
    if (ed) {
      // 뒤 대화는 버리지 않고 '갈래'로 남긴다(원래 흐름을 다시 볼 수 있게). 첨부는 원래 것 + 새로 붙인 것.
      const later = chat.messages.length - ed.idx - 1;
      if (later > 0) forkChat(chat, chat.messages.length - 1, { silent: true, title: chat.title + ' (수정 전)' });
      chat.messages = chat.messages.slice(0, ed.idx);
      const f2 = [...(ed.m.files || []), ...files], i2 = [...(ed.m.images || []), ...images];
      chat.updated = Date.now(); chat.messages.push({ ...ed.m, content: text.trim(), edited: true, ...(f2.length ? { files: f2 } : {}), ...(i2.length ? { images: i2 } : {}) });
      const dr = ed.draft; endEdit(false); if (dr) { els.input.value = dr; autosize(); }
    } else { chat.updated = Date.now(); chat.messages.push({ role: 'user', created: Date.now(), content: text.trim(), ...(files.length ? { files } : {}), ...(images.length ? { images } : {}) }); }
    let autoT = null;
    if (chat.title === '새 대화') { chat.title = autoT = text.trim().slice(0, 28); if (!chat.temp) nameChat(chat, text, '', autoT); }
    renderTitle();
    await respond(chat, assistantTask);
    if (autoT && chat.title === autoT && !chat.temp) { const last = [...chat.messages].reverse().find((m) => m.role === 'assistant'); nameChat(chat, text, last ? last.content : '', autoT); } // 처음 시도가 안 됐으면(큰 모델이 바빴으면) 답이 끝난 뒤 다시
  }

  // 모델이 지은 이름으로 바꾼다(사용자가 그 사이에 이름을 바꿨으면 건드리지 않음)
  async function nameChat(chat, user, assistant, fallback) {
    try { const t = await window.poly.makeTitle({ user, assistant }); if (t && chat.title === fallback) { chat.title = t; persist(); renderList(); if (state.current === chat) renderTitle(); } } catch { /* 앞쪽 글자 이름 유지 */ }
  }
  // Answers the conversation as it stands (last message is the user's). Used by submit and by "다시 생성".
  async function respond(chat, assistantTask = false) {
    const sending = buildSending(chat.messages, chat);
    try {
      const prior = window.PolyRecall.context(chat, state.chats, chat.messages.at(-1).content);
      if (prior) sending.unshift({role:'user', content:prior}, {role:'assistant', content:'현재 요청을 우선하겠습니다.'});
    } catch { flash('이전 기억을 불러오지 못했습니다.'); }
    const draft = { role: 'assistant', content: '', head: state.head };
    els.empty.style.display = 'none';
    renderList();
    renderMessages(false);
    const el = messageEl({ ...draft, content: '' }, true);
    els.messages.appendChild(el);
    const body = el.querySelector('.body');
    startThinking(el, '생각하는 중…');
    const stepsEl = document.createElement('div'); stepsEl.className = 'steps live'; stepsEl.hidden = true; body.insertAdjacentElement('beforebegin', stepsEl);
    const stepsList = liveStepsBox(stepsEl);
    state.streamChat = chat;
    state.stream = { text: '', body, el, thinking: true, steps: stepsList, stepsRoot: stepsEl, stepLog: [], jobLog: [], stepTimes: [], progress: [], t0: Date.now() };
    setGhost(''); ghostGen++;
    setRunning(true); sfx('send');
    if(chat===state.current)window.PolyVoiceMode?.syncTurn?.();
    scrollToEnd(true);

    const lastU = [...chat.messages].reverse().find((x) => x.role === 'user');
    const lastVideo = (() => { for (const x of [...chat.messages].reverse().slice(0, 12)) { const v = x.role === 'assistant' && x.meta && x.meta.video; if (v && v.file && v.kind !== 'audio') return { file: v.file, kind: v.kind || 'video', raw: v.raw, scenes: v.scenes, music: v.music, duration: v.duration }; } return null; })();
    const lastMusic = (() => { for (const x of [...chat.messages].reverse().slice(0, 16)) { const f = x.role === 'assistant' && x.meta && ((x.meta.music && x.meta.music.file) || (x.meta.video && x.meta.video.kind === 'audio' && x.meta.video.file)); if (f) return f; } return null; })();
    const previousMedia = !lastU?.images?.length && /시작|진행|ㄱㄱ|알아서|해줘|만들|계속|짜리|영상|릴스|그래|응/.test(lastU?.content||'')
      ? chat.messages.filter(m=>m.role==='user').slice(-6,-1).reverse().find(m=>m.images?.length && /영상|릴스|비디오/.test(m.content))?.images?.filter(im=>!im.frame||im.videoPath)
      : undefined;
    const res = await window.poly.send({ previousMedia, lastVideo: lastVideo && lastMusic && !lastVideo.music ? { ...lastVideo, music: lastMusic } : lastVideo, pdfPaths: (lastU?.files || []).map(f => pdfSources.get(f) ?? null), incognito: !!chat.temp, headId: assistantTask ? 'jade' : state.head, messages: sending, folder: chat.folder || null, effort: state.effort, quality: pref.get('poly.qualityAsk', true) === false ? 'normal' : state.quality, qualityAsk: pref.get('poly.qualityAsk', true) !== false, web: webOn(), agentMode: state.agentMode, images: lastU && lastU.images ? lastU.images : undefined, voice: !!(window.PolyVoiceMode && window.PolyVoiceMode.isOpen()) }).catch(e => ({error:e.message}));
    body.classList.remove('cursor');
    const totalSeconds = (Date.now() - state.stream.t0) / 1000;
    if (res.meta) res.meta.totalSeconds = totalSeconds;
    if (res.steps?.length && res.steps.length === state.stream.stepTimes.length) {
      res.steps.forEach((step, i) => { step.elapsed = state.stream.stepTimes[i]; });
    }
    const partial = state.stream.text; const jl = state.stream.jobLog || []; state.lastJob = { log: jl, t0: state.stream.t0, end: Date.now() };
    state.stream = null; state.streamChat = null;
    setRunning(false); sfx(res.error ? 'err' : res.aborted ? '' : 'done');

    if (res.error) {
      chat.messages.push({ role: 'assistant', head: draft.head, content: partial, error: res.error });
    } else if (res.aborted) {
      // Keep the question on screen; only the answer is missing (or cut off).
      chat.messages.push({ role: 'assistant', head: draft.head, content: partial, aborted: true });
    } else {
      chat.updated = Date.now(); chat.messages.push({ role: 'assistant', created: Date.now(), head: res.meta.head, via: draft.head, content: res.text, meta: res.meta, ...(res.images && res.images.length ? { images: res.images } : {}), ...(res.steps && res.steps.length ? { steps: res.steps } : (jl.length ? { steps: jl.map((x) => ({ kind: 'ok', text: x.text, elapsed:(x.t-state.lastJob.t0)/1000 })) } : {})) });
      const used = (res.meta.promptTokens || 0) + (res.meta.completionTokens || 0); const max = res.meta.contextLimit || ctxOfHead(res.meta.head);
      if (chat.compact) chat.compact.fresh = false;
      if (used) chat.next = null;
      if (used && used > (max>=20480 ? 0.72 : COMPACT_AT) * max) chat.next = 'compact';
    }
    window.PolyRecall.record(chat);
    if(chat===state.current)window.PolyVoiceMode?.syncTurn?.();
    persist();
    renderAll();
    scheduleWarm();
    if (!res.error && !res.aborted && !state.interrupt && !state.queue.length) refreshGhost(); else setGhost('');

    // What to do next: a message typed with Enter while this one was running replaces the rest of this turn;
    // otherwise send the next queued message. After an error, hand the queued text back so nothing is lost.
    if (state.interrupt) {
      const next = state.interrupt; state.interrupt = null;
      intervention.schedule(chat,next,submit);
    } else if (res.error && state.queue.length) {
      els.input.value = state.queue.map((q) => q.text).join('\n\n');
      state.queue.forEach((q) => q.files.forEach((f) => state.attach.push(f)));
      state.queue = [];
      renderQueue(); renderAttach(); autosize(); renderCtx();
    } else if (state.queue.length) {
      const next = state.queue.shift();
      renderQueue();
      intervention.schedule(chat,next,submit);
    }
  }

  els.composer.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.summary) state.summary.cancelled = true;
    if (state.running) return window.poly.abort();
    const t = els.input.value;
    els.input.value = '';
    autosize();
    submit(t);
  });
  els.input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.editing) { e.preventDefault(); endEdit(true); } });
  els.input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    const text = els.input.value;
    if (state.running && state.streamChat && state.streamChat !== state.current) return; // 다른 대화를 보는 중엔 보내지 않는다
    if (state.summary) { flash('요약 중입니다. 입력한 내용은 그대로 유지됩니다.'); return; }
    if (!state.running) { els.composer.requestSubmit(); return; }
    if (!text.trim()) return;
    const files = takeAttachments();
    els.input.value = '';
    autosize(); renderCtx();
    if (e.ctrlKey || e.metaKey) { state.queue.push({ text: text.trim(), files }); renderQueue(); return; }
    // 12-06: 에이전트가 작업 중이면 멈추지 않고 지시를 끼워 넣는다(다음 단계부터 반영).
    if (state.stream && state.stream.agent && !files.length) {
      window.poly.agentSteer(text.trim()).then((ok) => {
        if (ok) { // 12-14 끼워 넣은 말도 평소 대화처럼 내 말풍선으로 보여 준다(작업 상자 안 글줄이 아니라)
          try { const ch = state.current; if (ch && state.stream && state.stream.el) { const um = { role: 'user', content: text.trim() }; ch.messages.push(um); state.stream.el.insertAdjacentElement('beforebegin', messageEl(um, false)); scrollToEnd(true); persist && persist(); } } catch { addStep({ kind: 'ok', text: '지시 전달됨: ' + text.trim().slice(0, 80) }); } }
        else interruptWith(text.trim(), files);
      });
      return;
    }
    // Enter while answering: stop and redo with the new message (a second Enter just adds to the pending message).
    interruptWith(text.trim(), files);
  });
  function autosize() { els.input.style.height = 'auto'; els.input.style.height = Math.min(els.input.scrollHeight, 200) + 'px'; els.input.paintMentions?.(); }
  els.input.addEventListener('input', () => { autosize(); renderCtx(); });

  // 12-07 저장 공통: 다운로드\PolyChrome 에 새 이름으로. 알림을 누르면 탐색기에서 보여 준다
  async function saveOut(name, data, what) {
    const r = await window.poly.saveLocal(name, data);
    if (!r || r.error) { flash(`${what} 저장하지 못했습니다: ${(r && r.error) || ''}`); return null; }
    savedToast(`${what} 저장했습니다: 다운로드\\PolyChrome\\${r.path.split(/[\\/]/).pop()}`, r.path); return r.path;
  }
  function savedToast(text, p) {
    const c = document.createElement('button'); c.type = 'button'; c.className = 'achip saved'; c.textContent = text + '  ·  폴더 열기';
    c.addEventListener('click', () => { window.poly.showSaved(p); c.remove(); if (!els.chipsRow.children.length) els.chipsRow.hidden = true; });
    els.chipsRow.hidden = false; els.chipsRow.appendChild(c);
    setTimeout(() => { c.remove(); if (!els.chipsRow.children.length) els.chipsRow.hidden = true; }, 6000);
  }
  const LANG_EXT = { js: 'js', javascript: 'js', ts: 'ts', typescript: 'ts', py: 'py', python: 'py', cs: 'cs', csharp: 'cs', 'c#': 'cs', cpp: 'cpp', 'c++': 'cpp', c: 'c', h: 'h', html: 'html', css: 'css', json: 'json', md: 'md', markdown: 'md', sh: 'sh', bash: 'sh', ps1: 'ps1', powershell: 'ps1', sql: 'sql', yaml: 'yml', yml: 'yml', xml: 'xml', java: 'java', go: 'go', rs: 'rs', rust: 'rs', hlsl: 'hlsl', shader: 'shader', lua: 'lua', txt: 'txt' };
  /* ---------- 12-08 붙여넣기 호환: 복사할 때 HTML(노션·워드·메일·구글 문서용)과 일반 글(마크다운)을 함께 담는다 ---------- */
  function cleanForPaste(root) {
    root.querySelectorAll('.katex').forEach(node => {
      const src = node.querySelector('annotation')?.textContent;
      if (src) node.replaceWith(document.createTextNode('$' + src + '$'));
    });
    root.querySelectorAll('.tbl-bar, .cb-acts').forEach((n) => n.remove());
    root.querySelectorAll('.codeblock').forEach((cb) => {
      const lang = ((cb.querySelector('.bar > span') || {}).textContent || '').trim().toLowerCase();
      const pre = document.createElement('pre'); const code = document.createElement('code');
      if (lang && lang !== 'code') code.className = 'language-' + lang;
      code.textContent = cb.querySelector('code') ? cb.querySelector('code').textContent : '';
      pre.appendChild(code); cb.replaceWith(pre);
    });
    root.querySelectorAll('.tblwrap').forEach((w) => { const t = w.querySelector('table'); if (t) w.replaceWith(t); else w.remove(); });
    root.querySelectorAll('.tbl').forEach((w) => { const t = w.querySelector('table'); if (t) w.replaceWith(t); });
    root.querySelectorAll('span.link[data-url]').forEach((s) => { const a = document.createElement('a'); a.href = s.dataset.url; a.textContent = s.textContent; s.replaceWith(a); });
    root.querySelectorAll('*').forEach((n) => { if (!(n.tagName === 'CODE' && /^language-/.test(n.className))) n.removeAttribute('class'); n.removeAttribute('style'); n.removeAttribute('data-url'); n.removeAttribute('title'); });
    return root.innerHTML;
  }
  const tableRows = (t) => [...t.rows].map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
  const tableTSV = (t) => tableRows(t).map((r) => r.join('\t')).join('\n');
  const tableMD = (t) => { const rows = tableRows(t).map((r) => '| ' + r.map((c) => c.replace(/\|/g, '\\|')).join(' | ') + ' |'); if (rows.length) rows.splice(1, 0, '|' + ' --- |'.repeat(t.rows[0].cells.length)); return rows.join('\n'); };
  async function writeClip(html, text) {
    try {
      if (html && window.ClipboardItem) { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); return true; }
      await navigator.clipboard.writeText(text); return true;
    } catch { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
  }
  els.messages.addEventListener('copy', (e) => {
    const sel = window.getSelection(); if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const r = sel.getRangeAt(0); const anc = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
    if (!anc || !els.messages.contains(anc) || anc.closest('pre, textarea, input')) return;
    const box = document.createElement('div'); box.appendChild(r.cloneContents());
    e.clipboardData.setData('text/html', cleanForPaste(box)); e.clipboardData.setData('text/plain', sel.toString()); e.preventDefault();
  });
  els.messages.addEventListener('click', (e) => {
    const tc = e.target.closest('.tbl-copy, .tbl-md');
    if (tc) {
      const t = tc.closest('.tblwrap').querySelector('table'); const md = tc.classList.contains('tbl-md'); const old = tc.textContent;
      const box = document.createElement('div'); box.appendChild(t.cloneNode(true));
      writeClip(md ? '' : cleanForPaste(box), md ? tableMD(t) : tableTSV(t)).then((ok) => { tc.textContent = ok ? '복사됨' : '실패'; setTimeout(() => { tc.textContent = old; }, 1200); });
      return;
    }
    const sv = e.target.closest('.cb-save');
    if (sv) { const cb = sv.closest('.codeblock'); const lang = (cb.querySelector('.bar > span').textContent || '').trim().toLowerCase(); const code = cb.querySelector('code').textContent; saveOut('code.' + (LANG_EXT[lang] || 'txt'), code.endsWith('\n') ? code : code + '\n', '코드를'); return; }
    const btn = e.target.closest('.copy');
    if (!btn) return;
    const code = btn.closest('.codeblock').querySelector('code').textContent;
    navigator.clipboard.writeText(code).then(() => { btn.textContent = '✓';
      btn.setAttribute('aria-label', '복사됨');
      clearTimeout(btn.copyTimer);
      btn.copyTimer = setTimeout(() => {
        btn.textContent = '복사';
        btn.removeAttribute('aria-label');
      }, 1200); }, () => actionNotice('복사 실패', false));
  });
  /* ---------- answer actions: copy / regenerate / feedback ---------- */
  // Small toast above the composer for quick confirmations ("복사됨", "피드백 고마워요").
  // Shown as a small bubble just above the button that was clicked (falls back to the chat area's centre).
  // Short confirmation shown inline right after the action buttons of that answer (moves with the message, never overlaps text).
  function toast(text, anchor) {
    const foot = anchor && anchor.closest('.msg-foot');
    if (!foot) return actionNotice(text, text === '복사됨');
    let t = foot.querySelector('.foot-msg');
    if (!t) { t = document.createElement('span'); t.className = 'foot-msg'; t.setAttribute('role', 'status'); foot.appendChild(t); }
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 1600);
  }
  function flashBtn(btn, ok) {
    if (btn.classList.contains('done')) return;
    const orig = btn.innerHTML, title = btn.title;
    btn.classList.add('done');
    btn.innerHTML = ok ? icon('check') : icon('x');
    btn.title = ok ? '복사됨' : '복사하지 못했습니다';
    toast(ok ? '복사됨' : '복사하지 못했습니다', btn);
    setTimeout(() => { btn.classList.remove('done'); btn.innerHTML = orig; btn.title = title; }, 1400);
  }
  const FB_REASONS = {
    up: ['정확해요', '도움이 됐어요', '이해하기 쉬워요', '빨라요'],
    down: ['틀린 답', '엉뚱한 답', '너무 길어요', '느려요'],
  };
  // Inline panel under the answer after 👍/👎: optional reasons + comment, saved with the feedback.
  function openFeedbackPanel(wrap, m, idx) {
    wrap.querySelector('.fb-panel')?.remove();
    const v = m.feedback;
    const panel = document.createElement('div');
    panel.className = `fb-panel ${v}`;
    panel.innerHTML = `<div class="fb-title">${v === 'up' ? '어떤 점이 좋았나요?' : '어떤 점이 아쉬웠나요?'} <small>(선택)</small></div>` +
      `<div class="fb-chips">${FB_REASONS[v].map((r) => `<button type="button" class="fb-chip" aria-pressed="false">${esc(r)}</button>`).join('')}</div>` +
      `<textarea class="fb-text" rows="1" placeholder="더 하고 싶은 말 (선택)" title="Enter 보내기 · Shift+Enter 줄바꿈"></textarea>` +
      `<div class="fb-btns"><button type="button" class="fb-close">닫기</button><button type="button" class="fb-send">보내기</button></div>`;
    wrap.appendChild(panel);
    panel.addEventListener('click', (e) => {
      const chip = e.target.closest('.fb-chip');
      if (chip) { chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true')); return; }
      if (e.target.closest('.fb-close')) { panel.remove(); return; }
      if (e.target.closest('.fb-send')) {
        const reasons = [...panel.querySelectorAll('.fb-chip[aria-pressed="true"]')].map((c) => c.textContent);
        const comment = panel.querySelector('.fb-text').value.trim();
        m.feedbackReasons = reasons; if (comment) m.feedbackComment = comment; else delete m.feedbackComment;
        persist();
        if (!state.current.temp) try { window.poly.saveFeedback({ chatId: state.current.id, index: idx, head: m.head || null, tier: (m.meta && m.meta.tier) || null, feedback: v, reasons, comment: comment || null }); } catch { /* best effort */ }
        const anchor = wrap.querySelector(v === 'up' ? '.act-up' : '.act-down');
        panel.remove();
        toast('피드백 고마워요', anchor);
      }
    });
    // Comment box grows with its content (no drag handle); Enter sends, Shift+Enter adds a line.
    const ta = panel.querySelector('.fb-text');
    const grow = () => {
      ta.style.height = 'auto';
      const h = ta.scrollHeight + 2; // + top/bottom border (border-box), so one line never shows a scrollbar
      ta.style.height = Math.min(h, 160) + 'px';
      ta.style.overflowY = h > 160 ? 'auto' : 'hidden';
    };
    ta.addEventListener('input', grow);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); panel.querySelector('.fb-send').click(); }
      else if (e.key === 'Escape') panel.remove();
    });
    grow();
    ta.focus({ preventScroll: true });
    // Keep the panel fully visible above the composer so the ↓ button does not sit on top of it.
    if (wrap === els.messages.querySelector('.msg:last-of-type') || !wrap.nextElementSibling) scrollToEnd(true);
    else panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  async function regenerate(idx, btn) {
    const chat = state.current;
    if (!chat || state.running) return;
    const msgs = chat.messages;
    if (!msgs[idx] || msgs[idx].role !== 'assistant') return;
    let u = idx - 1;
    while (u >= 0 && msgs[u].role !== 'user') u--;
    if (u < 0) return;
    // 뒤에 대화가 있으면 OS 팝업 대신 버튼을 한 번 더 누르게 한다(4초 안에).
    if (msgs.length > idx + 1 && btn && !btn.classList.contains('armed')) {
      const old = btn.title;
      btn.classList.add('armed'); btn.title = '한 번 더 누르면 이 답변 뒤의 대화를 지우고 다시 만듭니다';
      clearTimeout(btn._disarm); btn._disarm = setTimeout(() => { btn.classList.remove('armed'); btn.title = old; }, 4000);
      return;
    }
    if (btn) { clearTimeout(btn._disarm); btn.classList.remove('armed'); }
    chat.messages = msgs.slice(0, u + 1);
    persist();
    await respond(chat);
  }
  els.messages.addEventListener('click', (e) => {
    const b = e.target.closest('.msg-foot .icon-btn');
    if (!b || b.disabled || !state.current) return;
    if (e.detail > 0) b.blur(); // mouse click: no lingering focus box
    const wrap = b.closest('.msg');
    const idx = Number(wrap.dataset.idx);
    const m = state.current.messages[idx];
    if (!m) return;
    if (b.classList.contains('act-copy')) {
      const box = document.createElement('div'); box.innerHTML = m.role === 'user' ? '' : renderMarkdown(m.content || '');
      writeClip(m.role === 'user' ? '' : cleanForPaste(box), m.content || '').then((ok) => flashBtn(b, ok));
    } else if (b.classList.contains('act-regen')) {
      regenerate(idx, b);
    } else if (b.classList.contains('act-edit')) {
      editUserMessage(idx);
    } else if (b.classList.contains('act-fork')) {
      forkChat(state.current, idx);
    } else {
      const v = b.classList.contains('act-up') ? 'up' : 'down';
      m.feedback = m.feedback === v ? undefined : v; // same button again = take it back
      if (m.feedback === undefined) delete m.feedback;
      wrap.querySelector('.act-up').setAttribute('aria-pressed', String(m.feedback === 'up'));
      wrap.querySelector('.act-down').setAttribute('aria-pressed', String(m.feedback === 'down'));
      if (!m.feedback) { delete m.feedbackReasons; delete m.feedbackComment; }
      persist();
      try {
        if (!state.current.temp) window.poly.saveFeedback({ chatId: state.current.id, index: idx, head: m.head || null, tier: (m.meta && m.meta.tier) || null, feedback: m.feedback || 'none' });
      } catch { /* logging is best effort */ }
      if (m.feedback) openFeedbackPanel(wrap, m, idx);
      else { wrap.querySelector('.fb-panel')?.remove(); toast('피드백을 취소했습니다', b); }
    }
  });
  els.newChat.addEventListener('click', () => { if (!state.running) newChat(state.current && state.current.folder ? state.current.folder : null); });
  els.folder.addEventListener('click', async () => {
    if (state.running) return;
    const f = await window.poly.pickFolder();
    if (f) { state.current.section = 'general'; state.current.folder = f; addProject(f); persist(); renderAll(); }
  });
  els.folder.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (state.running || !state.current.folder) return;
    state.current.folder = null;
    persist();
    renderAll();
  });

  // 12-07 빈 화면 추천: 30개 모음에서 일반 · 코딩 · 게임 한 개씩 무작위로 뽑는다(suggest.js). 빈 화면이 새로 보일 때마다 다시 뽑는다.
  let suggFor = null;
  function renderSuggestions(force) {
    const key = state.current ? state.current.id : '';
    if (!force && suggFor === key && els.sugg.children.length) return;
    suggFor = key; els.sugg.innerHTML = '';
    window.PolySuggest.pickThree().forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      const glyph = /unity|3d|게임|모델링/i.test(t) ? 'cube'
        : /코드|스크립트|파이썬|개발|웹|html|python/i.test(t) ? 'code'
        : /독서|책|요약|읽기|공부/i.test(t) ? 'book' : 'edit';
      const shapes = {
        cube: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>',
        code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>'
      };
      b.innerHTML = shapes[glyph] ? '<svg aria-hidden="true" viewBox="0 0 24 24">' + shapes[glyph] + '</svg>' : icon(glyph);
      b.append(document.createTextNode(t));
      b.insertAdjacentHTML('beforeend', '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19 19 5M6 5h13v13"/></svg>');
      b.addEventListener('click', () => { els.input.value = t; autosize(); els.input.focus(); });
      els.sugg.appendChild(b);
    });
  }
  renderSuggestions(true);


  /* ===================== 12-06 추가 기능 ===================== */
  // ---- (1) 보낸 메시지 수정 후 다시 보내기 ----
  // 12-15 수정: 말풍선 안에서 고치지 않고 글을 아래 입력창으로 내려 거기서 고친다. 첨부(파일·사진·영상)는 그대로 유지되고, 보내면 그 자리부터 다시 답한다.
  function endEdit(restore = true) {
    const ed = state.editing; if (!ed) return; state.editing = null;
    if (ed.chip) ed.chip.remove(); if (!els.chipsRow.children.length) els.chipsRow.hidden = true;
    const w = els.messages.querySelector(`.msg[data-idx="${ed.idx}"]`); if (w) w.classList.remove('editing');
    if (restore) { els.input.value = ed.draft || ''; autosize(); }
  }
  function editUserMessage(idx) {
    const chat = state.current; if (!chat || state.running) return;
    const m = chat.messages[idx]; if (!m || m.role !== 'user') return;
    endEdit(false);
    const draft = state.editing ? '' : els.input.value;
    const n = (m.files || []).length + (m.images || []).length;
    const chip = document.createElement('span'); chip.className = 'achip edit-chip';
    chip.innerHTML = '<span>메시지 수정 중' + (n ? ' · 첨부 ' + n + '개 유지' : '') + '</span><button type="button" aria-label="수정 취소" title="수정 취소">×</button>';
    chip.querySelector('button').onclick = () => endEdit(true);
    els.chipsRow.hidden = false; els.chipsRow.prepend(chip);
    state.editing = { chat, idx, m, chip, draft };
    const w = els.messages.querySelector(`.msg[data-idx="${idx}"]`); if (w) w.classList.add('editing');
    els.input.value = m.content; autosize(); els.input.focus(); els.input.setSelectionRange(els.input.value.length, els.input.value.length);
  }

  // ---- (2) 대화 갈래(포크): idx 까지의 대화를 복사한 새 대화 ----
  function forkChat(chat, idx, { silent = false, title } = {}) {
    if (chat && chat.temp) { if (!silent) flash('시크릿 대화는 갈래를 만들 수 없습니다 (저장되지 않음)'); return; }
    const copy = JSON.parse(JSON.stringify(chat.messages.slice(0, idx + 1)));
    const c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: title || (chat.title + ' (갈래)'), messages: copy, section: chat.section, folder: chat.folder || null, created: Date.now(), forkOf: chat.id };
    const at = state.chats.indexOf(chat);
    state.chats.splice(at >= 0 ? at + 1 : 0, 0, c);
    if (!silent) { state.current = c; renderAll(); els.input.focus(); }
    persist();
    return c;
  }

  // ---- (3) 작업 목록 + 단계 묶음(접기) ----
  function liveStepsBox(stepsEl) {
    stepsEl.innerHTML = `<div class="steps-head" role="button" tabindex="0"><span class="chev">${icon('chev')}</span><span class="sh-t">작업 준비 중</span></div><div class="tasks" hidden></div><div class="steps-list"></div>`;
    const head = stepsEl.querySelector('.steps-head');
    const fold = () => stepsEl.classList.toggle('folded');
    head.addEventListener('click', fold);
    head.addEventListener('keydown', (e) => { if (e.key === 'Enter') fold(); });
    return stepsEl.querySelector('.steps-list');
  }
  function renderTasks(items) {
    if (!state.stream || !state.stream.stepsRoot) return;
    state.stream.agent = true; state.stream.tasks = items;
    const box = state.stream.stepsRoot.querySelector('.tasks');
    box.hidden = !items.length;
    box.innerHTML = items.map((t) => `<span class="task" data-s="${t.state}"><i></i>${esc(t.text)}</span>`).join('');
    updateStepsHead();
  }
  function updateStepsHead(step) {
    const s = state.stream; if (!s || !s.stepsRoot) return;
    if (step) s.stepNo = step;
    const now = (s.tasks || []).find((t) => t.state === 'run');
    const done = (s.tasks || []).filter((t) => t.state === 'ok').length;
    const t = s.stepsRoot.querySelector('.sh-t');
    t.textContent = (now ? '진행 중: ' + now.text : '작업 중') + (s.tasks && s.tasks.length ? ` · ${done}/${s.tasks.length} 완료` : '') + (s.stepNo ? ` · 생각 ${s.stepNo.n}회차` : '');
  }

  // ---- (4) 이미지 입력 ----
  state.images = [];
  const MAX_IMAGES = 10;
  const frameOptions = [6, 8, 12, 16, 24];
  const videoFrameCount = () => { const n = Number(pref.get('poly.videoFrames', '12')); return frameOptions.includes(n) ? n : 12; }; // 12-12 설정에서 고르는 영상 장면 수(많을수록 정확하고 느림)
  const IMG_BUDGET = () => 9000, IMG_MAX_TOK = 1600, IMG_MIN_TOK = 256;
  const tokOf = (w, h) => Math.ceil(w / 32) * Math.ceil(h / 32);
  function resizeUrl(url, maxTok) {
    return new Promise((resolve) => {
      const img = new Image(); img.onerror = () => resolve({ url, tok: 1200 });
      img.onload = () => {
        const t = tokOf(img.width, img.height); if (t <= maxTok) return resolve({ url, tok: t });
        const k = Math.sqrt(maxTok / t); const cv = document.createElement('canvas'); cv.width = Math.max(32, Math.floor(img.width * k)); cv.height = Math.max(32, Math.floor(img.height * k));
        const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, cv.width, cv.height);
        resolve({ url: cv.toDataURL('image/jpeg', 0.88), tok: tokOf(cv.width, cv.height) });
      };
      img.src = url;
    });
  }
  const isImg = (f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name || '');
  const isVid = (f) => /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name || '');
  function addAny(files) {
    const all = Array.from(files || []);
    const im = all.filter(isImg), vd = all.filter((f) => !isImg(f) && isVid(f)), tx = all.filter((f) => !isImg(f) && !isVid(f));
    return Promise.all([im.length ? addImages(im) : null, ...vd.map(addVideo), tx.length ? addFiles(tx) : null]);
  }
  // 영상: 모델이 영상을 직접 받지 못하므로(llama.cpp) 고르게 장면 8장을 뽑아 시간순 사진으로 보낸다.
  function videoFrames(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = url;
      const done = (e, r) => { URL.revokeObjectURL(url); e ? reject(e) : resolve(r); };
      v.onerror = () => done(new Error('재생할 수 없는 영상 형식입니다'));
      v.onloadedmetadata = async () => {
        const d = v.duration; if (!isFinite(d) || d <= 0) return done(new Error('영상 길이를 알 수 없습니다'));
        const k = Math.min(1, 768 / Math.max(v.videoWidth, v.videoHeight));
        const cv = document.createElement('canvas'); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
        const out = [];
        const track = Array.from(v.textTracks).find(x=>['captions','subtitles'].includes(x.kind));
        if (track) track.mode = 'hidden';
        const N = videoFrameCount(), CAND = 3; const sm = document.createElement('canvas'); sm.width = 32; sm.height = 32; const sg = sm.getContext('2d', { willReadFrequently: true });
        const grab = async (t) => { await new Promise((r, j) => { v.onseeked = r; v.onerror = () => j(new Error('장면을 읽지 못했습니다')); v.currentTime = Math.min(Math.max(0, t), Math.max(0, d - 0.05)); }); sg.drawImage(v, 0, 0, 32, 32); return sg.getImageData(0, 0, 32, 32).data; };
        const diff = (a, b) => { if (!a || !b) return 1e9; let x = 0; for (let i = 0; i < a.length; i += 4) x += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return x; };
        try {
          let prev = null, prior = null;
          const samples = [], fallback = [];
          for (let i = 0; i < N; i++) {
            let best = null;
            for (let c = 0; c < CAND; c++) {
              const t = d * (i + (c + 0.5) / CAND) / N; const px = await grab(t); const sc = diff(prev, px);
              const signature = [];
              for (let j=0;j<px.length;j+=4) signature.push((px[j]*0.299+px[j+1]*0.587+px[j+2]*0.114)/255);
              samples.push({t:Math.round(v.currentTime*1000),score:prior?diff(prior,px)/(1024*765):0,signature});
              prior=px;
              if (!best || sc > best.sc) best = { index:samples.length-1, sc, px };
            }
            fallback.push(best.index); prev = best.px;
          }
          let selected = fallback;
          try {
            const picks = await window.poly.selectVideoFrames({samples,limit:N});
            // Keep temporal coverage for motion within slow scenes.
            if (picks.length && (picks.length>=N || samples.every(s=>s.score<0.003))) selected=picks;
          } catch { /* retain the original sampler */ }
          for (const idx of selected) {
            await grab(samples[idx].t/1000);
            cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
            out.push({t:v.currentTime,url:cv.toDataURL('image/jpeg',0.8)});
          }
        } catch (e) { return done(e); }
        const captions=Array.from(track?.cues||[],c=>({start:c.startTime*1000,end:c.endTime*1000,text:c.text||''}));
        done(null, { duration: d, frames: out, captions });
      };
    });
  }
  async function addVideo(f, pathOverride) {
    if (state.images.filter((x) => x.video).length >= 6) { flash('영상은 한 번에 6개까지 첨부할 수 있습니다'); return; }
    if (f.size > 500 * 1024 * 1024) { flash(`${f.name}: 너무 큽니다 (500MB 이하)`); return; }
    try {
      const r = await videoFrames(f); const entry = { name: f.name, video: true, vpath: pathOverride || (window.poly.pathForFile ? window.poly.pathForFile(f) : '') || '', duration: r.duration, url: r.frames[0].url, frames: r.frames, audioState: 'run' };
      state.images.push(entry);
      if (r.duration > 300) flash('긴 영상이라 소리를 읽는 데 시간이 걸릴 수 있어요. 질문을 쓰는 동안 뒤에서 읽고, 보낼 때 끝나 있지 않으면 기다립니다');
      // 12-12 영상 소리: 장면을 뽑는 동안 사용자가 질문을 쓰므로, 소리 받아쓰기는 그 사이 뒤에서 한다(이 컴퓨터의 whisper, 밖으로 안 나감). 보낼 때 끝나 있지 않으면 기다린다.
      entry.audioP = (async () => {
        try {
          const p = pathOverride || (window.poly.pathForFile ? window.poly.pathForFile(f) : '');
          const res = await window.poly.videoAudio(p ? { path: p } : { bytes: await f.arrayBuffer(), name: f.name });
          entry.audio = audioBlockText(f.name, res || { error: '응답 없음' }); entry.audioState = res && res.text ? 'ok' : (res && res.error ? 'err' : 'none');
          if (r.captions.length || res?.segments?.length) {
            const links = await window.poly.videoTimeline({times:r.frames.map(fr=>fr.t),captions:r.captions,segments:res?.segments||[]}).catch(()=> '');
            if (links) entry.audio += '\n[장면별 시간 근거]\n'+links;
          }
          if (res && res.error) flash('영상 소리: ' + res.error);
        } catch (e) { entry.audio = audioBlockText(f.name, { error: e.message }); entry.audioState = 'err'; }
        renderImages();
      })();
    }
    catch (e) { flash(`${f.name}: ${e.message}`); return false; }
    renderImages();
    return true;
  }
  // 이전에 만든 그림(meta 없음)도 글에서 읽어 같은 모양으로 보여 준다
  // Share a Blob only while a chat or Space preview is using it.
  const mediaEntries = new Map();
  function showMissingMedia(host, file) {
    const box = host.closest('.vid-box, .sp-media');
    if (!box?.isConnected) return;
    const card = goneCard({kind:'media', sig:file}, false);
    if (box.classList.contains('sp-media')) {
      box.replaceChildren(card);
      box.closest('.sp-fig')?.querySelector('.sp-acts')?.remove();
    } else {
      box.nextElementSibling?.matches('.igi-act') && box.nextElementSibling.remove();
      box.replaceWith(card);
    }
  }
  async function checkMediaFiles() {
    const active = [...mediaEntries.values()].filter(entry => entry.file && entry.users.size);
    if (!active.length) return;
    const times = await window.poly.spaceTimes(active.map(entry => entry.file));
    for (const entry of active) {
      if (times[entry.file] !== null) continue;
      for (const el of entry.users) showMissingMedia(el, entry.file);
    }
  }
  window.addEventListener('focus', checkMediaFiles);
  setInterval(checkMediaFiles, 1500);
  const mediaObserver = new MutationObserver(records => {
    if (!records.some(r => Array.prototype.some.call(r.removedNodes, n => n.nodeType === 1))) return;
    for (const [key, entry] of mediaEntries) {
      for (const el of entry.users) if (!el.isConnected) entry.users.delete(el);
      if (entry.users.size || entry.waiting) continue;
      if (entry.url) URL.revokeObjectURL(entry.url);
      mediaEntries.delete(key);
    }
    if (!mediaEntries.size) mediaObserver.disconnect();
  });

  async function bindPreview(file, host, makeElement, modelType = '') {
    const key = modelType + ':' + file;
    let entry = mediaEntries.get(key);
    if (!entry) {
      entry = {users: new Set(), waiting: 0, file: modelType ? null : file};
      mediaEntries.set(key, entry);
      entry.ready = (async () => {
        const r = await (modelType ? window.poly.modelRead(file) : window.poly.videoRead(file));
        if (!r?.bytes) return false;
        entry.type = modelType || r.type;
        entry.url = URL.createObjectURL(new Blob([r.bytes], {type: entry.type}));
        return true;
      })().catch(() => false);
    }
    entry.waiting++;
    try {
      if (!await entry.ready || !host.isConnected) {
        if (host.isConnected && !modelType && (await window.poly.spaceTimes([file]))[file] === null) {
          showMissingMedia(host, file);
        }
        return false;
      }
      const el = makeElement(entry.type);
      el.src = entry.url;
      entry.users.add(el);
      if (entry.users.size === 1) mediaObserver.observe(document.body, {childList:true, subtree:true});
      return true;
    } finally {
      entry.waiting--;
      if (!entry.waiting && !entry.users.size) {
        if (entry.url) URL.revokeObjectURL(entry.url);
        mediaEntries.delete(key);
        if (!mediaEntries.size) mediaObserver.disconnect();
      }
    }
  }

  function chatPreview(file, box, label) {
    bindPreview(file, box, type => {
      const el = document.createElement(label ? 'audio' : /^image/.test(type) ? 'img' : /^audio/.test(type) ? 'audio' : 'video');
      if (el.tagName !== 'IMG') { el.controls = true; el.preload = 'metadata'; }
      box.appendChild(el);
      return el;
    }).then(ok => { if (!ok) { box.remove(); label?.remove(); } });
  }
  // 결과물(영상·시안·3D) 아래의 "..." 메뉴: 그림과 같은 모양. 큰 버튼을 늘어놓지 않는다.

  // 문서 미리보기: 파일을 만든 명세(JSON)를 같은 배치 규칙으로 화면에 그린다. 실제 파일과 거의 같지만 글꼴이나 줄바꿈은 프로그램마다 조금 다를 수 있다.
  function previewFrame(box) {
    const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
    const top = mk('div', 'pv-top'); const label = mk('span', 'pv-label'); const prev = mk('button', 'pv-nav'); const next = mk('button', 'pv-nav'); prev.type = next.type = 'button'; prev.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>'; next.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>'; prev.setAttribute('aria-label', '이전'); next.setAttribute('aria-label', '다음');
    const stage = mk('div', 'pv-stage'); const note = mk('div', 'pv-note', '미리보기입니다. 글꼴과 줄 나눔은 프로그램에 따라 조금 달라질 수 있어요.');
    top.append(prev, label, next); box.append(top, stage, note);
    return { mk, top, prev, next, label, stage, note };
  }

  function buildPdfPreview(box, doc) {
    const { prev, next, label, stage, note } = previewFrame(box);
    const zoom = document.createElement('button');
    zoom.type = 'button';
    zoom.className = 'pdf-page-zoom';
    zoom.setAttribute('aria-label', '현재 PDF 페이지 크게 보기');
    stage.classList.add('pdf-page-stage');
    stage.appendChild(zoom);
    note.textContent = '페이지를 누르면 크게 볼 수 있어요.';
    let task, render, page = 1, version = 0;
    const busy = () => {
      prev.disabled = next.disabled = zoom.disabled = true;
      label.textContent = '불러오는 중…';
    };
    busy();
    async function show(pdf, n) {
      const id = ++version;
      busy();
      try {
        const pg = await pdf.getPage(n);
        if (id !== version) return;
        const size = pg.getViewport({ scale: 1 });
        const viewport = pg.getViewport({ scale: 2000 / Math.max(size.width, size.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        render = pg.render({ canvasContext: canvas.getContext('2d'), viewport });
        await render.promise;
        if (id !== version) return;
        pg.cleanup();
        page = n;
        zoom.replaceChildren(canvas);
        zoom.disabled = false;
        zoom.onclick = () => openPdfDetail(doc, n);
        label.textContent = n + ' / ' + pdf.numPages + '쪽';
        prev.disabled = n === 1;
        next.disabled = n === pdf.numPages;
        prev.onclick = () => show(pdf, n - 1);
        next.onclick = () => show(pdf, n + 1);
      } catch (e) {
        if (id === version) fail();
      }
    }
    function fail() {
      observer.disconnect();
      task?.destroy();
      box.textContent = 'PDF 미리보기를 불러오지 못했어요. 위의 열기 버튼을 이용해 주세요.';
    }
    const observer = new IntersectionObserver(async ([entry]) => {
      const id = ++version;
      if (!entry.isIntersecting) {
        render?.cancel();
        task?.destroy();
        task = render = null;
        prev.onclick = next.onclick = zoom.onclick = null;
        zoom.replaceChildren();
        busy();
        if (!box.isConnected) observer.disconnect();
        return;
      }
      try {
        const [lib, result] = await Promise.all([loadPdf(), window.poly.pdfRead(doc.file)]);
        if (id !== version) return;
        if (!result?.data) return fail();
        task = lib.getDocument({ data: result.data, isEvalSupported: false });
        const pdf = await task.promise;
        if (id === version) await show(pdf, page);
      } catch (e) {
        if (id === version) fail();
      }
    }, { rootMargin: '400px' });
    observer.observe(box);
  }

  function buildDocPreview(box, spec) {
    const { mk, top, prev, next, label, stage, note } = previewFrame(box);
    const acc = /^[0-9a-f]{6}$/i.test(String(spec.color || '').replace('#', '')) ? '#' + String(spec.color).replace('#', '') : '#2F5D8A';
    let pages = []; let idx = 0; let sheetCharts = [];
    const px = (v) => v + 'px';
    const abs = (el, x, y, w, h, st) => { el.style.cssText += ';position:absolute;left:' + px(x) + ';top:' + px(y) + (w != null ? ';width:' + px(w) : '') + (h != null ? ';height:' + px(h) : '') + (st || ''); return el; };
    const fit = () => { const sl = stage.querySelector('.pv-slide-wrap'); if (!sl) return; const s = Math.min(1, stage.clientWidth / 960); sl.style.width = px(960 * s); sl.style.height = px(540 * s); sl.firstChild.style.transform = 'scale(' + s + ')'; };
    if (spec.type === 'pptx') {
      const sl = spec.slides || [];
      pages.push(() => { const c = mk('div', 'pv-slide'); c.style.background = acc; const t = abs(mk('div', 'pv-t', String(spec.title || '')), 65, 144, 828, 108, ';font-size:44px;font-weight:700;color:#fff;display:flex;align-items:flex-end'); abs(c, 0, 0, 0, 0); c.append(t, abs(mk('div'), 65, 256, 100, 3, ';background:#fff')); if (spec.subtitle) c.append(abs(mk('div', '', String(spec.subtitle)), 65, 274, 828, 72, ';font-size:22px;color:#E5ECF4')); return c; });
      sl.forEach((sd, n) => pages.push(() => { const c = mk('div', 'pv-slide'); c.style.background = '#fff'; c.append(abs(mk('div'), 0, 0, 16, 540, ';background:' + acc), abs(mk('div', '', String(sd.title || '')), 58, 36, 842, 72, ';font-size:32px;font-weight:700;color:#1F2937;display:flex;align-items:center'), abs(mk('div'), 61, 108, 72, 3, ';background:' + acc));
        const bl = (sd.bullets || []).map(String).filter((x) => x.trim()).slice(0, 7); const two = Array.isArray(sd.right_bullets) ? sd.right_bullets.map(String).filter((x) => x.trim()).slice(0, 6) : null;
        const hasPic = !!sd.image_url; const list = (arr, x, w, sz) => { const d = abs(mk('div'), x, 133, w, 360, ';font-size:' + sz + 'px;color:#1F2937;line-height:1.3'); arr.forEach((b) => { const p = mk('div', '', '•  ' + b); p.style.marginBottom = '14px'; d.append(p); }); return d; };
        if (Array.isArray(sd.table) && sd.table.length && Array.isArray(sd.table[0])) { const cols = Math.max(...sd.table.map((r) => r.length)); const t = mk('table'); t.style.cssText = 'position:absolute;left:61px;top:133px;width:835px;border-collapse:collapse;font-size:16px'; sd.table.forEach((r, i) => { const tr = mk('tr'); for (let j = 0; j < cols; j++) { const td = mk(i ? 'td' : 'th', '', r[j] == null ? '' : String(r[j])); td.style.cssText = 'padding:6px 10px;height:36px;background:' + (i === 0 ? acc : (i % 2 ? '#fff' : '#F3F4F6')) + ';color:' + (i === 0 ? '#fff' : '#1F2937') + ';font-weight:' + (i === 0 ? 700 : 400) + ';border:1px solid #fff'; tr.append(td); } t.append(tr); }); c.append(t); if (bl.length) c.append(abs(mk('div', '', bl.slice(0, 3).map((b) => '• ' + b).join('\n')), 61, 133 + 36 * sd.table.length + 22, 835, 100, ';font-size:18px;color:#4B5563;white-space:pre-line')); }
        else if (bl.length) { const sz = bl.length <= 4 ? 24 : 20; c.append(list(bl, 61, hasPic ? 454 : (two ? 403 : 835), sz)); if (two && two.length && !hasPic) c.append(list(two, 497, 403, sz)); }
        if (hasPic) { const im = mk('img'); im.src = sd.image_url; im.style.cssText = 'position:absolute;left:536px;top:144px;width:381px;border-radius:6px'; c.append(im); }
        c.append(abs(mk('div', '', String(n + 2)), 860, 500, 40, 24, ';font-size:12px;color:#4B5563;text-align:right')); return c; }));
    } else if (spec.type === 'docx') {
      pages.push(() => { const c = mk('div', 'pv-doc'); if (spec.title) c.append(mk('div', 'pv-dt', String(spec.title))); if (spec.subtitle) c.append(mk('div', 'pv-ds', String(spec.subtitle)));
        (spec.blocks || []).forEach((b) => { if (b.h1 != null) c.append(mk('h2', 'pv-h1', String(b.h1))); else if (b.h2 != null) c.append(mk('h3', 'pv-h2', String(b.h2))); else if (b.h3 != null) c.append(mk('h4', 'pv-h3', String(b.h3))); else if (b.p != null) c.append(mk('p', 'pv-p', String(b.p))); else if (b.bullets) { const u = mk('ul'); b.bullets.forEach((x) => u.append(mk('li', '', String(x)))); c.append(u); } else if (b.numbered) { const u = mk('ol'); b.numbered.forEach((x) => u.append(mk('li', '', String(x)))); c.append(u); } else if (Array.isArray(b.table)) { const t = mk('table', 'pv-tbl'); b.table.forEach((r, i) => { const tr = mk('tr'); r.forEach((v) => tr.append(mk(i ? 'td' : 'th', '', String(v == null ? '' : v)))); t.append(tr); }); c.append(t); } else if (b.pagebreak) c.append(mk('hr')); });
        return c; });
    } else if (spec.type === 'xlsx') {
      (spec.sheets || []).forEach((sh) => pages.push(() => { const rows = sh.rows || []; const val = (ref) => { const mm = /^([A-Z]+)(\d+)$/.exec(ref); if (!mm) return 0; const col = mm[1].split('').reduce((a2, ch) => a2 * 26 + ch.charCodeAt(0) - 64, 0) - 1; const v = (rows[Number(mm[2]) - 1] || [])[col]; return typeof v === 'number' ? v : (typeof v === 'string' && v.startsWith('=') ? calc(v) : Number(v) || 0); };
        const rng = (a1, b1) => { const A = /^([A-Z]+)(\d+)$/.exec(a1), B = /^([A-Z]+)(\d+)$/.exec(b1); if (!A || !B) return []; const cn = (s2) => s2.split('').reduce((a2, ch) => a2 * 26 + ch.charCodeAt(0) - 64, 0); const out = []; for (let r2 = Number(A[2]); r2 <= Number(B[2]); r2++) for (let c2 = cn(A[1]); c2 <= cn(B[1]); c2++) out.push(val(String.fromCharCode(64 + c2) + r2)); return out; };
        const calc = (f) => { const mm = /^=\s*(SUM|AVERAGE|MAX|MIN|COUNT)\(([A-Z]+\d+):([A-Z]+\d+)\)\s*$/i.exec(f); if (!mm) return null; const a2 = rng(mm[2].toUpperCase(), mm[3].toUpperCase()); const k = mm[1].toUpperCase(); return k === 'SUM' ? a2.reduce((x, y) => x + y, 0) : k === 'AVERAGE' ? (a2.length ? a2.reduce((x, y) => x + y, 0) / a2.length : 0) : k === 'MAX' ? Math.max(...a2) : k === 'MIN' ? Math.min(...a2) : a2.length; };
        const wrap = mk('div', 'pv-sheet'); const nm = mk('div', 'pv-sname', String(sh.name || '시트')); const t = mk('table', 'pv-xt'); rows.forEach((r, i) => { const tr = mk('tr'); r.forEach((v) => { let show = v; let num = typeof v === 'number'; if (typeof v === 'string' && v.startsWith('=')) { const cv = calc(v); if (cv != null) { show = cv; num = true; } } const td = mk(i ? 'td' : 'th', num ? 'n' : '', show == null ? '' : (num ? Number(show).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : String(show))); tr.append(td); }); t.append(tr); }); wrap.append(nm, t); if (sh.chart && rows.length >= 2 && rows[0].length >= 2) { const last = rows.length - (sh.total_row ? 1 : 0); const cats = []; for (let r2 = 2; r2 <= last; r2++) cats.push(String((rows[r2 - 1] || [])[0] == null ? '' : rows[r2 - 1][0])); const series = []; for (let c2 = 1; c2 < rows[0].length; c2++) { const vs = []; for (let r2 = 2; r2 <= last; r2++) vs.push(val(String.fromCharCode(65 + c2) + r2)); series.push({ name: String(rows[0][c2] == null ? '' : rows[0][c2]), vs }); }
          const W = 520, H = 230, L = 46, B = 34, T = 28, R = 10; const max = Math.max(1, ...series.flatMap((x) => x.vs)); const pal = ['#2F5D8A', '#C79B63', '#6B8E6B', '#A0526B', '#7C6BA8']; const ns = 'http://www.w3.org/2000/svg'; const sv = document.createElementNS(ns, 'svg'); sv.setAttribute('viewBox', '0 0 ' + W + ' ' + H); sv.setAttribute('class', 'pv-chart');
          const el = (n, at, tx) => { const e = document.createElementNS(ns, n); Object.entries(at).forEach(([k, v]) => e.setAttribute(k, v)); if (tx != null) e.textContent = tx; sv.append(e); return e; };
          if (sh.chart.title) el('text', { x: W / 2, y: 16, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: '#1F2937' }, String(sh.chart.title));
          const kind = String(sh.chart.type || 'bar').toLowerCase();
          if (kind === 'pie') { const vs = series[0].vs; const tot = vs.reduce((x, y) => x + y, 0) || 1; let ang = -Math.PI / 2; const cx = 150, cy = 130, rr = 80; vs.forEach((v, i) => { const a2 = v / tot * Math.PI * 2; const x1 = cx + rr * Math.cos(ang), y1 = cy + rr * Math.sin(ang); ang += a2; const x2 = cx + rr * Math.cos(ang), y2 = cy + rr * Math.sin(ang); el('path', { d: 'M' + cx + ' ' + cy + 'L' + x1 + ' ' + y1 + 'A' + rr + ' ' + rr + ' 0 ' + (a2 > Math.PI ? 1 : 0) + ' 1 ' + x2 + ' ' + y2 + 'Z', fill: pal[i % pal.length], stroke: '#fff' }); el('rect', { x: 290, y: 60 + i * 20, width: 10, height: 10, fill: pal[i % pal.length] }); el('text', { x: 306, y: 69 + i * 20, 'font-size': 12, fill: '#1F2937' }, cats[i] + ' ' + Math.round(v / tot * 100) + '%'); }); }
          else { const pw = W - L - R, ph = H - T - B; for (let g = 0; g <= 4; g++) { const yy = T + ph - ph * g / 4; el('line', { x1: L, x2: W - R, y1: yy, y2: yy, stroke: '#E5E7EB' }); el('text', { x: L - 6, y: yy + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#6B7280' }, Math.round(max * g / 4).toLocaleString('ko-KR')); }
            const gw = pw / Math.max(1, cats.length); cats.forEach((cn, i) => el('text', { x: L + gw * (i + 0.5), y: H - 14, 'text-anchor': 'middle', 'font-size': 11, fill: '#374151' }, cn));
            if (kind === 'line') series.forEach((se, si) => { const pts = se.vs.map((v, i) => (L + gw * (i + 0.5)) + ',' + (T + ph - ph * v / max)).join(' '); el('polyline', { points: pts, fill: 'none', stroke: pal[si % pal.length], 'stroke-width': 2 }); se.vs.forEach((v, i) => el('circle', { cx: L + gw * (i + 0.5), cy: T + ph - ph * v / max, r: 3, fill: pal[si % pal.length] })); });
            else { const bw = gw * 0.7 / series.length; series.forEach((se, si) => se.vs.forEach((v, i) => el('rect', { x: L + gw * i + gw * 0.15 + bw * si, y: T + ph - ph * v / max, width: bw, height: ph * v / max, fill: pal[si % pal.length] }))); }
            if (series.length > 1) series.forEach((se, si) => { el('rect', { x: L + si * 90, y: H - 6, width: 8, height: 8, fill: pal[si % pal.length] }); el('text', { x: L + si * 90 + 12, y: H + 2, 'font-size': 10, fill: '#374151' }, se.name); }); }
          wrap.append(sv); } return wrap; }));
    }
    if (!pages.length) { box.remove(); return; }
    const show = (i) => { idx = (i + pages.length) % pages.length; stage.textContent = ''; const el = pages[idx](); if (spec.type === 'pptx') { const w = mk('div', 'pv-slide-wrap'); el.style.width = '960px'; el.style.height = '540px'; w.append(el); stage.append(w); fit(); } else stage.append(el); label.textContent = spec.type === 'pptx' ? (idx + 1) + ' / ' + pages.length + ' 장' : spec.type === 'xlsx' ? (idx + 1) + ' / ' + pages.length + ' 시트' : '문서 미리보기'; prev.style.visibility = next.style.visibility = pages.length > 1 ? 'visible' : 'hidden'; top.style.display = pages.length > 1 ? '' : 'none'; };
    prev.addEventListener('click', () => show(idx - 1)); next.addEventListener('click', () => show(idx + 1)); show(0);
    if (window.ResizeObserver) new ResizeObserver(() => { if (spec.type === 'pptx') fit(); }).observe(stage);
  }
  // 릴스 편집기: 구간 목록에서 문구·내레이션·길이·속도·효과·전환을 직접 고치고, 순서를 바꾸고, 지우고, 다시 만든다
  function reelEditor(m) {
    const v = m.meta.video, wrap = document.createElement('div'); wrap.className = 'reel-ed';
    const panel = document.createElement('div'); panel.className = 'reel-panel'; panel.hidden = true; wrap.appendChild(panel);
    const EFF = [['none', '없음'], ['shake', '흔들림'], ['glitch', '글리치'], ['flash', '번쩍'], ['pulse', '박자 펄스'], ['leak', '빛 번짐'], ['rgbsplit', '색 번짐'], ['strobe', '깜빡임']];
    const TR = ['fade', 'fadeblack', 'fadewhite', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'slideup', 'circleopen', 'radial', 'pixelize', 'zoomin', 'smoothleft'];
    const draw = async () => {
      panel.innerHTML = ''; const rp = JSON.parse(JSON.stringify(v.reel)); const segs = rp.segs;
      const top = document.createElement('div'); top.className = 'reel-top'; panel.appendChild(top);
      const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
      const styleSel = mk('select', 'reel-in'); let styles = []; try { styles = (await window.poly.reelTemplates()).styles || []; } catch { /* 기본만 */ }
      for (const st of styles) { const o = mk('option', '', st.name + ' · ' + st.desc); o.value = st.name; if (st.name === rp.style) o.selected = true; styleSel.appendChild(o); }
      top.append(mk('span', 'muted', '스타일'), styleSel);
      const hookIn = mk('input', 'reel-in'); hookIn.value = rp.hook || ''; hookIn.placeholder = '첫 제목'; top.append(mk('span', 'muted', '제목'), hookIn);
      const list = mk('div', 'reel-list'); panel.appendChild(list);
      const row = (g, i) => {
        const r = mk('div', 'reel-row'); const n = (cls, ph, val, w) => { const e = mk('input', 'reel-in ' + cls); e.placeholder = ph; e.value = val; if (w) e.style.width = w; return e; };
        const text = n('', '문구', g.text || '', '110px'), say = n('', '내레이션', g.say || '', '1fr'); say.style.flex = '1'; say.style.minWidth = '120px';
        const from = n('', '시작', g.from.toFixed(1), '56px'), to = n('', '끝', g.to.toFixed(1), '56px'), spd = n('', '배속', String(g.speed), '48px');
        const eff = mk('select', 'reel-in'); EFF.forEach(([k, l]) => { const o = mk('option', '', l); o.value = k; if (k === g.effect) o.selected = true; eff.appendChild(o); });
        const tr = mk('select', 'reel-in'); TR.forEach((k) => { const o = mk('option', '', k); o.value = k; if (k === g.transition) o.selected = true; tr.appendChild(o); });
        const up = mk('button', 'icon-btn', '↑'), dn = mk('button', 'icon-btn', '↓'), del = mk('button', 'icon-btn', '삭제'); [up, dn, del].forEach((b) => { b.type = 'button'; });
        const sync = () => { g.text = text.value; g.say = say.value; g.from = Math.max(0, parseFloat(from.value) || 0); g.to = Math.max(g.from + 0.6, parseFloat(to.value) || g.from + 1.5); g.speed = Math.max(1, Math.min(3, parseFloat(spd.value) || 1)); g.effect = eff.value; g.transition = tr.value; };
        [text, say, from, to, spd, eff, tr].forEach((e) => e.addEventListener('change', sync));
        up.onclick = () => { if (i > 0) { segs.splice(i - 1, 0, segs.splice(i, 1)[0]); redraw(); } }; dn.onclick = () => { if (i < segs.length - 1) { segs.splice(i + 1, 0, segs.splice(i, 1)[0]); redraw(); } }; del.onclick = () => { if (segs.length > 2) { segs.splice(i, 1); redraw(); } };
        r.append(mk('span', 'reel-n', String(i + 1)), text, say, from, mk('span', 'muted', '~'), to, spd, eff, tr, up, dn, del); return r;
      };
      const redraw = () => { list.innerHTML = ''; segs.forEach((g, i) => list.appendChild(row(g, i))); };
      redraw();
      const stk = mk('div', 'reel-stock'); panel.appendChild(stk); const q = mk('input', 'reel-in'); q.placeholder = '무료 사진 찾기 (예: 도시 야경)'; q.style.width = '200px'; const qb = mk('button', 'btn', '사진 찾기'); qb.type = 'button'; const res = mk('div', 'reel-res'); stk.append(q, qb, mk('span', 'muted', 'CC0 · 출처 표시 필요 없음'), res);
      const find = async () => { res.textContent = '찾는 중…'; const r = await window.poly.stockSearch(q.value); res.textContent = ''; if (!r || r.error) { res.textContent = (r && r.error) || '찾지 못했어요'; return; } if (!r.items.length) { res.textContent = '결과가 없어요'; return; }
        for (const it of r.items) { const b = mk('button', 'reel-th'); b.type = 'button'; b.title = it.title + ' · ' + it.creator; const im = document.createElement('img'); im.src = it.thumb; im.alt = ''; b.appendChild(im); b.onclick = async () => { b.disabled = true; const a = await window.poly.stockAddImage({ raw: v.raw, item: it }); b.disabled = false; if (!a || a.error) { toast((a && a.error) || '추가하지 못했어요'); return; } segs.push(a.seg); redraw(); toast('구간 끝에 사진을 넣었어요'); }; res.appendChild(b); } };
      qb.onclick = find; q.addEventListener('keydown', (e) => { if (e.key === 'Enter') find(); });
      const bar = mk('div', 'reel-bar'); panel.appendChild(bar);
      const go = mk('button', 'btn primary', '이대로 다시 만들기'), sv = mk('button', 'btn', '이 스타일 저장'), cancel = mk('button', 'btn', '닫기'); [go, sv, cancel].forEach((b) => { b.type = 'button'; }); bar.append(go, sv, cancel);
      cancel.onclick = () => { panel.hidden = true; };
      sv.onclick = async () => { const name = (prompt_name()); if (!name) return; const o = await window.poly.reelSaveTemplate({ name, desc: '내가 저장한 스타일', contrast: 1.08, saturation: 1.12, vignette: rp.style === '시네마틱' || rp.style === '레트로', grain: rp.style === '레트로' ? 14 : 0 }); toast(o && o.error ? o.error : '스타일을 저장했어요'); };
      const prompt_name = () => { const n = hookIn.value.trim() || ('스타일 ' + (styles.length + 1)); return n.slice(0, 12); };
      go.onclick = async () => {
        go.disabled = true; go.textContent = '만드는 중…'; rp.style = styleSel.value; rp.hook = hookIn.value.trim();
        const r = await window.poly.reelRerender({ raw: v.raw, scenes: v.scenes || [], music: v.music, reel: rp });
        if (!r || r.error) { toast((r && r.error) || '다시 만들지 못했어요'); go.disabled = false; go.textContent = '이대로 다시 만들기'; return; }
        v.file = r.file; v.reel = r.reel; m.content = '구간을 고쳐서 다시 만들었어요. 구간 ' + r.segs + '개 · ' + r.seconds + '초\n파일: ' + r.file; persist(); renderMessages();
      };
    };
    wrap._toggle = () => { panel.hidden = !panel.hidden; if (!panel.hidden) draw(); };
    return wrap;
  }
  function moreRow(getItems) { const row = document.createElement('div'); row.className = 'igi-act'; const mb = document.createElement('button'); mb.type = 'button'; mb.className = 'icon-btn igi-more'; mb.title = '메뉴'; mb.setAttribute('aria-label', '메뉴'); mb.innerHTML = icon('dots'); mb.addEventListener('click', (e) => { e.stopPropagation(); const r = mb.getBoundingClientRect(); openSbMenu(getItems(), r.left, r.bottom + 4, mb); }); row.appendChild(mb); return row; }
  function imgInfo(m) {
    if (m.meta && m.meta.image) return m.meta.image;
    const x = /요청문\(영어\):\s*([\s\S]*?)\n파일:\s*(.+)$/.exec(String(m.content || '')); if (!x) return null;
    const f = x[2].trim(); return { prompt: x[1].trim(), file: f, dir: f.replace(/[\\/][^\\/]*$/, ''), size: '', ms: 0 };
  }
  function audioBlockText(name, r) {
    if (r.error) return `[영상 소리 — ${name}: 읽지 못했어요 (${r.error}). 소리에 대해서는 추측하지 마세요]`;
    if (r.noAudio || r.silent) return `[영상 소리 — ${name}: 말소리가 없어요 (${r.noAudio ? '소리 트랙 없음' : '무음이거나 말이 없음'}). 소리에 대해서는 추측하지 마세요]`;
    return `[영상 소리 받아쓰기 — ${name}, 말소리만 시각(분:초)과 함께${r.truncated ? ', 앞 10분만' : ''}. 받아쓰기는 틀릴 수 있고 효과음·음악은 받아쓰지 않았어요]\n${r.text}`;
  }
  const audioBlock = (imgs) => (imgs || []).filter((x) => x && x.audio).map((x) => '\n\n' + x.audio).join('');
  function downscale(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('읽기 실패'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('이미지가 아닙니다'));
        img.onload = () => {
          const k = Math.min(1, 1600 / Math.max(img.width, img.height));
          const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          resolve(cv.toDataURL('image/jpeg', 0.85));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  async function addImages(files) {
    let added = 0;
    for (const f of Array.from(files)) {
      if (!isImg(f)) continue;
      if (state.images.filter((x) => !x.video).length >= MAX_IMAGES) { flash(`이미지는 최대 ${MAX_IMAGES}장까지 첨부할 수 있습니다`); break; }
      if (f.size > 15 * 1024 * 1024) { flash(`${f.name || '이미지'}: 너무 큽니다 (15MB 이하)`); continue; }
      try { state.images.push({ name: f.name || '붙여넣은 이미지', url: await downscale(f) }); added++; } catch (e) { flash(`${f.name || '이미지'}: ${e.message}`); }
    }
    renderImages();
    return added;
  }
  function renderImages() {
    els.chipsRow.querySelectorAll('.achip.img').forEach((n) => n.remove());
    state.images.forEach((im, i) => {
      const c = document.createElement('span'); c.className = 'achip img'; c.title = im.name + (im.video ? (im.audioState === 'run' ? ' (소리 받아쓰는 중…)' : im.audioState === 'ok' ? ' (소리 받아쓰기 끝)' : im.audioState === 'none' ? ' (말소리 없음)' : im.audioState === 'err' ? ' (소리는 읽지 못함)' : '') : '');
      c.innerHTML = `<img alt="" src="${im.url}">${im.box ? `<span class="pbox-mark" style="left:${im.box.x1 / 10}%;top:${im.box.y1 / 10}%;width:${(im.box.x2 - im.box.x1) / 10}%;height:${(im.box.y2 - im.box.y1) / 10}%"></span>` : ''}${im.video ? `<span class="vlen">${Math.round(im.duration)}초</span>` : ''}<button type="button" aria-label="첨부 제거">×</button>`;
      c.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); state.images.splice(i, 1); renderImages(); });
      if (!im.video) c.oncontextmenu = e => pictureContext(e, c.querySelector('img'), im.name);
      if (!im.video) c.querySelector('img').addEventListener('click', () => openLightbox(state.images.filter((x) => !x.video), state.images.filter((x) => !x.video).indexOf(im)));
      els.chipsRow.appendChild(c);
    });
    els.chipsRow.hidden = !els.chipsRow.children.length;
    if (window.PolyVoiceMode && window.PolyVoiceMode.isOpen && window.PolyVoiceMode.isOpen()) window.PolyVoiceMode.attachChanged(); // 12-07 음성 화면의 첨부 미리보기도 맞춘다
  }
  // ---- 12-13 스페이스: 지금까지 대화에서 만든 그림을 대화별로 모아 보여 준다. 한 대화 안의 그림들이 곧 편집 기록(처음 -> 편집 1 -> 편집 2 ...). 시크릿 대화는 저장되지 않으니 여기에도 나오지 않는다. ----
  let SPACE = null;
  function collectSpace() {
    const groups = [], seenUploads = new Map(), seenDocs = new Set();
    for (const c of state.chats) {
      if (c.temp) continue; const items = []; let lastReq = ''; const cid = c.id || c.title || '';
      (c.messages || []).forEach((m, mi) => {
        let sub = 0; const add = (o) => items.push({ ...o, chat: c, msg: m, key: cid + ':' + mi + ':' + (sub++), req: o.req !== undefined ? o.req : lastReq, at: mi });
        if (m.role === 'user') { lastReq = String(m.content || '').replace(/\n\(되물음[\s\S]*$/, '').replace(/\s+/g, ' ').slice(0, 90);
          const uploadedAt = Number(m.created) || 0;
          const remember = it => { it.uploadedAt = Math.max(it.uploadedAt, uploadedAt); };
          const files = m.files || [];
          (m.images || []).forEach(im => {
            if (!im?.url || im.video || files.some(f => f.name.includes('PDF 스캔본') && im.name?.startsWith(f.name.split(' (PDF')[0] + ' '))) return;
            add({ kind: 'upload', uploadedAt, url: im.url, name: im.name || '올린 사진', req: '' });
          });
          for (const f of files) {
            if (!f?.name) continue;
            const name = f.name.replace(/(\.[a-z0-9]+) \([^()]*\)$/i, '$1');
            const id = JSON.stringify([name, f.text || '']);
            if (seenUploads.has(id)) {
              remember(seenUploads.get(id));
              if (pdfSources.has(f)) seenUploads.get(id).attachment = f;
              continue;
            }
            add({ kind: 'attachment', uploadedAt, name, attachment: f, req: '' });
            seenUploads.set(id, items.at(-1));
          }
          for (const im of m.images || []) {
            if (!im?.video || !im.url) continue;
            const id = im.videoPath || im.video;
            if (seenUploads.has(id)) { remember(seenUploads.get(id)); continue; }
            if ((im.frame && !im.videoPath && !/장면1 \(/.test(im.name))) continue;

            add({ kind: 'attachment', uploadedAt, name: im.video, attachment: im, req: '' });
            seenUploads.set(id, items.at(-1));
          }
          return;
        }
        if (m.role !== 'assistant') return;
        if (m.images && m.images.length && imgInfo(m)) m.images.forEach((im, index) => add({ kind: 'image', source: m.meta?.image?.files?.[index] || imgInfo(m).file, url: im.url, name: im.name || '그림', edit: !!(m.meta && m.meta.image && m.meta.image.prev) }));
        const md = m.meta && m.meta.model3d;
        if (md && (md.png || md.glb)) add({ kind: md.cad ? 'cad' : 'model', file: md.png || md.glb, name: md.cad ? 'CAD 부품' : '3D 모델', edit: !!md.prev });
        const mu = m.meta && m.meta.music;
        if (mu && mu.file) { add({ kind: 'music', file: mu.file, name: '음악' }); (mu.alts || []).forEach((af, k) => add({ kind: 'music', file: af, name: '음악 후보 ' + (k + 2) })); }
        else if (m.meta && m.meta.video && m.meta.video.file) add({ kind: m.meta.video.kind === 'audio' ? 'music' : 'video', file: m.meta.video.file, name: m.meta.video.kind === 'audio' ? '소리' : '영상' });
        const doc = m.meta?.doc;
        if (doc?.file && !seenDocs.has(doc.file)) {
          seenDocs.add(doc.file);
          add({ kind: 'document', file: doc.file, name: doc.name || doc.file.split(/[\\/]/).pop(), doc });
        }
      });
      if (items.length) groups.push({ chat: c, items });
    }
    const pictures = new Map();
    for (const group of groups) group.items = group.items.filter(it => {
      if (it.kind !== 'upload') return true;
      if (pictures.has(it.url)) {
        const prev = pictures.get(it.url);
        prev.uploadedAt = Math.max(prev.uploadedAt, it.uploadedAt);
        return false;
      }
      pictures.set(it.url, it);
      return true;
    });
    return groups.filter(group => group.items.length);
  }
  function closeSpace() { if (SPACE) { document.removeEventListener('keydown', SPACE.esc, true); SPACE.el.remove(); document.body.classList.remove('space-open'); SPACE = null; } }
  const SPACE_TABS = [['rec', '추천'], ['fav', '즐겨찾기'], ['img', '이미지'], ['mdl', '모델'], ['mus', '음악'], ['doc', '문서'], ['up', '올린 파일'], ['all', '전체'], ['bin', '최근 삭제']];
  const SPACE_TRASH_DAYS = 30;
  // 12-15 스페이스에서 지운 결과물이 대화에 남긴 자리: 카드는 그대로 두고 "삭제된 파일"(ChatGPT 처럼). 최근 삭제(임시)면 카드에서 바로 되돌릴 수 있다.
  const goneSig = (u) => { u = String(u || ''); return u.length + ':' + u.slice(-48); };
  const binBySig = () => new Map(spaceBin().filter((x) => x.sig).map((x) => [x.sig, x]));
  function goneCard(g, restorable) {
    const c = document.createElement('div'); c.className = 'gone-card' + (g.kind === 'media' ? ' media' : ''); c.setAttribute('role', 'group'); c.setAttribute('aria-label', '삭제된 파일');
    if (g.kind === 'media') {
      const audio = g.mediaType === 'music' || /\.(mp3|wav|ogg|flac|m4a)$/i.test(g.sig || g.name);
      const model = g.mediaType === 'model' || g.mediaType === 'cad';
      c.classList.add(audio ? 'audio' : model ? 'model' : 'video');
    }
    if (g.ratio > 0.25 && g.ratio < 4) c.style.aspectRatio = String(g.ratio);
    c.innerHTML = '<span class="gc-ic">' + icon('gone') + '</span><span class="gc-t">삭제된 파일</span>' + (restorable ? '<span class="gc-s">최근 삭제에 있어요</span><button type="button" class="gc-undo">되돌리기</button>' : '');
    if (restorable) c.querySelector('.gc-undo').addEventListener('click', () => { saveSpaceBin(spaceBin().filter((x) => x.key !== g.key)); renderMessages(); if (SPACE) renderSpaceBody(); });
    return c;
  }
  function spaceBin() { try { const a = JSON.parse(pref.get('poly.spaceBin', '[]')); return Array.isArray(a) ? a.filter((x) => x && x.key) : []; } catch { return []; } }
  function saveSpaceBin(a) { pref.set('poly.spaceBin', JSON.stringify(a)); }
  // 완전 삭제: 파일을 지우고 대화에서도 뺀다
  async function purgeSpaceItem(it, be) {
    const m = it.msg, files = [];
    (m.gone || (m.gone = [])).push({ kind: (it.kind === 'image' || it.kind === 'upload') ? 'image' : 'media', mediaType: it.kind, name: it.name || '', ratio: (be && be.ratio) || 0 });
    if (it.kind === 'image' || it.kind === 'upload') { if (it.kind === 'image' && m.meta && m.meta.image) { const ii = m.meta.image; if (ii.file) files.push(ii.file, ii.file.replace(/\.png$/i, '') + '-alpha.png'); (ii.files || []).forEach((f) => files.push(f)); if (ii.svg) files.push(ii.svg); } if (m.images) { m.images = m.images.filter((x) => x.url !== it.url); if (!m.images.length && m.meta) delete m.meta.image; } }
    else if (it.kind === 'cad' || it.kind === 'model') { const md = m.meta && m.meta.model3d; if (md) { ['glb', 'png', 'gif', 'step', 'stl'].forEach((k) => { if (md[k]) files.push(md[k]); }); if (md.glb) files.push(md.glb.replace(/\.glb$/i, '.cad.py')); delete m.meta.model3d; } }
    else if (it.kind === 'music' || it.kind === 'video') { const mu = m.meta && m.meta.music; const add = (f) => { if (f) files.push(f, f.replace(/\.(mp3|wav)$/i, '.wav'), f.replace(/\.(mp3|wav)$/i, '.json')); }; if (mu) { if (it.file === mu.file) { add(mu.file); if (mu.wav) files.push(mu.wav); if (!(mu.alts || []).length) { delete m.meta.music; delete m.meta.video; } else { mu.file = mu.alts[0]; mu.alts = mu.alts.slice(1); if (m.meta.video) m.meta.video.file = mu.file; } } else { add(it.file); mu.alts = (mu.alts || []).filter((x) => x !== it.file); } } else if (m.meta && m.meta.video && m.meta.video.file === it.file) { add(it.file); delete m.meta.video; } }
    try { await window.poly.spacePurge(files.filter(Boolean)); } catch (_) { /* 파일이 이미 없을 수 있음 */ }
    try { persist(); } catch (_) {} if (state.current === it.chat) try { renderMessages(); } catch (_) {}
  }
  let spaceTab = 'rec'; let spaceSort = pref.get('poly.spaceSort', 'new');
  const SPACE_SORTS = [['new', '최신순'], ['old', '오래된순'], ['name', '이름순']];
  const spaceNames = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
  const spaceName = item => (item.source || item.file || item.name || item.chat.title || '').split(/[\\/]/).pop();
  // 12-15 정렬 기준 = 스페이스에 들어온 시각. 처음 본 시각을 기기에 기억해 두고(poly.spaceSeen), 기억 전에는 올린 시각·파일 생성 시각·메시지 시각 순으로 짐작한다. 시각이 같거나 없으면 대화·메시지 순서로 가른다.
  function spaceSeen() { try { const o = JSON.parse(pref.get('poly.spaceSeen2', '{}')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
  const guessTime = item => item.uploadedAt || SPACE?.times?.[item.source || item.file] || Number(item.msg.created) || 0;
  const itemTime = item => SPACE?.seen?.[item.key] || guessTime(item);
  function cmpSpace(a, b) {
    if (spaceSort === 'name') {
      const diff = spaceNames.compare(spaceName(a), spaceName(b));
      if (diff) return diff;
    }
    const ta = itemTime(a), tb = itemTime(b);
    let d = ta - tb;
    if (!d) d = (SPACE?.ord?.get(b.chat) ?? 0) - (SPACE?.ord?.get(a.chat) ?? 0) || a.at - b.at;
    return spaceSort === 'old' ? d : -d;
  }
  function spaceList(k) { try { const a = JSON.parse(pref.get(k, '[]')); return new Set(Array.isArray(a) ? a : []); } catch { return new Set(); } }
  function spaceFavs() { return spaceList('poly.spaceFav'); }
  function spaceHidden() { return spaceList('poly.spaceHide'); }
  function spaceFig(it, ctx) {
    const fig = document.createElement('figure'); fig.className = 'sp-fig';
    const kindLbl = { cad: 'CAD', model: '3D', music: '음악', video: '영상', attachment: '올린 파일', document: '문서', upload: '올린 파일' }[it.kind];
    const go = () => { if (state.running) return flash('답을 만드는 중에는 옮길 수 없어요'); closeSpace(); state.current = it.chat; renderAll(); };
    const isDoc = it.kind === 'document' || it.kind === 'attachment';
    if (isDoc) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'sp-media sp-document'; btn.title = it.name;
      const ext = it.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() || 'FILE';
      const badge = document.createElement('strong');
      badge.textContent = ext; badge.dataset.pdf = String(ext === 'PDF');
      const filename = document.createElement('span'); filename.textContent = it.name;
      btn.append(badge, filename);
      btn.onclick = async () => {
        if (it.doc) {
          if (ext === 'PDF') return openPdfDetail(it.doc, 1);
          return openOfficePreview(it.doc);
        }
        const f = it.attachment;
        const file = pdfSources.get(f);
        if (file) return openPdfDetail({ file, name: it.name }, 1);
        if (f.video) return go();
        const dlg = document.createElement('dialog');
        dlg.className = 'dlg sp-attachment';
        dlg.innerHTML = '<div class="dlg-title"></div><div class="dlg-sub"></div><pre class="dlg-pre"></pre><form method="dialog" class="dlg-acts"><button>닫기</button></form>';
        dlg.querySelector('.dlg-title').textContent = it.name;
        dlg.querySelector('.dlg-sub').textContent = f.truncated ? '대화에 저장된 일부 내용' : '대화에 저장된 내용';
        dlg.querySelector('pre').textContent = f.text || '저장된 텍스트가 없습니다.';
        dlg.onclose = () => dlg.remove();
        document.body.appendChild(dlg); dlg.showModal();
      };
      fig.appendChild(btn);
    } else if (it.kind === 'image' || it.kind === 'upload') {
      const img = document.createElement('img'); img.src = it.url; img.alt = it.name; img.loading = 'lazy'; img.title = '크게 보기 (저장·복사·다시 첨부)';
      img.oncontextmenu = e => pictureContext(e, img, it.name);
      const same = ctx.items.filter((x) => x.kind === 'image' || x.kind === 'upload');
      img.addEventListener('click', () => openLightbox(same.map((x) => ({ url: x.url, name: x.name })), same.indexOf(it), { space: true }));
      fig.appendChild(img);
    } else if (it.kind === 'cad' || it.kind === 'model') {
      const img = document.createElement('img'); img.alt = it.name; img.title = '이 대화로 이동해서 돌려 보기'; fig.appendChild(img);
      bindPreview(it.file.replace(/\.glb$/i, '.png'), img, () => img, 'image/png');
      img.addEventListener('click', go);
    } else {
      const box = document.createElement('div'); box.className = 'sp-media'; fig.appendChild(box);
      const au = document.createElement(it.kind === 'music' ? 'audio' : 'video'); au.controls = true; au.preload = 'metadata'; box.appendChild(au);
      // 12-14 src 가 없는 audio/video 는 재생 단추가 막혀 있어 'play' 로는 불러올 수 없었다. 화면에 보이면 파일을 읽어 연결한다.
      const loadMedia = async () => {
        if (au.src) return;
        if (!await bindPreview(it.file, au, () => au)) {
          box.dataset.err = '1';
          au.title = '파일을 열 수 없어요(지워졌거나 아직 만드는 중일 수 있어요)';
        }
      };
      if ('IntersectionObserver' in window) { const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); loadMedia(); } }, { rootMargin: '200px' }); io.observe(box); } else loadMedia();
    }
    const askSp = (t, d, yes, fn) => { if (fig.querySelector('.sp-confirm')) return; const cf = document.createElement('div'); cf.className = 'sp-confirm'; cf.innerHTML = '<div>' + t + '<br><small>' + d + '</small></div><div class="sp-cf-acts"><button type="button" class="sp-cf-no">취소</button><button type="button" class="sp-cf-yes">' + yes + '</button></div>'; fig.appendChild(cf); cf.querySelector('.sp-cf-no').addEventListener('click', () => cf.remove()); cf.querySelector('.sp-cf-yes').addEventListener('click', fn); cf.querySelector('.sp-cf-no').focus(); };
    const bar = document.createElement('div'); bar.className = 'sp-acts';
    const mk = (ic, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'sp-act'; b.dataset.k = ic; b.title = title; b.setAttribute('aria-label', title); b.innerHTML = icon(ic); b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); }); bar.appendChild(b); return b; };
    if (it.kind === 'image' || it.kind === 'upload') mk('copy', '복사', async () => { try { const r = await window.poly.copyImage(it.url); if (!r || !r.ok) throw new Error((r && r.error) || '복사 실패'); actionNotice('복사됨'); } catch (e) { actionNotice('복사 실패', false); } });
    if (it.file) mk('folder', '폴더에서 보기', () => { window.poly.showSaved(it.file); });
    if (!ctx.bin) {
      let favTimer;
      const favB = mk('star', '즐겨찾기', () => {
        const f = spaceFavs();
        if (f.has(it.key)) f.delete(it.key); else f.add(it.key);
        pref.set('poly.spaceFav', JSON.stringify([...f]));
        paintFav();
        clearTimeout(favTimer);
        favB.lastChild.textContent = f.has(it.key) ? '즐겨찾기됨' : '해제됨';
        favTimer = setTimeout(() => { favB.lastChild.textContent = favB.title; }, 1200);
      });
      const paintFav = () => { const on = spaceFavs().has(it.key); favB.dataset.on = on ? '1' : '0'; favB.title = on ? '즐겨찾기 해제' : '즐겨찾기'; favB.setAttribute('aria-label', favB.title); fig.dataset.fav = on ? '1' : '0'; };
      paintFav();
    }
    if (isDoc) {
      if (it.doc) mk('external', '외부 앱으로 열기', () => openExternalDoc(it.doc));
      mk('back', '대화로 이동', go);
    } else if (ctx.bin) {
      mk('back', '되돌리기', () => { saveSpaceBin(spaceBin().filter((x) => x.key !== it.key)); renderSpaceBody(); });
      mk('trash', '완전히 지우기', () => askSp('완전히 지울까요?', '파일이 지워지고 대화에서도 사라져요. 되돌릴 수 없어요.', '지우기', async () => { const be = spaceBin().find((x) => x.key === it.key); saveSpaceBin(spaceBin().filter((x) => x.key !== it.key)); await purgeSpaceItem(it, be); flash('완전히 지웠어요'); renderSpaceBody(); }));
    } else {
      mk('trash', '삭제', () => askSp('최근 삭제로 옮길까요?', SPACE_TRASH_DAYS + '일 안에는 되돌릴 수 있고, 그 뒤에는 파일까지 지워져요.', '옮기기', () => { const b = spaceBin(); const im = fig.querySelector('img'); b.push({ key: it.key, at: Date.now(), sig: (it.kind === 'image' || it.kind === 'upload') ? goneSig(it.url) : it.file, mediaType: it.kind, name: it.name || '', ratio: im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : 0, kind: (it.kind === 'image' || it.kind === 'upload') ? 'image' : 'media' }); saveSpaceBin(b); renderMessages(); renderSpaceBody(); }));
    }
    const cap = document.createElement('figcaption'); const step = document.createElement('b'); step.textContent = (kindLbl ? kindLbl + ' · ' : '') + (isDoc ? it.name : ctx.edits ? (ctx.items.indexOf(it) + 1) + '. ' + (it.edit ? '편집' : '새 그림') : (it.kind !== 'image' && it.kind !== 'upload' ? it.name : '')); if (kindLbl && it.name?.startsWith(kindLbl) && !ctx.edits) step.textContent = it.name;
    const rq = document.createElement('span'); rq.textContent = it.req || it.chat.title || '';
    if (isDoc) step.textContent = kindLbl;
    const options = document.createElement('div');
    options.className = 'detail-menu sp-options';
    options.classList.toggle('bin-options', !!ctx.bin);
    options.hidden = true;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'icon-btn detail-more';
    toggle.innerHTML = icon('dots');
    toggle.setAttribute('aria-label', '카드 옵션');
    toggle.setAttribute('aria-expanded', 'false');
    function showOptions(open) {
      if (open) for (const b of options.children) {
        if (b.lastChild?.nodeType !== Node.TEXT_NODE) b.append(document.createTextNode(''));
        b.lastChild.textContent = b.title;
      }
      options.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      fig.firstElementChild.inert = open;
      if (!open && spaceTab === 'fav' && fig.dataset.fav === '0') renderSpaceBody();
    }
    for (const b of [...bar.children]) {
      b.classList.remove('icon-btn', 'sp-act');
      options.append(b);
    }
    toggle.onclick = () => showOptions(options.hidden);
    bar.append(toggle, options);
    cap.append(step, rq); fig.append(bar, cap); return fig;
  }
  function renderSpaceBody() {
    if (!SPACE) return; const body = SPACE.el.querySelector('.sp-body'); body.innerHTML = '';
    const binList = spaceBin(); const binKeys = new Set(binList.map((x) => x.key)); const full = collectSpace();
    { const now = Date.now(), old = binList.filter((x) => now - x.at > SPACE_TRASH_DAYS * 86400000); if (old.length && !SPACE.purging) { SPACE.purging = true; (async () => { for (const o of old) { const it = full.flatMap((g) => g.items).find((x) => x.key === o.key); if (it) await purgeSpaceItem(it, o); } saveSpaceBin(spaceBin().filter((x) => now - x.at <= SPACE_TRASH_DAYS * 86400000)); SPACE.purging = false; renderSpaceBody(); })(); } }
    if (!SPACE.times) {
      const owner = SPACE;
      owner.times = {};
      const files = full.flatMap(g => g.items).map(it => it.source || it.file).filter(Boolean);
      const done = (times) => { if (SPACE === owner) { if (times) owner.times = times; owner.timesDone = true; renderSpaceBody(); } };
      if (files.length) window.poly.spaceTimes(files).then(done).catch(() => done()); else owner.timesDone = true;
    }
    SPACE.ord = new Map(state.chats.map((c, i) => [c, i]));
    if (!SPACE.seen) SPACE.seen = spaceSeen();
    if (SPACE.timesDone) { let dirty = false; const now = Date.now(); full.forEach((g) => g.items.forEach((it) => { if (!SPACE.seen[it.key]) { SPACE.seen[it.key] = guessTime(it) || now; dirty = true; } })); if (dirty) pref.set('poly.spaceSeen2', JSON.stringify(SPACE.seen)); }
    const binItems = full.flatMap((g) => g.items).filter((x) => binKeys.has(x.key));
    const groups = full.map((g) => ({ chat: g.chat, items: g.items.filter((x) => !binKeys.has(x.key)) })).filter((g) => g.items.length); const all = groups.flatMap((g) => g.items); const favs = spaceFavs();
    SPACE.el.querySelector('.sp-sub').textContent = all.length ? '결과물 ' + all.length + '개 · 대화 ' + groups.length + '개' : '';
    SPACE.el.querySelectorAll('.sp-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.t === spaceTab)));
    const order = SPACE.el.querySelector('.sp-order');
    order.querySelector('span').textContent = SPACE_SORTS.find(([key]) => key === spaceSort)?.[1] || SPACE_SORTS[0][1];
    order.querySelectorAll('[data-sort]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sort === spaceSort)));
    if (spaceTab === 'bin') { if (!binItems.length) { body.innerHTML = '<div class="sp-empty">최근 삭제한 것이 없어요.<br>지운 것은 ' + SPACE_TRASH_DAYS + '일 동안 여기에 있다가 파일까지 지워져요.</div>'; return; } const st = document.createElement('div'); st.className = 'sp-strip sp-wrap'; binItems.sort(cmpSpace).forEach((it) => st.appendChild(spaceFig(it, { items: binItems, edits: false, bin: true }))); body.appendChild(st); return; }
    if (!all.length) { body.innerHTML = '<div class="sp-empty">아직 만든 것이 없어요.<br>그림, 3D, CAD, 로고, 음악을 만들면 여기에 모여요.<br><small>시크릿 대화에서 만든 것은 저장되지 않아 여기에 나오지 않아요.</small></div>'; return; }
    if (spaceTab === 'all') {
      groups.forEach(g => g.items.sort(cmpSpace));
      groups.sort((a,b) => spaceSort === 'name'
        ? spaceNames.compare(a.chat.title || '', b.chat.title || '')
        : cmpSpace(a.items[0], b.items[0])).forEach((g) => {
        const row = document.createElement('section'); row.className = 'sp-group';
        const head = document.createElement('div'); head.className = 'sp-ghead'; const t = document.createElement('button'); t.type = 'button'; t.className = 'sp-gtitle'; t.textContent = g.chat.title || '대화'; t.title = '이 대화로 이동';
        t.addEventListener('click', () => { if (state.running) return flash('답을 만드는 중에는 옮길 수 없어요'); closeSpace(); state.current = g.chat; renderAll(); });
        const hasEdit = g.items.some((x) => x.edit); const n = document.createElement('span'); n.className = 'sp-gn'; n.textContent = hasEdit ? '편집 기록 ' + g.items.length + '단계' : '결과물 ' + g.items.length + '개'; head.append(t, n); row.appendChild(head);
        const strip = document.createElement('div'); strip.className = 'sp-strip'; g.items.forEach((it) => strip.appendChild(spaceFig(it, { items: g.items, edits: hasEdit }))); row.appendChild(strip); body.appendChild(row);
      });
      return;
    }
    let list;
    if (spaceTab === 'rec') { const keep = spaceSort; spaceSort = 'new'; list = all.filter((x) => x.kind !== 'upload' && x.kind !== 'attachment').sort(cmpSpace).slice(0, 12); spaceSort = keep; }
    else if (spaceTab === 'fav') list = all.filter((x) => favs.has(x.key));
    else if (spaceTab === 'img') list = all.filter((x) => x.kind === 'image');
    else if (spaceTab === 'mdl') list = all.filter((x) => x.kind === 'model' || x.kind === 'cad');
    else if (spaceTab === 'mus') list = all.filter((x) => x.kind === 'music' || x.kind === 'video');
    else if (spaceTab === 'doc') list = all.filter(x => x.kind === 'document');
    else list = all.filter(x => x.kind === 'upload' || x.kind === 'attachment');
    list = list.slice().sort(cmpSpace);
    if (!list.length) { body.innerHTML = '<div class="sp-empty">' + (spaceTab === 'fav' ? '즐겨찾기한 것이 없어요.<br>각 결과물 아래의 "즐겨찾기"를 누르면 여기에 모여요.' : '이 종류는 아직 없어요.') + '</div>'; return; }
    const strip = document.createElement('div'); strip.className = 'sp-strip sp-wrap'; list.forEach((it) => strip.appendChild(spaceFig(it, { items: list, edits: false }))); body.appendChild(strip);
  }
  function openSpace() {
    closeSpace();
    const el = document.createElement('div'); el.className = 'spacev'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '스페이스');
    el.innerHTML = '<div class="sp-top"><button type="button" class="icon-btn sp-x" title="돌아가기 (Esc)" aria-label="돌아가기">' + icon('back') + '</button><div class="sp-title">스페이스</div><div class="sp-sub"></div></div><div class="sp-tools"><div class="sp-tabs" role="tablist">' + SPACE_TABS.map(([k, n]) => '<button type="button" class="sp-tab" role="tab" data-t="' + k + '">' + n + '</button>').join('') + '</div><div class="sp-order"></div></div><div class="sp-body"></div>';
    document.body.classList.add('space-open');
    document.body.appendChild(el); const esc = (e) => { if (e.key === 'Escape' && !LB && !document.querySelector('.sp-attachment[open],.detail-menu:popover-open')) {
      e.preventDefault(); e.stopImmediatePropagation();
      const active = el.querySelector('.sp-acts [aria-expanded=true]');
      if (active) { active.click(); active.focus(); } else closeSpace();
    } };
    document.addEventListener('keydown', esc, true); SPACE = { el, esc };
    el.querySelectorAll('.sp-tab').forEach((b) => b.addEventListener('click', () => { spaceTab = b.dataset.t; el.querySelector('.sp-body').scrollTop = 0; renderSpaceBody(); }));
    const order = el.querySelector('.sp-order');
    addMoreMenu(order, SPACE_SORTS.map(([key, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = label;
      button.dataset.sort = key;
      button.innerHTML = icon('check');
      button.addEventListener('click', () => {
        spaceSort = key;
        pref.set('poly.spaceSort', key);
        el.querySelector('.sp-body').scrollTop = 0;
        renderSpaceBody();
        order.querySelector('.sp-sort-toggle').focus();
      });
      return button;
    }));
    const toggle = order.querySelector('.detail-more');
    toggle.className = 'sp-sort-toggle';
    toggle.setAttribute('aria-label', '\uC815\uB82C');
    toggle.innerHTML = '<span></span>' + icon('chev');
    order.querySelector('.detail-menu').addEventListener('toggle', e => {
      if (e.newState === 'open') order.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    });
    el.querySelector('.sp-x').addEventListener('click', closeSpace); el.querySelector('.sp-x').focus(); renderSpaceBody();
  }
  document.getElementById('space-btn').addEventListener('click', openSpace);
  // ---- 12-12 그림 위에서 고칠 곳 가리키기: 드래그로 네모를 그린다(0~1000 비율로 돌려줌) ----
  function openPointer(url, done) {
    const el = document.createElement('div'); el.className = 'lbox pbox'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '고칠 곳 가리키기');
    el.innerHTML = '<div class="pb-wrap"><div class="pb-hint">고칠 곳을 마우스로 드래그해서 네모로 가리키세요</div><div class="pb-stage"><img class="pb-img" alt="" draggable="false"><div class="pb-rect" hidden></div></div><div class="pb-acts"><button type="button" class="igi-open pb-ok" disabled>이 부분 고치기</button><button type="button" class="igi-open pb-cancel">취소</button></div></div>';
    document.body.appendChild(el); const img = el.querySelector('.pb-img'), rect = el.querySelector('.pb-rect'), ok = el.querySelector('.pb-ok'); img.src = url;
    let a = null, box = null;
    const pt = (e) => { const r = img.getBoundingClientRect(); return { x: Math.max(0, Math.min(1000, Math.round((e.clientX - r.left) / r.width * 1000))), y: Math.max(0, Math.min(1000, Math.round((e.clientY - r.top) / r.height * 1000))) }; };
    const draw = (b) => { rect.hidden = false; rect.style.left = b.x1 / 10 + '%'; rect.style.top = b.y1 / 10 + '%'; rect.style.width = (b.x2 - b.x1) / 10 + '%'; rect.style.height = (b.y2 - b.y1) / 10 + '%'; };
    const stage = el.querySelector('.pb-stage');
    stage.addEventListener('mousedown', (e) => { e.preventDefault(); a = pt(e); box = null; ok.disabled = true; draw({ x1: a.x, y1: a.y, x2: a.x, y2: a.y }); });
    const mv = (e) => { if (!a) return; const p = pt(e); draw({ x1: Math.min(a.x, p.x), y1: Math.min(a.y, p.y), x2: Math.max(a.x, p.x), y2: Math.max(a.y, p.y) }); };
    const up = (e) => { if (!a) return; const p = pt(e); const b = { x1: Math.min(a.x, p.x), y1: Math.min(a.y, p.y), x2: Math.max(a.x, p.x), y2: Math.max(a.y, p.y) }; a = null; if (b.x2 - b.x1 >= 15 && b.y2 - b.y1 >= 15) { box = b; draw(b); ok.disabled = false; } else { rect.hidden = true; box = null; ok.disabled = true; } };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    const close = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.removeEventListener('keydown', esc, true); el.remove(); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
    document.addEventListener('keydown', esc, true);
    el.querySelector('.pb-cancel').addEventListener('click', close);
    ok.addEventListener('click', () => { if (box) { const b = box; close(); done(b); } });
  }
  // ---- 12-07 사진 크게 보기: 클릭하면 화면 가득. ← → 로 넘기기, 복사, 다시 첨부(보낸 사진), Esc 로 닫기 ----
  let LB = null;
  async function copyTextNotice(text) {
    try { await navigator.clipboard.writeText(text); actionNotice('복사됨'); }
    catch { actionNotice('복사 실패', false); }
  }

  function actionNotice(message, ok = true) {
    const host = document.fullscreenElement || LB?.el || document.body;
    let bar = host.querySelector('.action-notice');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'action-notice';
      bar.setAttribute('role', 'status');
      host.append(bar);
    }
    bar.innerHTML = icon(ok ? 'check' : 'x');
    bar.append(document.createTextNode(message));
    clearTimeout(bar.timer);
    bar.timer = setTimeout(() => bar.remove(), 1600);
  }

  async function pictureAction(button, source, name, save) {
    if (button.disabled) return;
    button.disabled = true;
    const original = button.innerHTML;
    button.lastChild.textContent = save ? '저장 중…' : '복사 중…';
    let ok = false;
    try {
      const canvas = typeof source === 'function' ? source() : document.createElement('canvas');
      if (typeof source !== 'function') {
        if (!source.naturalWidth) throw new Error();
        canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
        canvas.getContext('2d').drawImage(source, 0, 0);
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error();
      if (save) {
        const filename = String(name || '사진').replace(/\.[a-z0-9]+$/i, '') + '.png';
        ok = !!(await saveOut(filename, new Uint8Array(await blob.arrayBuffer()), '사진을'));
      } else {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          ok = true;
        } catch { ok = !!(await window.poly.copyImage(canvas.toDataURL('image/png')))?.ok; }
      }
    } catch { ok = false; }
    const label = ok ? (save ? '저장됨' : '복사됨') : (save ? '저장 실패' : '복사 실패');
    button.dataset.result = ok ? 'ok' : 'error';
    button.innerHTML = icon(ok ? 'check' : 'x') + label;
    actionNotice(label, ok);
    setTimeout(() => {
      delete button.dataset.result; button.innerHTML = original; button.disabled = false;
      const menu = button.closest('.detail-menu');
      if (menu?.matches(':popover-open') && !menu.querySelector(':disabled')) menu.hidePopover();
    }, 1150);
  }

  function pictureContext(e, img, name, extra = []) {
    e.preventDefault(); e.stopPropagation();
    const menu = document.createElement('div');
    menu.className = 'detail-menu photo-context';
    menu.popover = 'auto';
    for (const save of [false, true]) {
      const b = document.createElement('button');
      b.innerHTML = icon(save ? 'download' : 'copy') + (save ? '사진 저장' : '사진 복사');
      b.onclick = () => pictureAction(b, img, name, save);
      menu.append(b);
    }
    if (extra.length) {
      const b = document.createElement('button');
      b.innerHTML = icon('dots') + '그림 도구';
      b.onclick = () => { menu.hidePopover(); openSbMenu(extra, e.clientX, e.clientY, null); };
      menu.append(b);
    }
    document.body.append(menu);
    menu.ontoggle = ev => { if (ev.newState === 'closed') menu.remove(); };
    menu.showPopover();
    positionPhotoMenu(menu, e);
  }

  function positionPhotoMenu(menu, e) {
    menu.style.left = Math.max(6, Math.min(innerWidth - menu.offsetWidth - 6, e.clientX)) + 'px';
    menu.style.top = Math.max(6, Math.min(innerHeight - menu.offsetHeight - 6, e.clientY)) + 'px';
  }

  function addMoreMenu(host, buttons) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'icon-btn detail-more';
    toggle.setAttribute('aria-label', '더 보기');
    toggle.innerHTML = icon('dots');
    const menu = document.createElement('div');
    menu.className = 'detail-menu';
    menu.popover = 'auto';
    toggle.popoverTargetElement = menu;
    buttons.forEach(b => {
      b.classList.remove('icon-btn', 'sp-act');
      b.append(document.createTextNode(b.title));
      if (!b.matches('.lb-copy,.lb-save')) b.addEventListener('click', () => { if (menu.matches(':popover-open')) menu.hidePopover(); }, true);
      menu.append(b);
    });
    menu.addEventListener('beforetoggle', e => {
      if (e.newState !== 'open') return;
      for (const b of buttons) if (!b.disabled) b.lastChild.textContent = b.title;
      const r = toggle.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(innerWidth - 200, r.right - 192)) + 'px';
      const height = 14 + buttons.length * 38;
      menu.style.top = Math.max(8, r.bottom + height < innerHeight ? r.bottom + 5 : r.top - height) + 'px';
    });
    host.append(toggle, menu);
  }

  async function openExternalDoc(doc) {
    const r = await window.poly.docOpen(doc.file);
    if (r?.error) window.alert(r.error);
  }

  async function syncDocumentName(doc, result) {
    const old = doc.file;
    let linked = false;
    for (const chat of [...state.chats, ...state.trash.map(t => t.chat)]) {
      for (const m of chat?.messages || []) {
        if (m.meta?.doc?.file !== old) continue;
        linked = true;
        Object.assign(m.meta.doc, result);
        if (typeof m.content === 'string') m.content = m.content.replaceAll(old, () => result.file);
      }
    }
    Object.assign(doc, result);
    if (!linked) return;
    clearTimeout(saveTimer);
    try {
      const ok = await window.poly.saveChats({ version: 2, chats: state.chats.filter(c => !c.temp), projects: state.projects, trash: state.trash });
      if (!ok) throw new Error();
    } catch {
      persist();
      window.alert('파일은 저장됐지만 대화 기록을 저장하지 못해 다시 시도합니다.');
    }
    if (SPACE) renderSpaceBody();
    if (!state.running) renderMessages();
  }

  async function openOfficePreview(doc) {
    const el = detailShell(doc.name);
    if (!el) return;
    const stage = el.querySelector('.lb-stage');
    stage.classList.add('office-stage');
    stage.textContent = '문서를 불러오는 중…';
    const button = (glyph, title, fn) => {
      const b = document.createElement('button');
      b.innerHTML = icon(glyph); b.title = title; b.onclick = fn;
      return b;
    };
    const title = el.querySelector('.lb-name');
    const form = document.createElement('form');
    form.className = 'lb-filename';
    form.hidden = true;
    form.innerHTML = '<input aria-label="파일 이름" maxlength="160" required><span></span><button type="submit">변경</button><button type="button">취소</button>';
    title.after(form);
    const input = form.querySelector('input');
    const cancel = form.querySelector('[type=button]');
    const ext = doc.file.slice(doc.file.lastIndexOf('.'));
    form.querySelector('span').textContent = ext;
    function editName(active) {
      title.hidden = active;
      form.hidden = !active;
      if (active) {
        input.value = doc.name.slice(0, -ext.length);
        input.focus(); input.select();
      } else el.querySelector('.detail-more').focus();
    }
    cancel.onclick = () => editName(false);
    input.oninput = () => input.setCustomValidity('');
    form.onsubmit = async e => {
      e.preventDefault();
      if (input.readOnly) return;
      input.readOnly = true;
      const old = doc.file;
      try {
        const result = await window.poly.docRename(old, input.value);
        if (result.error) {
          input.readOnly = false;
          input.setCustomValidity(result.error); input.reportValidity();
          return;
        }
        await syncDocumentName(doc, result);
        title.textContent = result.name;
        editName(false);
      } finally { input.readOnly = false; }
    };
    addMoreMenu(el.querySelector('.lb-tools'), [
      button('edit', '이름 변경', () => editName(true)),
      button('external', '외부 앱으로 열기', () => openExternalDoc(doc)),
      button('folder', '폴더에서 보기', () => window.poly.showSaved(doc.file))
    ]);
    try {
      const spec = await window.poly.docSpec(doc.file);
      if (!el.isConnected) return;
      if (!spec) throw new Error();
      const box = document.createElement('div');
      box.className = 'pv-box';
      stage.replaceChildren(box);
      buildDocPreview(box, spec);
      if (!box.isConnected) throw new Error();
      if (spec.textOnly) box.querySelector('.pv-note').textContent = '원본에서 추출한 텍스트입니다.';
    } catch {
      stage.textContent = '미리보기를 불러오지 못했어요. … 메뉴에서 외부 앱으로 열 수 있어요.';
    }
  }

  function detailShell(title, photo = false) {
    if (LB && !closeLightbox()) return;
    const el = document.createElement('div');
    el.className = 'lbox';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `<header class="lb-top">
      <button class="icon-btn lb-x" title="미리보기 닫기 (Esc)" aria-label="미리보기 닫기">${icon('back')}</button>
      <span class="lb-name"></span><div class="lb-tools"></div></header>
      <div class="lb-stage"></div>`;
    el.querySelector('.lb-name').textContent = title;
    el.querySelector('.lb-x').onclick = closeLightbox;
    LB = { el, focus: document.activeElement, go: () => {} };
    document.body.appendChild(el);
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    if (!photo) el.requestFullscreen().catch(() => {});
    return el;
  }

  function openPdfDetail(doc, page) {
    const el = detailShell(doc.name);
    if (!el) return;
    const frame = document.createElement('iframe');
    const title = el.querySelector('.lb-name');
    const edit = document.createElement('button');
    edit.className = 'lb-rename';
    edit.title = '다른 이름으로 저장';
    edit.textContent = '이름 변경';
    const form = document.createElement('form');
    form.className = 'lb-filename';
    form.hidden = true;
    form.innerHTML = '<input aria-label="사본 이름" maxlength="160" required><span>.pdf</span><button type="submit">사본 저장</button><button type="button">취소</button>';
    const input = form.querySelector('input');
    const cancel = form.querySelector('[type=button]');
    title.after(edit, form);
    function editing(active) {
      title.hidden = edit.hidden = active;
      form.hidden = !active;
      if (active) {
        input.value = title.textContent.replace(/\.pdf$/i, '');
        input.focus(); input.select();
      } else edit.focus();
    }
    edit.onclick = () => editing(true);
    cancel.onclick = () => editing(false);
    form.onsubmit = async e => {
      e.preventDefault();
      if (!input.value.trim() || !frame.contentWindow.pdfSaveCopy) return;
      input.disabled = cancel.disabled = form.querySelector('[type=submit]').disabled = true;
      try {
        const saved = await frame.contentWindow.pdfSaveCopy(input.value.trim());
        if (saved) {
          await syncDocumentName(doc, saved);
          title.textContent = saved.name;
          editing(false);
        }
      } finally { input.disabled = cancel.disabled = form.querySelector('[type=submit]').disabled = false; }
    };
    frame.title = 'PDF 보기 및 메모';
    frame.src = 'pdfedit.html?f=' + encodeURIComponent(doc.file) + '&page=' + page;
    frame.onload = () => {
      frame.contentWindow.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !e.target.closest('input,textarea,[contenteditable=true]')) closeLightbox();
      });
    };
    el.querySelector('.lb-stage').appendChild(frame);
    LB.dirty = () => frame.contentWindow?.pdfIsDirty?.();
  }

  function openLightbox(list, idx, opt = {}) {
    if (!list?.length) return;
    const el = detailShell('사진', true);
    if (!el) return;
    const q = sel => el.querySelector(sel);
    el.classList.add('photo-view');
    el.setAttribute('aria-label', '이미지 보기');
    el.setAttribute('tabindex', '-1');
    el.focus({preventScroll:true});
    const glyph = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
    q('.lb-tools').innerHTML = `<button class="photo-fit" aria-label="보기 배율" aria-haspopup="menu"><span>화면에 맞춤</span>${glyph('M6 9l6 6 6-6')}</button>
      <div class="photo-scales" role="menu" popover="auto" aria-label="보기 배율"></div>
      <button class="icon-btn photo-download" title="사진 저장" aria-label="사진 저장">${icon('download')}</button>
      <button class="icon-btn photo-full" title="전체 화면" aria-label="전체 화면">${icon('expand')}</button>
      <button class="lb-save" title="사진 저장">${icon('download')}</button>
      <button class="lb-copy" title="사진 복사">${icon('copy')}</button>
      ${opt.fromChat ? '<button class="lb-att" title="원본 첨부">' + icon('clip') + '</button>' : ''}`;
    addMoreMenu(q('.lb-tools'), [...el.querySelectorAll('.lb-save,.lb-copy,.lb-att')]);
    q('.lb-stage').innerHTML = `<button class="icon-btn lb-nav lb-prev" aria-label="이전 사진">${icon('back')}</button>
      <div class="photo-viewport"><div class="lb-paper"><img class="lb-img" draggable="false" alt=""><canvas hidden></canvas></div></div>
      <button class="icon-btn lb-nav lb-next" aria-label="다음 사진">${icon('fwd')}</button>`;
    q('.lb-name').insertAdjacentHTML('beforebegin', `<div class="photo-label">${icon('image')}<span>이미지</span><small class="lb-count"></small></div>`);
    el.insertAdjacentHTML('beforeend', `<footer class="photo-foot">
      <div class="photo-options" hidden></div>
      <div class="photo-bar">
        <button class="lb-pen" data-mode="draw">${icon('edit')}마크업</button>
        <button data-mode="note">${glyph('M4 4h16v12H9l-5 4z M8 9h8 M8 12h5')}메모</button>
        <button class="photo-bg" title="밝은 단색 배경 제거">${glyph('M4 4h16v16H4z M4 11l7-7 M4 18 18 4 M9 20 20 9 M16 20l4-4')}배경 제거</button>
        <button data-mode="erase" title="그린 표시와 메모 지우기">${glyph('M3 14 14 3l7 7-10 10H9z M7 10l7 7 M11 20h10')}지우개</button>
        <button class="photo-size">${glyph('M4 5h16v14H4z M4 12h9v7')}크기 조정</button>
        <button class="lb-undo" title="되돌리기" aria-label="되돌리기" disabled>${glyph('M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6v2')}</button>
        ${opt.space ? '' : '<button class="lb-send" disabled>첨부</button>'}
      </div>
      ${opt.fromChat ? '<form class="photo-prompt"><input aria-label="이미지 편집 요청" placeholder="이 사진에 원하는 편집 내용을 설명하세요" maxlength="4000"><button class="icon-btn" aria-label="요청 보내기" disabled>' + icon('up') + '</button></form>' : ''}
    </footer>`);
    const viewport = q('.photo-viewport'), fit = q('.photo-fit'), options = q('.photo-options');
    const edits = new Map(), history = new Map();
    function remember(at, kind) {
      if (!history.has(at)) history.set(at, []);
      history.get(at).push({ kind, previous: edits.get(at) });
    }
    let mode = '', color = '#ec394d', penWidth = 3;
    function zoomPhoto() {
      const scale = Number(fit.value);
      img.style.width = scale ? Math.round(img.naturalWidth * scale) + 'px' : '';
      viewport.classList.toggle('zoomed', !!scale);
      viewport.scrollLeft = (viewport.scrollWidth-viewport.clientWidth)/2;
      viewport.scrollTop = (viewport.scrollHeight-viewport.clientHeight)/2;
    }
    const scales = q('.photo-scales');
    fit.popoverTargetElement = scales;
    const choices = [['0','화면에 맞춤'], ['0.5','50%'], ['1','원본 크기'], ['1.5','150%'], ['2','200%']];
    function setScale(value) {
      fit.value = value;
      fit.firstElementChild.textContent = choices.find(([n]) => n === value)[1];
      for (const b of scales.children) b.setAttribute('aria-checked', String(b.value === value));
      zoomPhoto();
    }
    for (const [value,label] of choices) {
      const b = document.createElement('button');
      b.setAttribute('role','menuitemradio');
      b.value = value;
      b.setAttribute('aria-checked',String(value === '0'));
      b.innerHTML = label + icon('check');
      b.onclick = () => { scales.hidePopover(); setScale(value); fit.focus({preventScroll:true}); };
      scales.append(b);
    }
    fit.value = '0';
    scales.onbeforetoggle = e => {
      const open = e.newState === 'open';
      fit.setAttribute('aria-expanded',String(open));
      if (!open) return;
      const r = fit.getBoundingClientRect();
      scales.style.left = Math.max(8, Math.min(innerWidth-186,r.right-178))+'px';
      scales.style.top = (r.bottom+7)+'px';
      scales.style.maxHeight = Math.max(40, innerHeight-r.bottom-16)+'px';
    };
    scales.ontoggle = e => {
      if (e.newState === 'open') scales.querySelector('[aria-checked=true]').focus({preventScroll:true});
    };
    scales.onkeydown = e => {
      if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const buttons = [...scales.children];
      buttons[(buttons.indexOf(document.activeElement)+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length].focus();
    };
    q('.photo-full').onclick = () => document.fullscreenElement === el ? document.exitFullscreen() : el.requestFullscreen();
    el.onfullscreenchange = () => {
      const b = q('.photo-full'), full = document.fullscreenElement === el;
      b.title = full ? '전체 화면 종료' : '전체 화면';
      b.setAttribute('aria-label', b.title);
      b.innerHTML = full ? glyph('M3 14h7v7 M21 10h-7V3') : icon('expand');
    };
    q('.photo-download').onclick = () => q('.lb-save').click();
    const img = q('img'), ink = q('canvas'), ctx = ink.getContext('2d');
    const marks = new Map();
    let strokes, line;
    Object.assign(LB, { list, idx, dirty: () => marks.size > 0 || edits.size > 0 });
    function redraw() {
      ctx.clearRect(0, 0, ink.width, ink.height);
      ctx.lineWidth = Math.max(2, Math.max(ink.width, ink.height) / 300);
      ctx.lineCap = ctx.lineJoin = 'round';
      for (const stroke of strokes) {
        ctx.lineWidth = stroke.width;
        ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
        if (stroke.note) {
          const [x,y] = stroke.points[0], font = stroke.width * 6;
          ctx.font = '600 ' + font + 'px sans-serif';
          const width = Math.min(ink.width, ctx.measureText(stroke.note).width + font);
          const left = Math.max(0, Math.min(ink.width-width,x)), top = Math.max(0,Math.min(ink.height-font*1.6,y));
          ctx.fillStyle = '#fff6bf'; ctx.fillRect(left,top,width,font*1.6);
          ctx.fillStyle = '#27231e'; ctx.fillText(stroke.note,left+font/2,top+font*1.15,Math.max(1,width-font));
          continue;
        }
        ctx.strokeStyle = stroke.color;
        ctx.beginPath();
        for (const [x,y] of stroke.points) ctx.lineTo(x,y);
        ctx.stroke();
      }
      if (strokes.length) marks.set(idx, strokes); else marks.delete(idx);
      q('.lb-undo').disabled = !history.get(idx)?.length;
      q('.photo-bg').setAttribute('aria-pressed', String(!!edits.get(idx)?.url));
      if (!opt.space) q('.lb-send').disabled = !strokes.length && !edits.has(idx);
    }
    function show() {
      const im = list[idx];
      line = null;
      strokes = marks.get(idx) || [];
      ink.hidden = true;
      img.onload = () => {
        ink.width = img.naturalWidth; ink.height = img.naturalHeight;
        ink.hidden = false; zoomPhoto(); redraw();
      };
      img.src = edits.get(idx)?.url || im.url;
      q('.lb-name').textContent = im.name || '사진';
      q('.lb-count').textContent = list.length > 1 ? (idx + 1) + ' / ' + list.length : '';
      el.querySelectorAll('.lb-nav').forEach(b => b.hidden = list.length < 2);
    }
    LB.go = d => { if (list.length > 1) { LB.idx = idx = (idx + d + list.length) % list.length; setScale('0'); selectTool(''); show(); } };
    q('.lb-prev').onclick = () => LB.go(-1);
    q('.lb-next').onclick = () => LB.go(1);
    function selectTool(next) {
      mode = next;
      el.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
      ink.classList.toggle('drawing', ['draw','erase','note'].includes(mode));
      options.hidden = !mode;
      options.replaceChildren();
      if (mode === 'draw' || mode === 'erase') {
        options.innerHTML = `<input type="color" aria-label="펜 색상" value="${color}"><label>굵기 <input type="range" min="1" max="14" value="${penWidth}" aria-label="굵기"></label>`;
        q('[type=color]').hidden = mode === 'erase';
        q('[type=color]').oninput = e => color = e.target.value;
        q('[type=range]').oninput = e => penWidth = +e.target.value;
      } else if (mode === 'note') {
        options.innerHTML = '<input class="photo-note" placeholder="메모 입력 후 사진을 클릭하세요" maxlength="80" aria-label="메모">';
        q('.photo-note').focus();
      } else if (mode === 'size') {
        const width = edits.get(idx)?.width || img.naturalWidth;
        options.innerHTML = `<label>너비 <input type="number" min="1" max="8192" value="${width}"> px</label><span></span><button>적용</button>`;
        const field = options.querySelector('input');
        const height = () => Math.max(1, Math.round(field.valueAsNumber * img.naturalHeight/img.naturalWidth));
        field.oninput = () => options.querySelector('span').textContent = field.value ? '× ' + height() + ' px' : '';
        field.oninput();
        options.querySelector('button').onclick = () => {
          if (!field.value || !field.reportValidity() || height()>8192 || height()*field.valueAsNumber>32000000) return actionNotice('크기를 줄여 주세요', false);
          remember(idx,'size');
          edits.set(idx, {...edits.get(idx),width:field.valueAsNumber});
          selectTool(''); redraw(); actionNotice('저장 크기 적용됨');
        };
      }
    }
    el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => selectTool(mode === b.dataset.mode ? '' : b.dataset.mode));
    q('.photo-size').onclick = () => selectTool(mode === 'size' ? '' : 'size');
    q('.photo-bg').onclick = async e => {
      const at = idx, b = e.currentTarget;
      b.disabled = true;
      try {
        const edit = {...edits.get(at)};
        if (edit.url) delete edit.url;
        else {
          const r = await window.poly.imageExport({dataUrl:list[at].url});
          if (!r?.b64) return actionNotice(r?.error || '배경을 제거하지 못했어요', false);
          edit.url = 'data:image/png;base64,' + r.b64;
        }
        remember(at,'bg');
        if (edit.url || edit.width) edits.set(at,edit); else edits.delete(at);
        if (at === idx && el.isConnected) show();
      } catch { actionNotice('배경을 제거하지 못했어요', false); }
      finally { b.disabled = false; }
    };
    q('.lb-undo').onclick = () => {
      const action = history.get(idx)?.pop();
      if (!action) return;
      if (action.kind === 'stroke') { strokes.pop(); redraw(); return; }
      if (action.previous) edits.set(idx,action.previous); else edits.delete(idx);
      if (mode === 'size') selectTool('');
      if (action.kind === 'bg') show(); else redraw();
    };
    function point(e) {
      const r = ink.getBoundingClientRect();
      return [(e.clientX-r.left)*ink.width/r.width, (e.clientY-r.top)*ink.height/r.height];
    }
    ink.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      ink.setPointerCapture(e.pointerId);
      const ratio = ink.width / ink.getBoundingClientRect().width;
      if (mode === 'note') {
        const note = q('.photo-note').value.trim();
        if (!note) return q('.photo-note').focus();
        remember(idx,'stroke');
        strokes.push({ note, width: 2.5*ratio, points:[point(e)] });
        selectTool(''); redraw(); return;
      }
      line = { color, erase:mode === 'erase', width:ratio*penWidth*(mode === 'erase'?5:1), points:[point(e),point(e)] };
      remember(idx,'stroke');
      strokes.push(line); redraw();
    };
    ink.onpointermove = e => {
      if (line && ink.hasPointerCapture(e.pointerId)) { line.points.push(point(e)); redraw(); }
    };
    ink.onlostpointercapture = () => { line = null; };
    function composite() {
      const c = document.createElement('canvas');
      c.width = edits.get(idx)?.width || img.naturalWidth;
      c.height = Math.max(1,Math.round(c.width * img.naturalHeight/img.naturalWidth));
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0,c.width,c.height); g.drawImage(ink, 0, 0,c.width,c.height);
      return c;
    }
    if (opt.fromChat) {
      const prompt = q('.photo-prompt input'), send = q('.photo-prompt button');
      prompt.oninput = () => send.disabled = !prompt.value.trim();
      q('.photo-prompt').onsubmit = async e => {
        e.preventDefault();
        if (state.running || ink.hidden) return actionNotice('잠시 후 다시 시도해 주세요',false);
        if (send.disabled || !prompt.value.trim()) return;
        const text = prompt.value.trim(), im = list[idx];
        const url = marks.has(idx) || edits.has(idx) ? composite().toDataURL('image/png') : im.url;
        if ([...marks.keys(),...edits.keys()].some(k=>k!==idx) && !window.confirm('현재 사진만 전송하고 다른 사진의 편집을 버릴까요?')) return;
        marks.clear(); edits.clear(); closeLightbox();
        await submit(text, [], [{ name:im.name || '사진', ...await resizeUrl(url, IMG_MAX_TOK) }]);
      };
    }
    function attach(marked) {
      if (state.images.length >= MAX_IMAGES) return window.alert('사진은 ' + MAX_IMAGES + '장까지 첨부할 수 있어요.');
      const im = list[idx];
      const item = marked ? { name: '수정 위치 표시.png', url: composite().toDataURL('image/png') } : { name: im.name || '사진', url: im.url };
      state.images.push(item); renderImages();
      if (marked) { history.delete(idx); marks.delete(idx); edits.delete(idx); strokes = []; show(); }
      if (!marks.size && !edits.size) { closeLightbox(); els.input.focus(); }
      flash('입력창에 첨부했습니다');
    }
    if (!opt.space) q('.lb-send').onclick = () => attach(true);
    if (q('.lb-att')) q('.lb-att').onclick = () => attach(false);
    q('.lb-save').onclick = e => pictureAction(e.currentTarget, composite, list[idx].name, true);
    q('.lb-copy').onclick = e => pictureAction(e.currentTarget, composite, list[idx].name, false);
    q('.lb-stage').oncontextmenu = e => {
      e.preventDefault(); e.stopPropagation();
      const menu = q('.detail-menu');
      if (!menu.matches(':popover-open')) menu.showPopover();
      positionPhotoMenu(menu, e);
    };
    show();
  }
  function closeLightbox() {
    if (!LB) return true;
    if (LB.dirty?.() && !window.confirm('저장하지 않은 표시가 있어요. 버리고 닫을까요?')) return false;
    const { el, focus } = LB;
    LB = null;
    el.remove();
    focus?.focus({ preventScroll: true });
    return true;
  }
  document.addEventListener('keydown', (e) => {
    if (!LB || LB.el.querySelector(':popover-open')) return;
    if (LB.el.classList.contains('photo-view') && e.key !== 'Escape' && e.target.closest?.('input, select')) return;
    if (e.target.closest?.('.lb-filename')) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); LB.el.querySelector('.lb-filename [type=button]').click(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeLightbox(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); LB.go(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); LB.go(1); }
  }, true);
  // 보낼 때 영상은 장면 사진들로 펼친다
  const takeImages = async () => { const x = state.images; state.images = []; renderImages();
    if (x.some((im) => im.video && im.audioState === 'run')) { flash('영상 소리를 받아쓰는 중입니다. 끝나면 보냅니다 (영상이 길면 몇 분 걸려요)'); try { els.status.querySelector('span').textContent = '영상 소리 받아쓰는 중…'; } catch { /* 없음 */ } }
    await Promise.all(x.filter((im) => im.video && im.audioP).map((im) => im.audioP.catch(() => {})));
    const flat = x.flatMap((im) => im.video ? im.frames.map((fr, k) => ({ name: `${im.name} 장면${k + 1} (${fr.t.toFixed(1)}초)`, url: fr.url, video: im.name, frame: true, ...(k === 0 && im.audio ? { audio: im.audio } : {}), ...(k === 0 && im.vpath ? { videoPath: im.vpath } : {}) })) : [im]);
    if (!flat.length) return flat;
    // 장수가 많으면 한 장당 몫을 줄인다. 영상 장면은 사진의 절반 몫.
    const w = flat.reduce((n, im) => n + (im.frame ? 0.5 : 1), 0); const per = Math.max(IMG_MIN_TOK, Math.min(IMG_MAX_TOK, Math.floor(IMG_BUDGET() / w)));
    return Promise.all(flat.map(async (im) => ({ ...im, ...(await resizeUrl(im.url, im.frame ? Math.max(IMG_MIN_TOK, per / 2) : per)) })));
  };
  document.addEventListener('keydown', (e) => { if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === 'u' || e.key === 'U')) { e.preventDefault(); filePicker.click(); } });
  els.input.addEventListener('paste', (e) => {
    const fs = [...(e.clipboardData ? e.clipboardData.items : [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
    if (fs.length) { e.preventDefault(); addAny(fs); }
  });

  // ---- (5) 프로젝트 규칙 파일 ----
  async function openRules(folder) {
    const f = folder || (state.current && state.current.folder);
    if (!f) { flash('먼저 프로젝트 폴더를 연결하세요'); return; }
    const r = await window.poly.rulesOpen(f);
    if (r && r.error) flash('규칙 파일을 열지 못했습니다: ' + r.error);
    else if (r) { flash(r.created ? `${r.file} 를 만들었습니다. 편집기에서 규칙을 적고 저장하세요` : `${r.file} 를 열었습니다`); state.rulesCache = null; syncRules(); }
  }
  async function syncRules() {
    const f = state.current && state.current.folder;
    if (!f) return;
    const r = await window.poly.rulesGet(f);
    els.folder.title = `${f}${r ? '\n규칙 파일: ' + r.name + ' (대화·작업마다 적용)' : ''}\n클릭: 폴더 변경 · 우클릭: 연결 해제`;
    els.folder.classList.toggle('has-rules', !!r);
  }

  // ---- (6) @파일 지정과 / 명령어 ----
  const fileCache = new Map();
  function filesOf(f) {
    const hit = fileCache.get(f);
    if (hit && hit.until > Date.now()) return hit.request;
    const entry = { until: Infinity };
    const release = () => {
      if (fileCache.get(f) === entry) fileCache.delete(f);
    };
    entry.request = window.poly.listFiles(f).then(list => {
      if (fileCache.get(f) === entry) {
        entry.until = Date.now() + 30000;
        setTimeout(release, 30000);
      }
      return list;
    }, error => { release(); throw error; });
    fileCache.set(f, entry);
    return entry.request;
  }
  async function projectFiles() { const f = state.current && state.current.folder; return f ? filesOf(f) : []; }
  // 12-07 프로젝트에 함께 붙인 폴더들 [{ path, name }]
  function extraRoots(chat = state.current) { if (window.__extraTest) return window.__extraTest.map((x) => ({ path: x, name: baseName(x) })); const p = chat && chat.folder && state.projects.find((x) => x.path === chat.folder); return ((p && p.extra) || []).map((x) => ({ path: x, name: baseName(x) })); }
  const COMMANDS = [
    { cmd: '/new', desc: '새 대화', run: () => { if (!state.running) newChat(state.current && state.current.folder ? state.current.folder : null); } },
    { cmd: '/compact', desc: '앞부분을 요약해 이 대화 안에서 압축', run: () => { if (!state.running && state.current && state.current.messages.length) compactInPlace(state.current, 'manual'); } },
    { cmd: '/continue', desc: '요약을 들고 밑에 이어지는 대화로 넘기기', run: () => { if (!state.running && state.current && state.current.messages.length) continueInChild(state.current, 'manual'); } },
    { cmd: '/fork', desc: '이 대화를 갈래로 복사', run: () => { const c = state.current; if (c && c.messages.length) forkChat(c, c.messages.length - 1); } },
    { cmd: '/rules', desc: '프로젝트 규칙 파일(POLYCHROME.md) 열기', run: openRules },
    { cmd: '/files', desc: '파일 트리 열기', run: () => openSide('files') },
    { cmd: '/changes', desc: '이 대화의 변경 사항 보기', run: () => openSide('changes') },
    { cmd: '/pet', desc: 'Jade Orb 모드 켜기/끄기 (Alt+J 부르기 · Alt+M 말하기)', run: () => { window.poly.petToggle().then((on) => flash(on ? 'Jade Orb 모드를 켰습니다' : 'Jade Orb 모드를 껐습니다')); } },
    { cmd: '/kb', desc: '자료 창고 열기', run: () => openSide('kb') },
    { cmd: '/preview', desc: '미리 보기 열기', run: () => openSide('preview') },
    { cmd: '/settings', desc: '설정 창 열기 (Ctrl+,)', run: () => openSettings('general') },
    { cmd: '/mcp', desc: 'MCP 서버·플러그인 설정', run: () => openMcp() },
    { cmd: '/phone', desc: '휴대폰 연결(원격 지시)', run: () => openPhone() },
    { cmd: '/attach', desc: '파일 또는 사진 추가 (Ctrl+U)', run: () => filePicker.click() },
    { cmd: '/camera', desc: '카메라로 사진 찍어 첨부', run: () => openCamera() },
    { cmd: '/effort', desc: '생각 정도: /effort low · medium · high', arg: ['low', 'medium', 'high'], run: (a) => setEffort(a) },
    { cmd: '/model', desc: '모델 선택 · chroma 또는 luma', arg: () => models().map(h => h.id), run: a => { if (!window.PolyApp.setHead(a)) flash('Chroma 또는 Luma를 선택하세요.'); } },
  ];
  // 12-07 플러그인 명령어: 고르면 플러그인의 글 틀을 입력창에 넣는다({input} 자리에 커서)
  async function refreshPluginCommands() {
    let list = []; try { list = await window.poly.pluginCommands(); } catch { /* 없음 */ }
    for (let i = COMMANDS.length - 1; i >= 0; i--) if (COMMANDS[i].plugin) COMMANDS.splice(i, 1);
    (Array.isArray(list) ? list : []).forEach((c) => { if (COMMANDS.some((x) => x.cmd === c.cmd)) return; COMMANDS.push({ cmd: c.cmd, desc: `${c.desc || c.plugin} · 플러그인`, plugin: true, run: () => { const k = c.prompt.indexOf('{input}'); els.input.value = c.prompt.replace('{input}', ''); autosize(); els.input.focus(); const pos = k >= 0 ? k : els.input.value.length; els.input.setSelectionRange(pos, pos); } }); });
  }
  refreshPluginCommands();
  // 12-07 MCP 서버·플러그인 창. 서버는 에이전트가 프로젝트 작업 중에 쓰고, 부를 때마다 승인을 받는다
  function renderMcpPane(c, setSum) {
    c.innerHTML = `<details class="set-fold" open><summary><span>서비스 연결</span><em class="set-cnt mcp-fc"></em></summary><div class="set-fold-b"><div class="pe-box mcp-presets"></div></div></details>
      <details class="set-fold"><summary><span>디렉터리 찾아보기</span><em class="set-cnt mcp-dc"></em></summary><div class="set-fold-b"><form class="mcp-add mcp-dsearch"><input class="mcp-dq" type="text" placeholder="서비스 이름으로 찾기 (예: slack, postgres, github)" spellcheck="false"><button type="submit" class="dlg-btn sm">찾기</button></form><div class="pe-box mcp-dir"></div></div></details>
      <details class="set-fold"><summary><span>MCP 서버</span><em class="set-cnt mcp-sc"></em></summary><div class="set-fold-b">
        <div class="pe-box mcp-servers"></div>
        <form class="mcp-add"><input class="mcp-name" type="text" placeholder="이름 (선택)" maxlength="40" spellcheck="false"><input class="mcp-cmd" type="text" aria-label="서버 연결 정보" placeholder="HTTPS 주소, 설정 JSON 또는 실행 명령" spellcheck="false"><button type="submit" class="dlg-btn sm">추가</button></form></div></details>
      <details class="set-fold"><summary><span>플러그인</span><em class="set-cnt mcp-pc"></em></summary><div class="set-fold-b">
        <div class="pe-box mcp-plugins"></div>
        <div class="mcp-ph"><button type="button" class="dlg-btn sm mcp-pdir">플러그인 폴더 열기</button></div></div></details>
      <div class="mcp-note">연결한 도구는 에이전트가 프로젝트 작업 중에 쓸 수 있고, 쓸 때마다 승인을 받습니다. 서버는 필요할 때만 켜집니다.</div>`;
    setSum('불러오는 중…');
    const sw = (on, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'kb-sw'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on)); b.innerHTML = '<i></i>'; b.addEventListener('click', fn); return b; };
    const row = (title, sub) => { const r = document.createElement('div'); r.className = 'pe-row mcp-row'; r.innerHTML = `<span class="pe-ic">${icon('plug')}</span><span class="pe-t"><b></b><small></small></span><span class="mcp-acts"></span>`; r.querySelector('b').textContent = title; r.querySelector('small').textContent = sub; return r; };
    const mkBtn = (txt, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'dlg-btn sm' + (cls ? ' ' + cls : ''); b.textContent = txt; b.addEventListener('click', fn); return b; };
    // 토큰 같은 입력 칸이 있으면 칸을 채운 뒤 연결, 없으면 바로 연결(로그인은 브라우저에서)
    const connectCtl = (a, fields, label, run) => {
      const inps = (fields || []).map((f) => { const i = document.createElement('input'); i.type = 'password'; i.className = 'mcp-tok'; i.placeholder = f.label; i.spellcheck = false; i.autocomplete = 'off'; a.appendChild(i); return [f, i]; });
      a.appendChild(mkBtn(label, '', async (e) => {
        const values = {}; for (const [f, i] of inps) { if (!i.value.trim()) { i.focus(); return; } values[f.key] = i.value.trim(); }
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = inps.length ? '연결 중…' : '브라우저에서 로그인…'; await run(values);
      }));
    };
    const bridgeLabel=x=>!x?.ok?'연결 확인 실패':x.bridge==='connected'?'편집 연결됨':x.bridge==='offline'?'편집 연결 대기':'편집 확인 필요';
    const connectionNotice=(p,x)=>p.id==='figma'
      ? (!x?.ok?'Figma 연결을 확인하지 못했어요.':x.bridge==='connected'?'Figma 편집 연결을 확인했어요.':'Figma 설정을 저장했어요. 편집할 파일에서 Desktop Bridge를 실행해 주세요.')
      : x?.ok?`${p.name} 연결됨 · 도구 ${x.tools}개`:x?.error||'연결하지 못했습니다';
    const drawPresets = async () => {
      const P = await window.poly.mcpPresets(); const box = c.querySelector('.mcp-presets'); if (!box) return; box.innerHTML = '';
      c.querySelector('.mcp-fc').textContent = P.filter((p) => p.login === 'ok').length ? `${P.filter((p) => p.login === 'ok').length}개 연결됨` : '';
      let cat = '';
      P.forEach((p) => {
        if (p.cat !== cat) { cat = p.cat; const h = document.createElement('div'); h.className = 'mcp-cat'; h.textContent = cat; box.appendChild(h); }
        const r = row(p.name, p.desc); const a = r.querySelector('.mcp-acts'); r.classList.add('mcp-preset');
        r.querySelector('.pe-ic').innerHTML=serviceMark(p.id);
        if(c.dataset.service===p.id){
          r.classList.add('service-focus');
          requestAnimationFrame(()=>r.scrollIntoView({block:'center'}));
          delete c.dataset.service;
        }
        if(p.id==='figma'||p.id==='slack'){
          const help=document.createElement('details');
          help.className='service-help';
          help.innerHTML=p.id==='figma'
            ? '<summary>편집 설정 방법</summary><ol><li>Figma를 연결하면 Figma Console MCP가 함께 실행돼요.</li><li>Figma 데스크톱 앱에서 플러그인 → 개발 → 매니페스트에서 플러그인 가져오기를 선택하세요. 처음 한 번만 하면 돼요.<code>%USERPROFILE%\\.figma-console-mcp\\plugin\\manifest.json</code></li><li>편집할 파일을 열고 Desktop Bridge를 실행하세요.</li></ol>'
            : '<summary>연결 방법</summary><p>Slack 앱 설정의 OAuth &amp; Permissions에서 xoxp-로 시작하는 User OAuth Token을 복사해 입력하세요.</p>';
          const guide = help.lastElementChild;
          guide.className = 'service-guide';
          guide.id = 'guide-' + p.id;
          help.querySelector('summary').setAttribute('aria-controls', guide.id);
          r.append(guide);
          a.append(help);
        }
        if(p.id==='figma'){
          if(p.login==='ok'&&!p.updateFigma){
            const check=mkBtn('편집 연결 확인','',async()=>{
              check.disabled=true; check.textContent='확인 중…';
              const result=await window.poly.mcpTest(p.serverId).catch(()=>null);
              check.textContent=bridgeLabel(result);check.disabled=false;
              check.classList.toggle('ok',result?.bridge==='connected');
              if(result?.bridge!=='connected')r.querySelector('.service-help').open=true;
            });
            check.title='클릭해서 Desktop Bridge 연결 다시 확인';
            a.appendChild(check);
          }
          if(p.updateFigma)a.appendChild(mkBtn('연결 업데이트','',async()=>{
            const x=await window.poly.mcpConnect('figma',{});
            flash(connectionNotice(p,x));draw();
          }));
        }
        if (p.login === 'ok') { if(p.id!=='figma'){a.appendChild(mkBtn('연결됨', 'ok', () => {})); a.lastChild.disabled = true;} if (p.serverId) a.appendChild(mkBtn('해제', '', async () => { await window.poly.mcpRemove(p.serverId); draw(); })); }
        else connectCtl(a, p.fields, p.login === 'need' ? '로그인' : '연결', async (values) => {
          const x = await window.poly.mcpConnect(p.id, p.fields.length ? { values } : {});
          flash(connectionNotice(p,x)); draw();
        });
        box.appendChild(r);
      });
    };
    // 공식 MCP 디렉터리 검색: 원격 주소가 있으면 그것으로, 없으면 npm 패키지로 연결한다
    const dirRun = async (q) => {
      const box = c.querySelector('.mcp-dir'), cnt = c.querySelector('.mcp-dc'); box.innerHTML = '<div class="mcp-empty">찾는 중…</div>';
      const x = await window.poly.mcpSearch(q); box.innerHTML = '';
      if (!x || x.error) { box.innerHTML = '<div class="mcp-empty"></div>'; box.firstChild.textContent = (x && x.error) || '찾지 못했어요'; return; }
      cnt.textContent = x.items.length ? `${x.items.length}개` : ''; if (!x.items.length) { box.innerHTML = '<div class="mcp-empty">결과가 없어요</div>'; return; }
      x.items.forEach((it) => {
        const r = row(it.name, `${it.desc}\n${it.url ? '원격 · ' + it.url : 'npm · ' + it.pkg}`); const a = r.querySelector('.mcp-acts');
        connectCtl(a, it.fields, '연결', async (values) => {
          const y = await window.poly.mcpConnectEntry(it, values);
          if (y && y.ok) flash(`${it.name} 연결됨 · 도구 ${y.tools}개`); else flash((y && y.error) || '연결하지 못했습니다'); draw();
        });
        box.appendChild(r);
      });
    };
    c.querySelector('.mcp-dsearch').addEventListener('submit', (e) => { e.preventDefault(); dirRun(c.querySelector('.mcp-dq').value); });
    c.querySelector('details:nth-of-type(2)').addEventListener('toggle', function once(e) { if (e.target.open && !c.querySelector('.mcp-dir').children.length) dirRun(''); });
    const draw = async () => {
      atCache.L=null;
      drawPresets();
      const L = await window.poly.mcpList(); if (!L || L.error) { flash((L && L.error) || '목록을 읽지 못했습니다'); setSum('목록을 읽지 못했습니다'); return; }
      const on = L.servers.filter((s) => s.enabled).length, tools = L.servers.reduce((n, s) => n + (s.running ? s.tools.length : 0), 0), errs = L.servers.filter((s) => s.error).length, pOn = L.plugins.filter((p) => p.on).length;
      setSum(!L.servers.length && !L.plugins.length ? '연결한 서버와 플러그인이 없습니다' : [`서버 ${on}개 켜짐`, tools ? `도구 ${tools}개` : '', pOn ? `플러그인 ${pOn}개 켜짐` : '', errs ? `오류 ${errs}개` : ''].filter(Boolean).join(' · '));
      c.querySelector('.mcp-sc').textContent = L.servers.length ? `${L.servers.length}개` : '없음';
      c.querySelector('.mcp-pc').textContent = L.plugins.length ? `${L.plugins.length}개` : '없음';
      const sb = c.querySelector('.mcp-servers'); sb.innerHTML = '';
      if (!L.servers.length) sb.innerHTML = '<div class="mcp-empty">아래에 연결 정보를 입력해 첫 서버를 추가하세요.</div>';
      L.servers.forEach((s) => {
        const st = s.error ? `오류: ${s.error}` : s.running ? `도구 ${s.tools.length}개${s.tools.length ? ' · ' + s.tools.slice(0, 4).map((t) => t.name).join(', ') + (s.tools.length > 4 ? ' …' : '') : ''}` : s.enabled ? '쉬는 중 (쓸 때 켜짐)' : '꺼짐';
        const r = row(s.name + (s.plugin ? ' (플러그인)' : ''), `${st}\n${s.command}`); r.title = s.command; if (s.error) r.classList.add('err');
        const a = r.querySelector('.mcp-acts');
        const t = document.createElement('button'); t.type = 'button'; t.className = 'dlg-btn sm'; t.textContent = '시험'; t.disabled = !s.enabled;
        t.addEventListener('click', async () => { t.disabled = true; t.textContent = '켜는 중…'; const x = await window.poly.mcpTest(s.id); if (x && x.ok) flash(`${s.name}: 도구 ${x.tools}개`); else flash((x && x.error) || '켜지 못했습니다'); draw(); }); // 원격 서버는 이때 브라우저 로그인이 열린다
        if (s.remote && s.login === 'need') { t.textContent = '로그인'; }
        a.appendChild(t);
        if (!s.plugin) {
          a.appendChild(sw(s.enabled, async () => { await window.poly.mcpSetOn(s.id, !s.enabled); draw(); }));
          const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'icon-btn'; rm.title = '빼기'; rm.setAttribute('aria-label', '빼기'); rm.innerHTML = icon('x');
          rm.addEventListener('click', async () => { if (rm.dataset.arm !== '1') { rm.dataset.arm = '1'; rm.classList.add('danger'); rm.title = '한 번 더 누르면 뺍니다'; flash('한 번 더 누르면 뺍니다'); return; } await window.poly.mcpRemove(s.id); draw(); });
          a.appendChild(rm);
        }
        sb.appendChild(r);
      });
      const pb = c.querySelector('.mcp-plugins'); pb.innerHTML = '';
      if (!L.plugins.length) pb.innerHTML = '<div class="mcp-empty">plugin.json이 들어 있는 폴더를 플러그인 폴더에 넣어 주세요.</div>';
      L.plugins.forEach((p) => {
        const r = row(p.name, p.broken || [p.description, p.commands.length ? `명령어 ${p.commands.map((x) => x.cmd).join(' ')}` : '', p.servers ? `서버 ${p.servers}개` : ''].filter(Boolean).join(' · ') || '설명 없음');
        if (p.broken) r.classList.add('err');
        else r.querySelector('.mcp-acts').appendChild(sw(p.on, async () => { await window.poly.pluginSetOn(p.id, !p.on); await refreshPluginCommands(); draw(); }));
        pb.appendChild(r);
      });
    };
    c.querySelector('.mcp-add').addEventListener('submit', async (e) => {
      e.preventDefault(); const name = c.querySelector('.mcp-name'), cmd = c.querySelector('.mcp-cmd');
      if (!cmd.value.trim()) { cmd.focus(); return; }
      const r = await window.poly.mcpAdd({ name: name.value.trim(), command: cmd.value.trim() }); if (r && r.error) { flash(r.error); return; } flash(r.added ? `${r.added}개 서버를 추가했어요` : '이미 있는 서버예요');
      name.value = ''; cmd.value = ''; draw();
    });
    c.querySelector('.mcp-pdir').addEventListener('click', () => window.poly.pluginOpenDir());
    draw();
  }
  const openMcp = () => openSettings('mcp');

  // 12-07 메인 설정 창: 왼쪽 분류(일반 · MCP·플러그인 · 휴대폰 연결 · 키보드 단축키) + 오른쪽. 각 분류는 맨 위 한 줄 요약, 자세한 건 접어 둔다.
  const SHORTCUTS = [
    ['대화', [['새 시크릿 대화', 'Ctrl+Shift+N'], ['대화 검색', 'Ctrl+K'], ['왼쪽 목록 접기·펴기', 'Ctrl+B'], ['음성 대화', 'Ctrl+Shift+Space']]],
    ['화면', [['설정', 'Ctrl+,'], ['키보드 단축키', 'Ctrl+/'], ['변경 사항·파일 패널', 'Ctrl+.'], ['파일·사진 추가', 'Ctrl+U']]],
    ['입력창', [['보내기', 'Enter'], ['줄바꿈', 'Shift+Enter'], ['답하는 중 대기열에 넣기', 'Ctrl+Enter'], ['명령어 목록', '/'], ['파일·플러그인 붙이기', '@'], ['다음 할 일 추천 채우기', 'Tab'], ['닫기·중단', 'Esc']]],
  ];
  const THEME_NAME = { auto: '자동', light: '라이트', dark: '다크' };
  const readingOptions = {
    font: {title:'글자 크기',values:[13,15,17,19],labels:['13','15','17','19']},
    leading: {title:'줄 간격',values:[1.5,1.72,2],labels:['좁게','기본','넓게']}
  };
  function applyReading() {
    for (const [key,opt] of Object.entries(readingOptions)) {
      const index=Number(pref.get('poly.read.'+key,'1'));
      document.documentElement.style.setProperty('--chat-'+key,(opt.values[index]??opt.values[1])+(key==='font'?'px':''));
    }
  }
  applyReading();
  function applyDisplayPrefs(){
    for(const key of ['prompts','chatWidth'])
      document.documentElement.dataset[key]=pref.get('poly.'+key,'normal');
  }
  applyDisplayPrefs();
  function addPreferences(c,rows){
    for(const [key,title,hint,choices] of rows){
      const row=document.createElement(choices?'div':'label');
      row.className='set-row';
      row.innerHTML='<span class="pe-t"><b>'+title+'</b><small>'+hint+'</small></span>';
      function save(value){
        pref.set('poly.'+key,value);
        applyDisplayPrefs();
        if(key==='followUp'||key==='ghostModel')refreshGhost();
      }
      if(choices){
        const group=document.createElement('div');
        group.className='seg';
        group.setAttribute('role','group');
        group.setAttribute('aria-label',title);
        const paint=()=>Array.from(group.children).forEach(b=>b.setAttribute('aria-pressed',String(b.value===pref.get('poly.'+key,'normal'))));
        for(const [value,label] of Object.entries(choices)){
          const b=document.createElement('button');
          b.value=value;b.textContent=label;b.onclick=()=>{save(value);paint()};
          group.append(b);
        }
        paint();row.append(group);
      }else{
        const toggle=document.createElement('input');
        toggle.type='checkbox';toggle.setAttribute('role','switch');
        toggle.checked=pref.get('poly.'+key,'1')==='1';
        toggle.onchange=()=>save(toggle.checked?'1':'0');
        row.append(toggle);
      }
      c.append(row);
    }
  }
  function renderChatPane(c,setSum){
    setSum('대화 폭과 입력창에 표시할 제안을 선택하세요.');
    addPreferences(c,[['chatWidth','대화 폭','넓은 창에서 메시지 한 줄의 길이를 조절해요.',{compact:'좁게',normal:'기본',wide:'넓게'}]]);
    c.insertAdjacentHTML('beforeend','<div class="set-group-label">질문 제안</div>');
    addPreferences(c,[
      ['prompts','새 대화 추천','시작 화면에 예시 질문을 표시해요.'],
      ['followUp','후속 질문 제안','답변 후 입력창에 다음 질문을 제안해요. Tab으로 입력할 수 있어요.'],
      ['ghostModel','모델로 제안 다듬기','최근 대화를 바탕으로 후속 질문을 다듬어요.']
    ]);
    const [,follow,model]=c.querySelectorAll('input');
    const sync=()=>model.disabled=!follow.checked;
    follow.addEventListener('change',sync);sync();
  }
  function renderGeneralPane(c, setSum) {
    const sum = () => setSum('변경한 설정은 이 기기에 자동으로 저장돼요.');
    c.innerHTML = `<div class="set-row"><span class="pe-t"><b>표시 이름</b><small>왼쪽 아래와 프로필 메뉴에 나오는 이름</small></span><input class="set-name" type="text" maxlength="24" autocomplete="off" spellcheck="false" aria-label="표시 이름"></div>
      <div class="set-row"><span class="pe-t"><b>테마</b><small>자동은 컴퓨터 설정을 따릅니다</small></span><div class="seg theme-seg"><button type="button" data-v="auto">자동</button><button type="button" data-v="light">라이트</button><button type="button" data-v="dark">다크</button></div></div>
      <label class="set-row"><span class="pe-t"><b>생성 품질 묻기</b><small>음악과 3D 생성 전에 품질을 선택합니다</small></span><input class="quality-ask-setting" type="checkbox"></label>
      <section class="set-row reading-card">
        <div class="reading-heading"><b>대화 가독성</b><button type="button" class="reading-reset" title="글자 크기 15, 줄 간격 기본으로 복원"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 2 8"/></svg>기본값 복원</button></div>
        ${Object.entries(readingOptions).map(([key,opt])=>`<div><b>${opt.title}</b><div class="seg" role="group" aria-label="${opt.title}" data-reading="${key}">${opt.labels.map(label=>`<button>${label}</button>`).join('')}</div></div>`).join('')}
        <div class="reading-preview"><strong>Polychrome</strong><p>이 크기와 간격으로 대화가 표시돼요.<br>편하게 읽을 수 있도록 조절해 보세요.</p></div>
      </section>`;
    const qualityAsk = c.querySelector('.quality-ask-setting');
    qualityAsk.checked = pref.get('poly.qualityAsk', true) !== false;
    qualityAsk.onchange = () => pref.set('poly.qualityAsk', qualityAsk.checked);
    function refresh() {
      applyReading();
      c.querySelector('.reading-reset').disabled=Object.keys(readingOptions).every(key=>pref.get('poly.read.'+key,'1')==='1');
      c.querySelectorAll('[data-reading]').forEach(group=>Array.from(group.children).forEach((b,i)=>{
        const key='poly.read.'+group.dataset.reading;
        b.setAttribute('aria-pressed',String(i===Number(pref.get(key,'1'))));
        b.onclick=()=>{pref.set(key,String(i));refresh();};
      }));
    }
    c.querySelector('.reading-reset').onclick=()=>{for(const key of Object.keys(readingOptions)) pref.set('poly.read.'+key,'1');refresh();};
    refresh();
    const inp = c.querySelector('.set-name'); inp.value = pref.get('poly.name', '사용자');
    inp.addEventListener('input', () => { pref.set('poly.name', inp.value); applyProfile(); });
    applyTheme(); sum();
  }
  function renderMediaPane(c,setSum) {
    setSum('입력창의 + 메뉴에서 캡처·녹화를 열 때 적용돼요.');
    c.innerHTML=`<div class="set-row"><span class="pe-t"><b>기본 대상</b><small>캡처와 녹화에 공통으로 적용</small></span><div class="seg"><button data-area="screen">전체 화면</button><button data-area="app">이 앱 창</button></div></div>
      <label class="set-row"><span class="pe-t"><b>전체 화면 녹화에 컴퓨터 소리 포함</b><small>다른 앱과 알림 소리도 녹음돼요. 마이크는 매번 직접 켜야 해요.</small></span><input type="checkbox" role="switch"></label>
      <div class="set-group-label">첨부 영상</div>
      <section class="set-row vf-panel">
        <div class="vf-head"><label for="vf-slider">영상 분석 장면 수</label><output for="vf-slider"></output></div>
        <small id="vf-hint">장면이 많을수록 더 자세히 살펴볼 수 있지만 분석 시간이 길어져요.</small>
        <input type="range" id="vf-slider" min="0" max="${frameOptions.length-1}" step="1" aria-describedby="vf-hint">
        <div class="vf-labels">${frameOptions.map(n => `<button type="button">${n}장</button>`).join('')}</div>
      </section>`;
    const targets=c.querySelectorAll('[data-area]');
    const paint=()=>targets.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.area===pref.get('poly.captureTarget','screen'))));
    targets.forEach(b=>b.onclick=()=>{pref.set('poly.captureTarget',b.dataset.area);paint();});
    paint();
    const audio=c.querySelector('[role=switch]');
    audio.checked=pref.get('poly.screenAudio','1')==='1';
    audio.onchange=()=>pref.set('poly.screenAudio',audio.checked?'1':'0');
    const slider = c.querySelector('#vf-slider');
    const ticks = c.querySelectorAll('.vf-labels button');
    function selectFrames(index) {
      const label = frameOptions[index] + '장';
      slider.value = index;
      slider.setAttribute('aria-valuetext', label);
      slider.style.setProperty('--vf-fill', (100 * index / (frameOptions.length - 1)) + '%');
      c.querySelector('.vf-head output').textContent = label;
      ticks.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
    }
    slider.oninput = () => {
      pref.set('poly.videoFrames', String(frameOptions[slider.valueAsNumber]));
      selectFrames(slider.valueAsNumber);
    };
    ticks.forEach((b, i) => b.onclick = () => { slider.value = i; slider.oninput(); });
    selectFrames(frameOptions.indexOf(videoFrameCount()));
  }
  async function renderStoragePane(c,setSum) {
    setSum('일반 대화에서 만든 파일을 종류별로 찾을 수 있어요.');
    c.innerHTML='<div class="set-row output-base"><span class="pe-t"><b>저장 위치</b><small>경로 확인 중…</small></span><button class="dlg-btn sm">경로 복사</button></div><div class="set-group-label">폴더 바로가기</div>'+
      [['','전체 결과물','folder'],['녹화','화면 녹화','rec'],['캡처','화면 캡처','camera'],['영상','영상','monitor']].map(([kind,title,ic])=>`<button class="set-row output-link" data-kind="${kind}">${icon(ic)}<span>${title}</span>${icon('external')}</button>`).join('')+
      '<p class="muted">시크릿 대화의 임시 파일은 여기에 저장되지 않아요.</p>';
    const copy=c.querySelector('.output-base button');
    copy.disabled=true;
    const base=await window.poly.outputFolder?.('')?.catch(()=>null);
    c.querySelector('.output-base small').textContent=base?.dir||'저장 위치를 확인하지 못했어요.';
    copy.disabled=!base?.dir;
    copy.onclick=()=>copyTextNotice(base.dir);
    c.querySelectorAll('[data-kind]').forEach(b=>b.onclick=async()=>{
      const r=await window.poly.outputFolder?.(b.dataset.kind,true)?.catch(()=>null);
      if(!r?.dir||r.error) actionNotice('폴더를 열지 못했어요.',false);
    });
  }
  // 12-08 단축키 바꾸기: 설정 > 키보드 단축키에서 키를 클릭하고 새 조합을 누르면 바뀐다.
  // 방식: 바꾼 조합을 누르면 원래 조합 키 입력으로 바꿔서 기존 동작을 그대로 부르고, 원래 조합은 막는다(다른 코드는 그대로).
  const KEYMAP_DEFS = [
    { id: 'incognito', group: '대화', name: '새 시크릿 대화', def: 'Ctrl+Shift+N', ev: { key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true } },
    { id: 'search', group: '대화', name: '대화 검색', def: 'Ctrl+K', ev: { key: 'k', code: 'KeyK', ctrlKey: true } },
    { id: 'sidebar', group: '대화', name: '왼쪽 목록 접기·펴기', def: 'Ctrl+B', ev: { key: 'b', code: 'KeyB', ctrlKey: true } },
    { id: 'voice', group: '대화', name: '음성 대화', def: 'Ctrl+Shift+Space', ev: { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true } },
    { id: 'settings', group: '화면', name: '설정', def: 'Ctrl+,', ev: { key: ',', code: 'Comma', ctrlKey: true } },
    { id: 'keys', group: '화면', name: '키보드 단축키', def: 'Ctrl+/', ev: { key: '/', code: 'Slash', ctrlKey: true } },
    { id: 'panel', group: '화면', name: '변경 사항·파일 패널', def: 'Ctrl+.', ev: { key: '.', code: 'Period', ctrlKey: true } },
    { id: 'upload', group: '화면', name: '파일·사진 추가', def: 'Ctrl+U', ev: { key: 'u', code: 'KeyU', ctrlKey: true } },
  ];
  const ORB_DEFS = [{ id: 'orbCall', name: 'Orb 부르기 · 대화창 열고 닫기', def: 'Alt+J' }, { id: 'orbTalk', name: 'Orb 에게 말하기(음성)', def: 'Alt+M' }, { id: 'orbScreen', name: 'Jade 에게 지금 화면 보여 주기', def: 'Alt+S' }, { id: 'recToggle', name: '화면 녹화 시작 · 정지', def: 'Alt+Shift+R', x: true }, { id: 'shot', name: '화면 캡처 (파일 저장 + 복사)', def: 'Alt+C', x: true }];
  const KEYS_FIXED = ['입력창', [['보내기', 'Enter'], ['줄바꿈', 'Shift+Enter'], ['답하는 중 대기열에 넣기', 'Ctrl+Enter'], ['명령어 목록', '/'], ['파일·플러그인 붙이기', '@'], ['다음 할 일 추천 채우기', 'Tab'], ['닫기·중단', 'Esc']]];
  for (const d of KEYMAP_DEFS) d.native = d.def;
  let userKeys = {}; try { userKeys = JSON.parse(localStorage.getItem('poly.keymap') || '{}') || {}; } catch { userKeys = {}; }
  const comboOf = (e) => {
    let k = null; const c = e.code || '';
    if (/^Key[A-Z]$/.test(c)) k = c.slice(3); else if (/^Digit[0-9]$/.test(c)) k = c.slice(5); else if (/^F([1-9]|1[0-2])$/.test(c)) k = c; else if (c === 'Space') k = 'Space'; else if (c === 'Comma') k = ','; else if (c === 'Period') k = '.'; else if (c === 'Slash') k = '/';
    if (!k) return null; const p = []; if (e.ctrlKey || e.metaKey) p.push('Ctrl'); if (e.altKey) p.push('Alt'); if (e.shiftKey) p.push('Shift'); p.push(k); return p.join('+');
  };
  const keyOf = (id) => userKeys[id] || (KEYMAP_DEFS.find((d) => d.id === id) || ORB_DEFS.find((d) => d.id === id) || {}).def;
  let keySynth = false;
  document.addEventListener('keydown', (e) => {
    if (keySynth || e.isComposing) return; const cb = comboOf(e); if (!cb || document.body.classList.contains('keycap')) return;
    const hit = KEYMAP_DEFS.find((d) => keyOf(d.id) !== d.native && keyOf(d.id) === cb);
    if (hit) { e.preventDefault(); e.stopImmediatePropagation(); keySynth = true; try { (document.activeElement || document).dispatchEvent(new KeyboardEvent('keydown', { ...hit.ev, bubbles: true, cancelable: true })); } finally { keySynth = false; } return; }
    const dead = KEYMAP_DEFS.find((d) => keyOf(d.id) !== d.native && d.native === cb); // 바꾼 뒤에는 옛 조합이 동작하지 않는다
    if (dead) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  window.poly.keysGet().then((o) => { if (o && o.orbCall) { userKeys.orbCall = o.orbCall === ORB_DEFS[0].def ? undefined : o.orbCall; userKeys.orbTalk = o.orbTalk === ORB_DEFS[1].def ? undefined : o.orbTalk; userKeys.orbScreen = o.orbScreen === ORB_DEFS[2].def ? undefined : o.orbScreen; } }).catch(() => {});
  window.poly.keysGetX().then((o) => { if (o) for (const d of ORB_DEFS.filter((x) => x.x)) userKeys[d.id] = o[d.id] === d.def ? undefined : o[d.id]; }).catch(() => {});
  function renderKeysPane(c, setSum) {
    const nMy = () => Object.keys(userKeys).filter((k) => userKeys[k]).length;
    const draw = () => {
      setSum(`단축키 ${KEYMAP_DEFS.length + ORB_DEFS.length + KEYS_FIXED[1].length}개${nMy() ? ' · 바꾼 것 ' + nMy() + '개' : ''}`);
      const row = (d) => { const cur = keyOf(d.id), my = !!userKeys[d.id] && userKeys[d.id] !== d.def; return `<div class="pe-row"><span class="pe-t"><b>${esc(d.name)}</b></span>${my ? `<button type="button" class="kb-reset" data-r="${d.id}" title="기본값으로">기본값</button>` : ''}<button type="button" class="set-kbd kb-bind" data-k="${d.id}" title="클릭하고 새 키를 누르세요">${esc(cur)}</button></div>`; };
      const grp = (name, list, open, cnt) => `<details class="set-fold"${open ? ' open' : ''}><summary><span>${name}</span><em class="set-cnt">${cnt}개</em></summary><div class="set-fold-b"><div class="pe-box set-keys">${list}</div></div></details>`;
      c.innerHTML = '<div class="mcp-note kb-note">키 모양을 클릭한 뒤 새 조합을 누르면 바뀝니다. Ctrl·Alt 중 하나를 포함해야 하고, Esc 는 취소예요. 다른 단축키와 겹치면 바뀌지 않아요.</div>'
        + ['대화', '화면'].map((g, i) => grp(g, KEYMAP_DEFS.filter((d) => d.group === g).map(row).join(''), i === 0, KEYMAP_DEFS.filter((d) => d.group === g).length)).join('')
        + grp('Orb (어느 창에서나)', ORB_DEFS.map(row).join(''), false, ORB_DEFS.length)
        + grp(KEYS_FIXED[0] + ' (고정)', KEYS_FIXED[1].map((k) => `<div class="pe-row"><span class="pe-t"><b>${esc(k[0])}</b></span><kbd class="set-kbd">${esc(k[1])}</kbd></div>`).join(''), false, KEYS_FIXED[1].length)
        + (nMy() ? '<div class="kb-all"><button type="button" class="dlg-btn sm kb-resetall">모두 기본값으로</button></div>' : '');
      c.querySelectorAll('.kb-bind').forEach((b) => { b.onclick = () => capture(b); });
      c.querySelectorAll('.kb-reset').forEach((b) => { b.onclick = () => setKey(b.dataset.r, null); });
      const ra = c.querySelector('.kb-resetall'); if (ra) ra.onclick = async () => { for (const k of Object.keys(userKeys)) await setKey(k, null, true); draw(); };
    };
    const save = () => { const o = {}; for (const d of KEYMAP_DEFS) if (userKeys[d.id] && userKeys[d.id] !== d.def) o[d.id] = userKeys[d.id]; try { localStorage.setItem('poly.keymap', JSON.stringify(o)); } catch { /* 저장 불가 */ } };
    async function setKey(id, combo, quiet) {
      const orb = ORB_DEFS.find((d) => d.id === id);
      if (orb && orb.x) { const r = await window.poly.keysSetX(id, combo || null); if (r && r.error) { flash(r.error); return false; } userKeys[id] = combo && combo !== orb.def ? combo : undefined; if (!quiet) draw(); return true; }
      if (orb) { const call = id === 'orbCall' ? (combo || orb.def) : keyOf('orbCall'), talk = id === 'orbTalk' ? (combo || orb.def) : keyOf('orbTalk'), scr = id === 'orbScreen' ? (combo || orb.def) : keyOf('orbScreen'); const r = await window.poly.keysSetOrb(call, talk, scr); if (r && r.error) { flash(r.error); return false; } userKeys[id] = combo && combo !== orb.def ? combo : undefined; }
      else userKeys[id] = combo || undefined;
      save(); if (!quiet) draw(); return true;
    }
    function capture(btn) {
      const id = btn.dataset.k, orb = ORB_DEFS.find((d) => d.id === id); const old = btn.textContent;
      btn.textContent = '키를 누르세요…'; btn.classList.add('cap'); document.body.classList.add('keycap');
      const done = () => { document.removeEventListener('keydown', on, true); document.body.classList.remove('keycap'); btn.classList.remove('cap'); };
      const on = async (e) => {
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return; e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { done(); btn.textContent = old; return; }
        const cb = comboOf(e); if (!cb) { flash('이 키는 쓸 수 없어요(영문·숫자·F키·Space·, . /)'); return; }
        if (!/^(Ctrl|Alt)/.test(cb) && !/\+(Ctrl|Alt)\+/.test('+' + cb)) { flash('Ctrl 또는 Alt 를 함께 눌러 주세요'); return; }
        if (orb && /\+[,./]$/.test(cb)) { flash('Orb 키는 영문·숫자·F키·Space 만 쓸 수 있어요'); return; }
        const clash = [...KEYMAP_DEFS, ...ORB_DEFS].find((d) => d.id !== id && keyOf(d.id) === cb); if (clash) { flash(`"${clash.name}" 이(가) 이미 쓰는 키예요`); return; }
        const reserved = ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+W', 'Ctrl+R', 'Alt+F4', 'Ctrl+Enter']; if (reserved.includes(cb)) { flash('복사·붙여넣기 같은 기본 키는 쓸 수 없어요'); return; }
        done(); const ok = await setKey(id, cb === (KEYMAP_DEFS.find((d) => d.id === id) || orb).def ? null : cb); if (ok) flash('바꿨어요: ' + cb); else draw();
      };
      document.addEventListener('keydown', on, true);
    }
    draw();
  }
  function renderDataPane(c, setSum) {
    c.innerHTML = `<section class="dt-card"><div class="phd-row"><span class="pe-t"><b>전체 백업</b><small class="dt-db">확인하는 중…</small></span></div>
      <small class="dt-cloud" hidden>클라우드 동기화 폴더에 저장돼요. 비밀번호가 없으면 보호되지 않은 파일이 업로드될 수 있어요.</small>
      <form class="mcp-add dt-form"><input class="mcp-name dt-pw" type="password" placeholder="백업·공유 공통 비밀번호 (선택)" autocomplete="new-password" maxlength="64" aria-label="백업·공유 공통 비밀번호"><button type="submit" class="dlg-btn sm dt-exp">백업하기</button></form></section>
      <section class="dt-card"><div class="phd-row"><span class="pe-t"><b>대화 공유</b><small>위에 입력한 비밀번호는 공유 파일에도 적용돼요.</small></span></div>
      <form class="mcp-add dt-share"><select class="mcp-name dt-chat" aria-label="공유할 대화"></select><button type="submit" class="dlg-btn sm">공유 파일 만들기</button></form></section>
      <section class="dt-card"><div class="phd-row"><span class="pe-t"><b>파일에서 가져오기</b><small>현재 대화를 백업한 뒤 기존 내용을 유지하며 추가해요.</small></span><button type="button" class="dlg-btn sm dt-imp">파일 고르기</button></div>
      <div class="dt-pwrow" hidden><form class="mcp-add"><input class="mcp-name dt-ipw" type="password" placeholder="파일의 비밀번호" autocomplete="off" maxlength="64" aria-label="가져올 파일 비밀번호"><button type="submit" class="dlg-btn sm">열기</button></form></div>
      </section><div class="dt-res mcp-note" role="status" hidden></div>
      <div class="dt-card phd-row"><span class="pe-t"><b>매일 자동 백업</b><small>앱 데이터 폴더에 최근 7개를 비밀번호 없이 보관해요.</small></span><button type="button" class="kb-sw dt-auto" role="switch" aria-checked="true" aria-label="자동 백업"><i></i></button></div>
      <details class="set-fold"><summary><span>저장된 파일</span><em class="set-cnt dt-cnt"></em></summary><div class="set-fold-b dt-files"></div></details>
      <details class="set-fold"><summary><span>안내</span></summary><div class="mcp-note">로그인이나 서버 계정은 없습니다. 모든 대화는 이 컴퓨터의 파일(chats.db)에만 저장되고, 밖으로 나가지 않습니다. 컴퓨터를 옮기거나 다른 사람과 나눌 때만 파일로 옮기세요. 비밀번호는 어디에도 저장되지 않으니 잊으면 열 수 없습니다. 인터넷이 없는 폐쇄망에서도 그대로 쓸 수 있습니다.</div></details>`;
    const q = (k) => c.querySelector(k), res = q('.dt-res');
    const say = (t, bad) => { res.hidden = !t; res.textContent = t || ''; res.classList.toggle('bad', !!bad); };
    const mb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    const sel = q('.dt-chat');
    state.chats.filter((x) => !x.temp && x.messages.length).slice(0, 60).forEach((x) => { const o = document.createElement('option'); o.value = x.id; o.textContent = (x.title || '새 대화').slice(0, 40); sel.appendChild(o); });
    if (!sel.options.length) { sel.disabled = true; q('.dt-share button').disabled=true; sel.innerHTML = '<option>공유할 대화가 없습니다</option>'; }
    let pending = null;
    const flush = () => window.poly.saveChats({ version: 2, chats: state.chats.filter((x) => !x.temp), projects: state.projects, trash: state.trash || [] });
    const load = async () => {
      const i = await window.poly.dataInfo();
      q('.dt-db').textContent = i.db ? `대화 ${i.db.chats}개 · 프로젝트 ${i.db.projects}개 · ${mb(i.db.bytes)}` : '저장소를 열지 못해 예전 방식으로 저장 중입니다';
      setSum(i.db ? `이 컴퓨터의 대화와 프로젝트 목록을 관리해요.` : '예전 방식');
      q('.dt-cnt').textContent = i.files.length ? i.files.length + '개' : '';
      q('.dt-auto').setAttribute('aria-checked', String(!!i.auto));
      const kindName = { auto: '자동', manual: '직접' };
      q('.dt-files').innerHTML = (i.files.length ? i.files.map((f, n) => `<div class="pe-row"><span class="pe-t"><b>${esc(f.name)}</b><small>${kindName[f.kind] || ''} · ${new Date(f.at).toLocaleString('ko-KR')} · ${mb(f.bytes)}</small></span><span class="dt-fa"><button type="button" class="dlg-btn sm" data-a="imp" data-n="${n}">가져오기</button><button type="button" class="dlg-btn sm" data-a="del" data-n="${n}">지우기</button></span></div>`).join('') : '<div class="mcp-note">아직 만든 파일이 없습니다.</div>') + `<div class="phd-acts"><button type="button" class="dlg-btn sm dt-open">직접 만든 파일 폴더</button><button type="button" class="dlg-btn sm dt-open-a">자동 백업 폴더</button></div>`;
      q('.dt-open').addEventListener('click', () => window.poly.dataOpenDir('manual'));
      q('.dt-open-a').addEventListener('click', () => window.poly.dataOpenDir('auto'));
      q('.dt-files').onclick = async (e) => {
        const b = e.target.closest('button[data-a]'); if (!b) return; const f = i.files[+b.dataset.n]; if (!f) return;
        if (b.dataset.a === 'imp') { pending = f.file; say(''); run(''); return; }
        if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = '한 번 더 누르면 휴지통으로'; return; }
        const r = await window.poly.dataDelete(f.file); say(r.error || '휴지통으로 옮겼습니다', !!r.error); load();
      };
      if (i.closedNet) q('.dt-db').textContent += ' · 폐쇄망 모드(밖으로 나가는 통신 없음)';
      q('.dt-cloud').hidden=!i.cloudDir;
    };
    const done = (r, what) => { if (r.error) say(r.error, true); else say(`${what} 완료: ${r.chats}개 대화${r.locked ? ' · 비밀번호로 잠김' : ''}. 파일은 "PolyChrome 백업" 폴더에 있습니다.`); load(); };
    q('.dt-auto').addEventListener('click', async (e) => { const on = e.currentTarget.getAttribute('aria-checked') !== 'true'; e.currentTarget.setAttribute('aria-checked', String(on)); await window.poly.dataAuto(on); });
    q('.dt-form').addEventListener('submit', async (e) => { e.preventDefault(); await flush(); done(await window.poly.dataExport({ password: q('.dt-pw').value }), '백업'); q('.dt-pw').value = ''; });
    q('.dt-share').addEventListener('submit', async (e) => { e.preventDefault(); if (sel.disabled) return; await flush(); done(await window.poly.dataExport({ chatId: sel.value, password: q('.dt-pw').value }), '공유 파일'); });
    const run = async (pw) => {
      if (state.running) { say('작업 중에는 가져올 수 없습니다. 끝난 뒤에 해 주세요', true); return; }
      await flush();
      const r = await window.poly.dataImport(pending, pw);
      if (r.needPassword) { q('.dt-pwrow').hidden = false; q('.dt-ipw').focus(); say(r.wrong ? '비밀번호가 맞지 않습니다' : '잠긴 파일입니다. 비밀번호를 넣어 주세요', !!r.wrong); return; }
      q('.dt-pwrow').hidden = true; q('.dt-ipw').value = '';
      if (r.error) { say(r.error, true); return; }
      say(`가져왔습니다: 새 대화 ${r.added}개, 이름이 겹쳐 복사본으로 추가 ${r.copies}개, 이미 있어 건너뜀 ${r.skipped}개. 잠시 뒤 화면을 새로 고칩니다.`);
      setTimeout(() => location.reload(), 1500);
    };
    q('.dt-imp').addEventListener('click', async () => { const f = await window.poly.dataPick(); if (!f) return; pending = f; say(''); run(''); });
    q('.dt-pwrow form').addEventListener('submit', (e) => { e.preventDefault(); run(q('.dt-ipw').value); });
    load();
  }
  // 12-08 설정 창의 '연결' 분류: 구글 캘린더·Gmail. 로그인은 브라우저에서 직접, 쓰기(일정·메일 보내기)는 채팅에서 승인할 때만
  function renderConnectPane(c, setSum) {
    c.innerHTML = '<div class="set-row cn-row"><span class="pe-t"><b>구글 캘린더 · Gmail</b><small class="cn-stat">확인하는 중…</small></span><span class="cn-acts"></span></div>'
      + '<div class="cn-net" hidden><div class="mcp-note">지금은 폐쇄망 모드라 구글에 접속하지 않아요. 구글을 쓰려면 인터넷 허용으로 바꿔야 해요(나가는 연결은 기록돼요).</div><button type="button" class="dlg-btn sm cn-open">인터넷 허용으로 바꾸기</button></div>'
      + '<details class="set-fold cn-cfg"><summary><span>Google 앱 인증 정보</span></summary><div class="cn-form"><label>클라이언트 ID<input type="text" class="cn-id" autocomplete="off" spellcheck="false" placeholder="1234-abc.apps.googleusercontent.com"></label><label>클라이언트 보안 비밀<input type="password" class="cn-sec" autocomplete="off" spellcheck="false" placeholder="GOCSPX-..."></label><div class="cn-btns"><button type="button" class="dlg-btn sm cn-save">저장</button><span class="cn-saved"></span></div>'
      + '<details class="cn-guide"><summary>인증 정보 발급 방법</summary><ol><li>Google Cloud Console에서 프로젝트를 만들어요.</li><li>Gmail API와 Google Calendar API를 사용 설정해요.</li><li>OAuth 동의 화면에서 내 계정을 테스트 사용자로 추가해요.</li><li>사용자 인증 정보에서 데스크톱 앱용 OAuth 클라이언트 ID를 만들어요.</li></ol></details><div class="mcp-note">Google 계정 비밀번호를 입력하지 마세요. 앱 인증 정보는 이 컴퓨터에만 저장돼요.</div></div></details>'
      + '<details class="set-fold"><summary>로그인과 데이터 사용 범위</summary><div class="mcp-note">로그인은 열리는 구글 창에서 직접 합니다. 이 앱은 비밀번호를 보지 못하고, 일정 추가·수정·삭제, 메일 초안 저장·보내기는 채팅에서 "네"라고 승인할 때만 해요. 메일은 제목·보낸 사람·앞부분만 저장해요.</div></details>';
    const $q = (s) => c.querySelector(s); const stat = $q('.cn-stat'), acts = $q('.cn-acts');
    let busy = false;
    const draw = (i) => {
      if (!i || i.error) { stat.textContent = (i && i.error) || '상태를 읽지 못했어요'; setSum('오류'); return; }
      const closed = i.net === 'closed'; $q('.cn-net').hidden = !closed;
      if (i.connected) { stat.textContent = '연결됨' + (i.email ? ' · ' + i.email : '') + ' · 일정 ' + i.events + '건 · 메일 제목 ' + i.mail + '건 · 본문 읽은 ' + i.bodies + '건'; setSum('연결됨'); }
      else if (!i.configured) { stat.textContent = '먼저 아래에 앱 인증 정보를 저장해 주세요.'; setSum('설정 필요'); $q('.cn-cfg').open = true; }
      else { stat.textContent = '로그인 전 · "구글로 로그인"을 누르면 브라우저가 열려요'; setSum('로그인 전'); }
      acts.innerHTML = i.connected ? '<button type="button" class="dlg-btn sm cn-sync">지금 새로 읽기</button><button type="button" class="dlg-btn sm cn-off">연결 해제</button>' : '<button type="button" class="dlg-btn sm cn-on"' + (i.configured && !closed ? '' : ' disabled') + '>구글로 로그인</button>';
      const on = $q('.cn-on'), off = $q('.cn-off'), sy = $q('.cn-sync');
      if (on) on.onclick = async () => { on.disabled = true; stat.textContent = '브라우저에서 구글 로그인 창이 열렸어요. 직접 로그인하고 "허용"을 눌러 주세요(5분 안에)…'; const r = await window.poly.googleConnect(); if (r && r.error) { flash(r.error); load(); } };
      if (off) off.onclick = async () => { if (off.dataset.arm !== '1') { off.dataset.arm = '1'; off.textContent = '한 번 더 누르면 해제'; return; } draw(await window.poly.googleDisconnect()); };
      if (sy) sy.onclick = async () => { sy.disabled = true; const r = await window.poly.googleSync(); flash(r && r.error ? r.error : '새로 읽었어요'); load(); };
    };
    const load = async () => { if (busy) return; busy = true; try { draw(await window.poly.googleStatus()); } finally { busy = false; } };
    $q('.cn-open').onclick = async () => { await window.poly.netSetMode('open'); flash('인터넷 허용으로 바꿨어요'); load(); };
    $q('.cn-save').onclick = async () => { const r = await window.poly.googleSave($q('.cn-id').value, $q('.cn-sec').value); if (r && r.error) { flash(r.error); return; } $q('.cn-id').value = ''; $q('.cn-sec').value = ''; $q('.cn-saved').textContent = '저장했어요'; draw(r); };
    load(); const poll = setInterval(() => { if (!document.body.contains(c)) { clearInterval(poll); return; } if (!c.querySelector('.cn-id:focus, .cn-sec:focus')) load(); }, 2500);
  }
  const SET_GROUPS={general:'환경 설정',mcp:'연결 및 도구',storage:'데이터 관리'};
  const SET_TABS = [
    { id: 'general', name: '일반', ic: 'gear', render: renderGeneralPane },
    { id: 'chat', name: '대화 · 입력', ic: 'edit', render: renderChatPane },
    { id: 'media', name: '화면 · 영상', ic: 'monitor', render: renderMediaPane },
    { id: 'keys', name: '키보드 단축키', ic: 'kbd', render: renderKeysPane },
    { id: 'mcp', name: 'MCP · 플러그인', ic: 'plug', render: renderMcpPane },
    { id: 'connect', name: 'Google 연결', ic: 'globe', render: renderConnectPane },
    { id: 'phone', name: '휴대폰 연결', ic: 'phone', render: renderPhonePane },
    { id: 'storage', name: '저장 위치', ic: 'folder', render: renderStoragePane },
    { id: 'data', name: '백업 · 공유', ic: 'download', render: renderDataPane },
  ];
  async function openSettings(tab,serviceId) {
    if (!SET_TABS.some((t) => t.id === tab)) tab = 'general';
    togglePop(false);
    await openDialog((api) => {
      const c = api.card; c.classList.add('dlg-set');
      c.innerHTML = `<nav class="set-nav" aria-label="설정 분류"><div class="set-nav-h"><button type="button" class="set-back" aria-label="설정 닫기" title="돌아가기 (Esc)">${icon("back")}</button><span class="logo"></span>설정</div>${SET_TABS.map((t) => `${SET_GROUPS[t.id]?'<div class="set-category">'+SET_GROUPS[t.id]+'</div>':''}<button type="button" class="set-tab" data-t="${t.id}">${icon(t.ic)}<span>${t.name}</span></button>`).join('')}</nav>
        <section class="set-main"><div class="set-head"><div class="dlg-title"></div><button type="button" class="icon-btn pe-close" aria-label="닫기" title="닫기 (Esc)">${icon('x')}</button></div><div class="set-sum" role="status"></div><div class="set-pane"></div></section>`;
      const sumEl = c.querySelector('.set-sum'), pane = c.querySelector('.set-pane');
      c.setAttribute('aria-label','설정');
      c.querySelector('.set-back').onclick=()=>api.close(false);
      const bg=document.createElement('div');
      bg.className='aurora';
      bg.dataset.h=document.documentElement.dataset.head||'prism';
      c.parentElement.prepend(bg);
      const find=document.createElement('label');
      find.className='set-find';
      find.innerHTML=icon('search')+'<input type="search" placeholder="설정 검색" aria-label="설정 검색">';
      c.querySelector('.set-nav-h').after(find);
      const empty=document.createElement('small');
      empty.hidden=true;
      empty.textContent='일치하는 설정이 없어요.';
      find.after(empty);
      const words={chat:'대화 폭 질문 예시 추천 후속 제안 모델 입력',general:'표시 이름 프로필 테마 다크 라이트 자동 대화 글자 크기 글꼴 줄 간격',media:'캡처 캡쳐 녹화 모니터 앱 창 컴퓨터 소리 오디오 분석 장면 수',storage:'파일 경로 복사 폴더 결과물 녹화 캡처 캡쳐 영상',connect:'구글 메일 Gmail 일정 캘린더',phone:'모바일 스마트폰 QR',data:'내보내기 가져오기 복원',keys:'키 변경 단축키 녹화 캡처',mcp:'도구 서버'};
      const simplify=s=>s.toLowerCase().replace(/[\s·]/g,'');
      const input=find.querySelector('input');
      input.oninput=()=>{
        c.querySelectorAll('.set-tab').forEach(b=>b.hidden=!simplify(b.textContent+words[b.dataset.t]).includes(simplify(input.value)));
        c.querySelectorAll('.set-category').forEach(el=>el.hidden=!!input.value.trim());
        empty.hidden=!!c.querySelector('.set-tab:not([hidden])');
      };
      input.onkeydown=e=>{
        if(e.isComposing||!['Enter','ArrowDown'].includes(e.key))return;
        e.preventDefault();
        const first=c.querySelector('.set-tab:not([hidden])');
        first?.focus();
        if(e.key==='Enter')first?.click();
      };
      const show = (id) => {
        pane.scrollTop=0;
        const t = SET_TABS.find((x) => x.id === id);
        c.querySelectorAll('.set-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.t === id)));
        c.querySelector('.dlg-title').textContent = t.name; sumEl.textContent = '';
        pane.innerHTML = ''; const box = document.createElement('div'); box.className = 'set-box'; box.dataset.page=id; pane.appendChild(box);
        if(id==='mcp'&&serviceId){box.dataset.service=serviceId;serviceId=null;}
        t.render(box, (txt) => { if (document.body.contains(box)) sumEl.textContent = txt; });
        pref.set('poly.setTab', id);
      };
      c.querySelectorAll('.set-tab').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
      c.querySelector('.set-nav').addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault();
        const tabs = [...c.querySelectorAll('.set-tab:not([hidden])')], i = tabs.indexOf(document.activeElement); if (i < 0) return;
        const n = tabs[(i + (e.key === 'ArrowDown' ? 1 : tabs.length - 1)) % tabs.length]; n.focus(); show(n.dataset.t);
      });
      c.querySelector('.pe-close').addEventListener('click', () => api.close(false));
      show(tab);
      c.tabIndex=-1; c.focus({preventScroll:true}); c.querySelector('.set-tab[aria-selected=true]').scrollIntoView({block:'nearest'});
    });
  }
  async function openProfile() {
    await openDialog((api) => {
      const c = api.card;
      c.className = 'spacev profile-view';
      c.setAttribute('aria-label', '프로필');
      c.innerHTML = `<div class="sp-top"><button type="button" class="icon-btn sp-x pe-close" aria-label="돌아가기">${icon('back')}</button><div class="sp-title">프로필</div></div>
        <div class="profile-body">
        <div class="pe-photo-row">
          <span class="avatar" aria-hidden="true"></span>
          <h1></h1>
          <div><div class="pe-photo-actions">
            <button type="button" class="dlg-btn pe-pick">사진 선택</button>
            <button type="button" class="dlg-btn pe-remove-photo">삭제</button>
          </div><div class="mcp-note pe-photo-note" role="status">JPG · PNG · WebP</div></div>
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden>
        </div>
        <div class="profile-fields"><label for="profile-name">표시 이름</label>
        <div class="pe-name"><span class="pe-ic">${icon('user')}</span><input id="profile-name" type="text" maxlength="24" autocomplete="off" spellcheck="false"></div>
        <div class="mcp-note">이름과 사진은 이 컴퓨터에만 저장됩니다.</div>
        <div class="dlg-acts"><button type="button" class="dlg-btn dlg-ok pe-done">완료</button></div></div></div>`;
      const inp = c.querySelector('.pe-name input'); inp.value = pref.get('poly.name', '사용자');
      const heading = c.querySelector('h1');
      heading.textContent = userName();
      inp.addEventListener('input', () => { pref.set('poly.name', inp.value); applyProfile(); heading.textContent = userName(); });
      const picker = c.querySelector('input[type=file]');
      const note = c.querySelector('.pe-photo-note');
      const pick = c.querySelector('.pe-pick');
      const remove = c.querySelector('.pe-remove-photo');
      applyProfile();
      pick.onclick = () => picker.click();
      remove.onclick = () => {
        pref.set('poly.avatar', '');
        note.textContent = pref.get('poly.avatar', '') ? '사진을 삭제할 수 없어요.' : 'JPG · PNG · WebP';
        applyProfile();
      };
      picker.onchange = async () => {
        const file = picker.files[0];
        picker.value = '';
        if (!file) return;
        pick.disabled = remove.disabled = true;
        let bitmap;
        try {
          if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error();
          bitmap = await createImageBitmap(file);
          if (dlgOpen !== api) return;
          const size = Math.min(bitmap.width, bitmap.height);
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 192;
          canvas.getContext('2d').drawImage(bitmap, (bitmap.width-size)/2, (bitmap.height-size)/2, size, size, 0, 0, 192, 192);
          const data = canvas.toDataURL('image/webp', 0.9);
          pref.set('poly.avatar', data);
          if (pref.get('poly.avatar', '') !== data) throw new Error();
          note.textContent = '프로필 사진을 저장했어요.';
          applyProfile();
        } catch { note.textContent = '사진을 저장하지 못했어요. 다른 사진을 선택해 주세요.'; }
        finally { bitmap?.close(); pick.disabled = remove.disabled = false; }
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) api.close(true); });
      c.querySelector('.pe-close').addEventListener('click', () => api.close(false));
      c.querySelector('.pe-done').addEventListener('click', () => api.close(true));
      setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 30);
    });
  }
  function openGuide() {
    const guide = [
      ['대화 시작하기', [
        ['질문 보내기', '입력창에서 Enter로 보내고 Shift+Enter로 줄을 바꿔요.'],
        ['파일과 도구', '@를 입력해 프로젝트 파일, 사진, 플러그인을 선택하세요.'],
        ['빠른 명령', '/를 입력하면 새 대화, 대화 압축, 파일 트리 등의 명령을 볼 수 있어요.'],
        ['시크릿 대화', 'Ctrl+Shift+N으로 대화 목록에 남지 않는 새 대화를 시작하세요.']
      ]],
      ['프로젝트와 기기 연결', [
        ['프로젝트 연결', '왼쪽 프로젝트 목록에서 폴더를 연결하면 그 안의 코드를 읽고 수정할 수 있어요.'],
        ['작업 승인', '입력창의 방패 아이콘에서 승인 범위를 선택하세요. 승인 카드가 뜨면 Enter로 허용하거나 Esc로 거절할 수 있어요.'],
        ['휴대폰 연결', '설정에서 휴대폰 연결을 켜고 같은 Wi-Fi에 연결된 휴대폰으로 QR 코드를 스캔하세요.']
      ]]
    ];
    const news = [
      ['대화와 작업', [
        ['모델과 생각 단계', '입력창에서 모델 이름을 누르면 모델과 생각 단계를 한곳에서 바꿀 수 있어요.'],
        ['스페이스', '종류별로 결과물을 모아 보고 카드의 ⋯을 눌러 즐겨찾기에 추가하세요. 다시 누르면 미리보기로 돌아와요.']
      ]],
      ['관리와 설정', [
        ['최근 삭제', '왼쪽 아래에서 삭제한 대화를 확인하고 ' + TRASH_DAYS + '일 안에 되살릴 수 있어요.'],
        ['화면 맞춤 설정', '설정의 일반 탭에서 테마와 글자 크기, 줄 간격을 조절하고 미리 보세요.']
      ]]
    ];
    const sections = groups => groups.map(([title, rows]) =>
      '<section><h2>' + title + '</h2><div class="guide-grid">' +
      rows.map(([name, text]) => '<article><h3>' + name + '</h3><p>' + text + '</p></article>').join('') +
      '</div></section>').join('');
    return openDialog(({card, close}) => {
      card.className = 'spacev guide-view';
      card.setAttribute('aria-label', '사용법과 새 기능');
      card.innerHTML = `<div class="sp-top"><button class="icon-btn sp-x" aria-label="돌아가기" title="돌아가기 (Esc)">${icon('back')}</button>
        <div class="sp-title">사용법과 새 기능</div></div>
        <div class="sp-tools" role="group" aria-label="도움말 분류">
          <button class="sp-tab" aria-pressed="true">사용자 안내</button>
          <button class="sp-tab" aria-pressed="false">새로운 기능</button>
        </div>
        <div class="guide-body"><div>${sections(guide)}</div><div hidden>${sections(news)}
          <details><summary>이전 업데이트 기록</summary><div class="guide-log"></div></details>
        </div></div>`;
      const body = card.querySelector('.guide-body');
      const tabs = card.querySelectorAll('.sp-tab');
      tabs.forEach((tab, i) => tab.onclick = () => {
        tabs.forEach((button, j) => {
          button.setAttribute('aria-pressed', String(i === j));
          body.children[j].hidden = i !== j;
        });
        body.scrollTop = 0;
      });
      const history = body.querySelector('details');
      history.addEventListener('toggle', async () => {
        const log = history.querySelector('.guide-log');
        log.textContent = '기록을 불러오는 중…';
        const md = await window.poly.changelog().catch(() => '');
        log.textContent = md.replace(/^(?:##? |[-] )/gm, m => m === '- ' ? '• ' : '').replace(/\*\*/g, '').trim() || '변경 기록을 읽지 못했어요.';
      }, {once:true});
      const back = card.querySelector('.sp-x');
      back.onclick = () => close(false);
      back.focus();
    });
  }
  const VOICE_CMDS = ['/new', '/compact', '/continue', '/effort', '/model', '/attach', '/camera']; // 음성 모드에서도 의미 있는 것만
  function setEffort(a) {
    const ok = ['low', 'medium', 'high'].includes(a); if (!ok) { flash('low · medium · high 중 하나를 쓰세요'); return; }
    state.effort = a; try { pref.set('poly.effort', a); } catch { /* ignore */ } renderEffort();
  }
  // Local marks for the built-in MCP catalog. Unknown servers use the plug icon.
  const serviceMarks={
    gmail:'<path fill="#4285f4" d="M2 5h4v15H2z"/><path fill="#34a853" d="M18 5h4v15h-4z"/><path fill="#ea4335" d="M2 4h3l7 5 7-5h3v5l-10 7L2 9z"/>',
    calendar:'<rect x="2" y="2" width="20" height="20" rx="4" fill="#4285f4"/><rect x="5" y="6" width="14" height="13" fill="white"/><text x="6" y="16" fill="#4285f4" font-size="10">31</text>',
    notion:'<path fill="white" stroke="#171717" stroke-width="1.6" d="M2 3 17 2l5 4v15L7 22l-5-5z"/><path fill="#171717" d="M2 3l5 4v15l-5-5zM6 6l16-1v2L6 8zM9 19v-1h1V10H9V9h4l5 7v-6h-1V9h3v1h-1v9h-2l-6-8v7h1v1z"/>',
    figma:'<path fill="#f24e1e" d="M12 1H8.33a3.67 3.67 0 0 0 0 7.34H12z"/><path fill="#ff7262" d="M12 1h3.67a3.67 3.67 0 0 1 0 7.34H12z"/><path fill="#a259ff" d="M12 8.33H8.33a3.67 3.67 0 0 0 0 7.34H12z"/><circle fill="#1abcfe" cx="15.67" cy="12" r="3.67"/><path fill="#0acf83" d="M12 15.66H8.33A3.67 3.67 0 1 0 12 19.33z"/>',
    github:'<path fill="currentColor" d="M12 1a11 11 0 0 0-3.5 21.4v-2.2c-3 .7-3.7-1.4-3.7-1.4-.6-1.3-1.4-1.5-1.4-1.5 1.5-.4 2.3 1.1 2.3 1.1 1.1 1.6 2.8.8 2.8.8.1-.9.5-1.4.9-1.7-4-.5-6.6-2.3-5-7.4L5.6 8c-.4-1.2-.3-2.4 0-3.2 1.7 0 3.4 1.3 3.4 1.3q3-.8 6 0s1.7-1.3 3.4-1.3c.3.8.4 2 0 3.2 3 3 2.1 8.8-3.8 9.5.7.5 1 1.3 1 2.4v2.5A11 11 0 0 0 12 1"/>',
    linear:'<circle cx="12" cy="12" r="11" fill="#676ce5"/><path stroke="white" stroke-width="1.5" d="M2 6l16 16M1 11l11 11M1 16l6 6"/>',
    asana:[ [12,6],[6,17],[18,17] ].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="5" fill="#fa5974"/>`).join(''),
    slack:['#36c5f0','#2eb67d','#ecb22e','#e01e5a'].map((color,i)=>`<g transform="rotate(${90*i} 12 12)" fill="${color}"><rect x="1" y="7" width="10" height="4.5" rx="2.25"/><circle cx="8.75" cy="3.5" r="2.25"/></g>`).join(''),
    atlassian:'<path fill="#1769ea" d="M1 21 7 9q6 5 6 12zM12 2l11 19h-7q-8-11-4-19"/>',
    sentry:'<path stroke="currentColor" fill="none" stroke-width="2" d="m8 9 4-7 11 19h-7Q16 13 8 9Zm-2 4q6 2 6 8H1l3-5q4 1 4 5"/>',
    playwright:'<path fill="#e44642" d="M1 5q6 3 11 0v9Q7 23 2 15z"/><path fill="#32a552" d="M8 3q7 4 15 0l-2 13-6 6-6-6z"/><path fill="white" d="m10 10 3-2 1 3zm7 1 1-3 3 2zm-5 2q4 3 7 0-3 7-7 0"/>',
    paypal:'<path fill="#19398b" d="M6 1h9q9 1 3 11l-8 2-1 6H3z"/><path fill="#09a5df" opacity=".86" d="M10 7h8q8 2 1 10l-6 1-1 5H7z"/>',
    stripe:'<rect x="1" y="1" width="22" height="22" rx="5" fill="#635bff"/><path fill="white" d="M17 5v4q-7-3-7 0c0 2 8 1 8 6q0 7-12 4v-4q8 3 8 0c0-2-8-1-8-6q0-7 11-4"/>',
    canva:'<circle cx="12" cy="12" r="11" fill="#00b9c5"/><text x="5" y="19" fill="white" font-size="19" font-family="Georgia" font-style="italic">C</text>',
    context7:'<rect x="1" y="1" width="22" height="22" rx="5" fill="#222"/><text x="4" y="17" font-size="12" fill="white">C7</text>'
  };
  function serviceMark(key){
    const mark=serviceMarks[ key==='figma-desktop'?'figma':key ];
    return typeof mark==='string'?`<svg class="service-mark" aria-hidden="true" viewBox="0 0 24 24">${mark}</svg>`:icon(key==='filesystem'?'folder':'plug');
  }
  function linkedService(raw){
    let url;
    try{url=new URL(raw)}catch{return null}
    if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.port)return null;
    const host=url.hostname;
    const services=[
      ['notion','Notion','notion.com','notion.so','notion.site'],
      ['figma','Figma','figma.com'],['github','GitHub','github.com'],
      ['atlassian','Atlassian','atlassian.net','atlassian.com'],
      ['linear','Linear','linear.app'],['asana','Asana','asana.com'],
      ['slack','Slack','slack.com'],['canva','Canva','canva.com'],
      ['sentry','Sentry','sentry.io'],['context7','Context7','context7.com'],
      ['stripe','Stripe','stripe.com'],['paypal','PayPal','paypal.com'],
      ['playwright','Playwright','playwright.dev'],
      ['gmail','Gmail','mail.google.com'],['calendar','Google Calendar','calendar.google.com']
    ];
    return services.find(([, ,...domains])=>domains.some(d=>host===d||host.endsWith('.'+d)));
  }
  function linkBadge([key,name]){
    return '<span class="service-link">'+serviceMark(key)+esc(name)+'</span>';
  }
  function decorateLinks(body){
    for(const link of body.querySelectorAll('.link[data-url]')){
      const raw=link.dataset.url;
      if(link.textContent!==raw||link.closest('code,pre'))continue;
      const info=linkedService(raw);
      if(info){link.innerHTML=linkBadge(info);link.title=raw;}
    }
  }
  const mentionKeys=new Map();
  const mirror=document.createElement('div');
  mirror.className='mention-mirror';
  mirror.setAttribute('aria-hidden','true');
  els.input.before(mirror);
  function paintMentions(){
    const input=els.input, v=input.value;
    if(!v.includes('@')&&!/https?:\/\//i.test(v)){
      input.classList.remove('with-mentions','short-links');
      if(mirror.firstChild)mirror.replaceChildren();
      return;
    }
    const start=input.selectionStart, stop=input.selectionEnd;
    const focused=document.activeElement===input;
    const caret=focused && start===stop ? start : -1;
    const names=[...mentionKeys.keys()].sort((a,b)=>b.length-a.length);
    let end=0, html='',short=false,hasMention=false;
    const text=v;
    function plain(from,to){
      const cuts=[from,...[start,stop].filter(n=>n>from&&n<to),to];
      for(let i=1;i<cuts.length;i++){
        const a=cuts[i-1],b=cuts[i];
        if(a<b&&a===caret)html+='<i class="link-caret"></i>';
        if(a<b)html+='<span data-pos="'+a+'" class="'+(a>=start&&b<=stop?'link-selected':'')+'">'+esc(v.slice(a,b))+'</span>';
      }
    }
    function segment(from,to){
      if(!names.length||!v.includes('@'))return plain(from,to);
      const base=from;
      for(const m of v.slice(base,to).matchAll(/(^|\s)@/g)){
        const pos=base+m.index+m[1].length;
        if(pos<from)continue;
        const name=names.find(n=>v.startsWith(n,pos+1)&&/^(?:\s|$)/.test(v.slice(pos+1+n.length)));
        if(!name)continue;
        plain(from,pos);
        if(pos===caret)html+='<i class="link-caret"></i>';
        html+='<span class="mention-token"><span data-pos="'+pos+'" class="mention-at">@'+serviceMark(mentionKeys.get(name))+'</span>';
        plain(pos+1,pos+1+name.length);
        html+='</span>';
        from=pos+1+name.length;
        hasMention=true;
      }
      plain(from,to);
    }
    for(const m of text.matchAll(/https?:\/\/[^\s<>"'()\[\]`]+/gi)){
      const raw=m[0].replace(/[.,;:!?。，]+$/,'');
      const finish=m.index+raw.length;
      if(caret>m.index&&caret<finish)continue;
      const info=linkedService(raw);
      if(!info||raw.length<=info[1].length+2)continue;
      segment(end,m.index);
      if(caret===m.index)html+='<i class="link-caret"></i>';
      html+='<span data-link="'+m.index+'" data-end="'+finish+'" class="'+(start<finish&&stop>m.index?'link-selected':'')+'">'+linkBadge(info)+'</span>';
      short=true;
      end=finish;
    }
    segment(end,v.length);
    if(caret===v.length)html+='<i class="link-caret"></i>';
    input.classList.toggle('with-mentions',hasMention||short);
    input.classList.toggle('short-links',short);
    mirror.innerHTML=hasMention||short?html+'\u200b':'';
    if(short){
      mirror.style.bottom='auto';
      input.style.height=Math.min(200,Math.max(28,mirror.scrollHeight))+'px';
      mirror.style.bottom='';
      const cursor=mirror.querySelector('.link-caret');
      if(cursor){
        if(cursor.offsetTop<mirror.scrollTop)mirror.scrollTop=cursor.offsetTop;
        else if(cursor.offsetTop+cursor.offsetHeight>mirror.scrollTop+mirror.clientHeight)
          mirror.scrollTop=cursor.offsetTop+cursor.offsetHeight-mirror.clientHeight+2;
      }
    }else mirror.scrollTop=input.scrollTop;
  }
  const composerInput=els.input;
  composerInput.addEventListener('scroll',()=>{
    if(!composerInput.classList.contains('short-links'))mirror.scrollTop=composerInput.scrollTop;
  });
  function syncLinkSelection(){
    if(composerInput.classList.contains('short-links')||/https?:\/\//i.test(composerInput.value))autosize();
  }
  for(const type of ['selectionchange','focus','blur','compositionend'])composerInput.addEventListener(type,syncLinkSelection);
  // Map positions on the short labels back to the unchanged textarea value.
  let dragAnchor=null;
  function linkOffset(e){
    const range=document.caretRangeFromPoint(e.clientX,e.clientY);
    const node=range?.startContainer;
    const part=node?.parentElement?.closest('[data-pos],[data-link]');
    const badge=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-link]');
    if(badge)return Number(badge.dataset.link)+1;
    if(!part||!mirror.contains(part))return composerInput.value.length;
    if(part.dataset.link)return Number(part.dataset.end);
    return Number(part.dataset.pos)+range.startOffset;
  }
  mirror.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    e.preventDefault();
    const pos=linkOffset(e);
    dragAnchor=e.shiftKey?composerInput.selectionStart:pos;
    mirror.setPointerCapture(e.pointerId);
    composerInput.focus({preventScroll:true});
    composerInput.setSelectionRange(Math.min(dragAnchor,pos),Math.max(dragAnchor,pos));
    syncLinkSelection();
  });
  mirror.addEventListener('pointermove',e=>{
    if(dragAnchor===null||!e.buttons||!composerInput.classList.contains('short-links'))return;
    const pos=linkOffset(e);
    composerInput.setSelectionRange(Math.min(dragAnchor,pos),Math.max(dragAnchor,pos),pos<dragAnchor?'backward':'forward');
  });
  mirror.addEventListener('lostpointercapture',()=>{dragAnchor=null});
  els.input.paintMentions=paintMentions;
  const pop = $('suggest-pop'); let popItems = []; let popSel = 0; let popCtx = null; let atFileMode = false;
  function closePop() { pop.hidden = true; popItems = []; popCtx = null; atFileMode = false; }
  function showPop(items, ctx) {
    popItems = items; popSel = 0; popCtx = ctx;
    if (!items.length) { pop.innerHTML = `<div class="sg-empty">${ctx.kind === 'file' ? (state.current && state.current.folder ? '맞는 파일이 없습니다' : '프로젝트 폴더를 연결하면 파일을 고를 수 있습니다') : ctx.kind === 'at' ? '맞는 항목이 없습니다' : '맞는 명령이 없습니다'}</div>`; pop.hidden = false; return; }
    let lastG = null;
    pop.innerHTML = items.map((it, i) => {
      const head = it.group && it.group !== lastG ? `<div class="sg-group" role="presentation">${esc(it.group)}</div>` : ''; lastG = it.group || lastG;
      if(it.brand)return head+`<button type="button" class="sg-item sg-service" role="option" data-i="${i}" aria-selected="${i===0}"><span class="service-logo">${serviceMark(it.brand)}</span><span class="service-title">${esc(it.label)}</span><small>${esc(it.desc||'')}</small><span class="service-state">${esc(it.status)}</span></button>`;
      return head + `<button type="button" class="sg-item${it.icon ? ' has-ic' : ''}" role="option" data-i="${i}" aria-selected="${i === 0}">${it.icon ? `<span class="sg-ic">${icon(it.icon)}</span>` : ''}<span>${esc(it.label)}</span><small>${esc(it.desc || '')}</small></button>`;
    }).join('');
    pop.hidden = false; pop.scrollTop = 0;
  }
  function movePop(d) { if (!popItems.length) return; popSel = (popSel + d + popItems.length) % popItems.length; pop.querySelectorAll('.sg-item').forEach((b, i) => b.setAttribute('aria-selected', String(i === popSel))); if (popSel === 0) pop.scrollTop = 0; else pop.querySelectorAll('.sg-item')[popSel].scrollIntoView({ block: 'nearest' }); }
  function pickPop(i) {
    const it = popItems[i]; const ctx = popCtx; if (!it || !ctx) return closePop();
    const v = els.input.value;
    if (ctx.kind === 'at' && !it.value) {
      if (it.keep) { it.run(); return; }  // '파일 및 폴더': @ 를 남긴 채 파일 목록으로
      els.input.value = v.slice(0, ctx.start) + v.slice(ctx.end); els.input.setSelectionRange(ctx.start, ctx.start); autosize(); closePop(); els.input.focus();
      it.run(ctx.start); return;
    }
    if (ctx.kind === 'file' || ctx.kind === 'at') {
      els.input.value = v.slice(0, ctx.start) + '@' + it.value + ' ' + v.slice(ctx.end);
      const pos = ctx.start + it.value.length + 2; els.input.setSelectionRange(pos, pos);
    } else if (it.cmd && it.cmd.arg && !it.argValue) {
      els.input.value = it.cmd.cmd + ' '; els.input.setSelectionRange(els.input.value.length, els.input.value.length); closePop(); updatePop(); return;
    } else { els.input.value = ''; autosize(); closePop(); it.cmd.run(it.argValue); return; }
    autosize(); closePop(); els.input.focus();
  }
  pop.addEventListener('mousedown', (e) => { const b = e.target.closest('.sg-item'); if (b) { e.preventDefault(); pickPop(Number(b.dataset.i)); } });
  // 12-07 @ 메뉴(Codex 의 + / @ 메뉴 참고): 묶음 '추가'(이미 있는 기능만) · '플러그인'(켜진 플러그인과 MCP 서버) · 글자를 치면 파일도 함께 거른다.
  const insertAt = (pos, text) => { const v = els.input.value; els.input.value = v.slice(0, pos) + text + v.slice(pos); const p = pos + text.length; els.input.setSelectionRange(p, p); autosize(); els.input.focus(); els.input.dispatchEvent(new Event('input')); };
  function scoreFiles(list, q, limit) {
    // Keep only visible matches, preserving the original order for ties.
    const best = [];
    for (const file of list) {
      let score = 1;
      if (q) {
        const lower = file.toLowerCase();
        if (!lower.includes(q)) continue;
        const base = lower.lastIndexOf('/') + 1;
        score = lower.startsWith(q, base) ? 3 : lower.includes(q, base) ? 2 : 1;
      }
      let lo = 0, hi = best.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const [rank, name] = best[mid];
        if (rank > score || (rank === score && name.length <= file.length)) lo = mid + 1;
        else hi = mid;
      }
      if (lo >= limit) continue;
      best.splice(lo, 0, [score, file]);
      if (best.length > limit) best.pop();
    }
    return best;
  }
  let atCache = { at: 0, L: null };
  async function atLists() {
    if (atCache.L && Date.now() - atCache.at < 3000) return atCache.L;
    const [L,presets]=await Promise.all([window.poly.mcpList().catch(()=>null),window.poly.mcpPresets().catch(()=>null)]);
    atCache = { at: Date.now(), L: {servers:L?.servers||[],plugins:L?.plugins||[],presets:presets||[]} }; return atCache.L;
  }
  async function atItems(q) {
    const has = (t) => !q || String(t).toLowerCase().includes(q);
    const cur = state.current, hasFolder = !!(cur && cur.folder), items = [];
    const add = (o) => { if (has(o.label) || (o.alias && has(o.alias))) items.push({ group: '추가', ...o }); };
    add({ label: '파일 및 폴더', alias: 'file folder 파일', desc: hasFolder ? '프로젝트 파일을 골라 붙입니다' : '프로젝트 폴더를 연결하면 쓸 수 있습니다', icon: 'folder', keep: true, run: () => { atFileMode = true; updatePop(); } });
    add({ label: '사진·파일 첨부', alias: 'attach image 이미지 사진', desc: 'Ctrl+U', icon: 'clip', run: () => filePicker.click() });
    add({ label: '사진 찍기', alias: 'camera 카메라', icon: 'camera', run: () => openCamera() });
    if (!(cur && (cur.folder || cur.temp))) add({ label: '폴더 연결', alias: 'folder', icon: 'folderPlus', run: () => els.folder.click() });
    add({ label: webOn() ? '웹 검색 끄기' : '웹 검색 켜기', alias: 'web 웹 검색', desc: 'Amber', icon: 'globe', run: () => toggleWeb() });
    const SHORT = { ask: '모든 쓰기를 미리 보고 승인합니다', delegate: '위험한 작업만 물어봅니다' };
    ACCESS.filter((a) => a.id !== 'all' && a.id !== state.agentMode).forEach((a) => add({ label: '권한 모드 · ' + a.name, alias: '에이전트 agent 모드', desc: SHORT[a.id] || '', icon: 'shield', run: () => { state.agentMode = a.id; pref.set('poly.agentMode', a.id); renderAccess(); flash('권한 모드: ' + a.name); } }));
    const L = await atLists();
    const services=[], available=[], known=new Set();
    function connected(name,key,desc,status){
      mentionKeys.set(name,key);
      known.add(name.toLowerCase());
      if(has(name)||has(key))services.push({group:'연결한 서비스',label:name,brand:key,desc,status,run:pos=>insertAt(pos,'@'+name+' ')});
    }
    for(const p of L.plugins)if(p.on&&!p.broken)connected(p.name,p.name.toLowerCase(),p.description||'플러그인','연결됨');
    for(const s of L.servers){
      if(s.plugin)continue;
      const p=L.presets.find(x=>x.serverId===s.id||x.name===s.name);
      if(!s.enabled||s.login==='need')continue;
      connected(s.name,p?.id||s.name.toLowerCase(),p?.desc||'MCP 서버',s.error?'오류':s.running?'도구 '+s.tools.length+'개':'연결됨');
    }
    for(const p of L.presets){
      if(known.has(p.name.toLowerCase())||L.servers.some(s=>s.id===p.serverId&&known.has(s.name.toLowerCase())))continue;
      if(!has(p.name)&&!has(p.id)&&!has(p.cat))continue;
      available.push({group:'연결 가능한 서비스',label:p.name,brand:p.id,desc:p.desc,status:p.login==='need'?'로그인':p.serverId?'설정':'연결',run:()=>openSettings('mcp',p.id)});
    }
    return [...services,...available,...items];
  }
  async function updatePop() {
    const v = els.input.value; const caret = els.input.selectionStart;
    const before = v.slice(0, caret);
    const cm = /^\/(\S*)(?:\s+(\S*))?$/.exec(before);
    if (cm && !before.includes('\n')) {
      const name = '/' + cm[1];
      if (cm[2] !== undefined) {
        const c = COMMANDS.find((x) => x.cmd === name); if (!c || !c.arg) return closePop();
        const args = typeof c.arg === 'function' ? c.arg() : c.arg;
        return showPop(args.filter((a) => a.startsWith(cm[2].toLowerCase())).map((a) => ({ label: name + ' ' + a, desc: c.desc, cmd: c, argValue: a })), { kind: 'cmd' });
      }
      return showPop(COMMANDS.filter((c) => c.cmd.startsWith(name.toLowerCase())).map((c) => ({ label: c.cmd, desc: c.desc, cmd: c })), { kind: 'cmd' });
    }
    const fm = /(^|\s)@([^\s@]*)$/.exec(before);
    if (fm) {
      const q = fm[2].toLowerCase(); const start = caret - fm[2].length - 1;
      const list = atFileMode || q ? await projectFiles() : [];
      if (els.input.selectionStart !== caret || els.input.value !== v) return; // 기다리는 사이 글이 바뀜
      const scored = atFileMode || q ? scoreFiles(list, q, atFileMode ? 30 : 8) : [];
      if (atFileMode) return showPop(scored.map(([, f]) => ({ label: f.split('/').pop(), desc: f, value: f })), { kind: 'file', start, end: caret });
      const items = await atItems(q);
      if (els.input.selectionStart !== caret || els.input.value !== v) return;
      if (q) scored.forEach(([, f]) => items.push({ group: '파일', label: f.split('/').pop(), desc: f, value: f, icon: 'file' }));
      return showPop(items, { kind: 'at', start, end: caret });
    }
    closePop();
  }
  els.input.addEventListener('input', updatePop);
  els.input.addEventListener('click', updatePop);
  els.input.addEventListener('blur', () => setTimeout(closePop, 120));
  // 팝업이 열려 있으면 방향키/Enter/Tab/Esc 를 팝업이 먼저 받는다(캡처 단계).
  els.input.addEventListener('keydown', (e) => {
    // 명령을 끝까지 쳐서 Enter: 메시지로 보내지 않고 바로 실행
    if (pop.hidden && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      const m = /^(\/\w+)(?:\s+(\S+))?\s*$/.exec(els.input.value.trim()); const c = m && COMMANDS.find((x) => x.cmd === m[1].toLowerCase());
      if (c) { e.preventDefault(); e.stopImmediatePropagation(); els.input.value = ''; autosize(); if (c.arg && !m[2]) flash(c.desc); else c.run(m[2] ? m[2].toLowerCase() : undefined); return; }
    }
    if (pop.hidden || e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); movePop(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); movePop(-1); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && popItems.length) { e.preventDefault(); e.stopImmediatePropagation(); pickPop(popSel); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closePop(); }
  }, true);
  // 보내기 직전: 본문의 @경로 를 실제 파일 내용으로 첨부한다(텍스트 첨부 한도 그대로).
  async function attachMentions(text) {
    const f = state.current && state.current.folder; if (!f || !text.includes('@')) return [];
    const list = new Set(await projectFiles()); const out = []; const seen = new Set();
    for (const m of text.matchAll(/(^|\s)@([^\s@]+)/g)) {
      const rel = m[2].replace(/[.,;:!?)]+$/, ''); if (seen.has(rel)) continue;
      let from = f, sub = rel;
      if (!list.has(rel)) { const x = extraRoots().find((e) => rel.startsWith(e.name + '/')); if (!x) continue; sub = rel.slice(x.name.length + 1); if (!(await filesOf(x.path)).includes(sub)) continue; from = x.path; }
      seen.add(rel);
      const r = await window.poly.readFile(from, sub);
      if (r && r.text != null) { const t = r.text; const per = fileLimits().per; out.push({ name: rel, text: t.length > per ? t.slice(0, per) : t, truncated: t.length > per }); }
      else flash(`${rel}: ${(r && r.error) || '읽지 못했습니다'}`);
      if (out.length >= MAX_FILES) break;
    }
    return out;
  }

  // ---- (7) 오른쪽 패널: 변경 사항 / 파일 트리 ----
  const side = $('side'); let sideTab = pref.get('poly.sideTab', 'changes'); const treeOpen = new Set();
  // 12-07 휴대폰(좁은 화면): 대화 목록은 왼쪽에서 밀려 나오는 서랍. 대화를 고르면 닫힌다
  const isNarrow = () => window.matchMedia('(max-width: 720px)').matches;
  function mNav(open) { els.app.classList.toggle('m-nav-open', open === undefined ? !els.app.classList.contains('m-nav-open') : !!open); }
  $('m-nav').addEventListener('click', (e) => { e.stopPropagation(); mNav(); });
  els.app.addEventListener('click', (e) => { if (!els.app.classList.contains('m-nav-open')) return; if (e.target.closest('.sidebar') ? e.target.closest('.chat-item, .new-chat, #new-chat') : !e.target.closest('#m-nav')) setTimeout(() => mNav(false), 0); });
  function openSide(tab) { if (tab) sideTab = tab; pref.set('poly.sideTab', sideTab); side.hidden = false; els.app.classList.add('side-open'); $('panel-btn').setAttribute('aria-pressed', 'true'); renderSide(); }
  function closeSide() { if (els.app.classList.contains('pv-full')) previewFull(false); side.hidden = true; els.app.classList.remove('side-open'); $('panel-btn').setAttribute('aria-pressed', 'false'); }
  $('panel-btn').addEventListener('click', () => (side.hidden ? openSide() : closeSide()));
  $('side-close').addEventListener('click', closeSide);
  const nav = document.createElement('nav');
  nav.className = 'desk-nav';
  nav.setAttribute('aria-label', '대화 이동 및 앱 메뉴');
  $('m-nav').after(nav);
  function deskButton(host, id, label, glyph, action) {
    const b = document.createElement('button');
    b.id = id; b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
    b.className = glyph ? 'icon-btn' : 'desk-label';
    b.innerHTML = glyph ? icon(glyph) : label;
    b.onclick = e => { e.stopPropagation(); action(b); };
    host.append(b);
    return b;
  }
  function deskMenu(b, rows) {
    if (sbAnchor === b && !sbMenu.hidden) return closeSbMenu();
    const r = b.getBoundingClientRect();
    openSbMenu(rows, r.left, r.bottom + 6, b);
  }
  const item = (label, icon, run, disabled = false) => ({ label, icon, run, disabled });
  const shareRows = () => {
    const c = state.current;
    if (!c?.messages.length || c.temp) return [{head:'내보낼 일반 대화가 없어요'}];
    return [item('Markdown으로 저장', 'download', () => exportChat(c)),
      item('대화 내용 복사', 'copy', () => copyTextNotice(c.messages.filter(m => ['user','assistant'].includes(m.role)).map(m => (m.role === 'user' ? '나' : 'Polychrome') + '\n' + m.content).join('\n\n')))];
  };
  function outline() {
    const rows = [];
    state.current?.messages.forEach((m, i) => {
      if (m.role === 'user') rows.push(item((rows.length + 1) + '. ' + (m.content?.trim() || '첨부 파일').replace(/\s+/g,' ').slice(0,48), 'corner', () => jumpToMsg(i)));
    });
    return [{head:rows.length ? '질문으로 이동' : '아직 질문이 없어요'}, ...rows];
  }
  const groups = {
    '파일': () => [item('새 대화','newchat',()=> $('new-chat').click(),state.running),item('파일 또는 사진 추가','clip',()=> $('m-file').click()),item('스페이스','space',openSpace),{sep:true},...shareRows()],
    '편집': () => [
      ...[['실행 취소','undo','back'],['다시 실행','redo','redo'],['잘라내기','cut','edit'],['복사','copy','copy'],['붙여넣기','paste','clip']].map(([label,cmd,glyph]) =>
        item(label,glyph,async ()=>{
          els.input.focus();
          if (cmd !== 'paste') return document.execCommand(cmd);
          try {
            const text = await navigator.clipboard.readText();
            if (document.activeElement === els.input && text) document.execCommand('insertText',false,text);
            else flash('텍스트를 붙여넣으려면 입력창에서 Ctrl+V를 누르세요');
          } catch { flash('입력창에서 Ctrl+V를 누르세요'); }
        })),
      item('입력 내용 전체 선택','edit',()=>{ els.input.focus(); els.input.select(); }),
      {sep:true},item('대화 검색','search',()=>toggleSearch(true)),item('설정','gear',()=>openSettings())],
    '보기': () => [item('사이드바 전환','panel',()=>applyCollapsed(els.app.dataset.collapsed !== 'true')),item(side.hidden ? '작업 패널 열기' : '작업 패널 닫기','files',()=> $('panel-btn').click()),{sep:true},...Array.from(side.querySelectorAll('.side-tab'), b=>item(b.textContent,'chev',()=>openSide(b.dataset.tab)))],
    '도움말': () => ['guide','keys'].map(key => {
      const b = els.pop.querySelector('[data-act="'+key+'"]');
      return item(b.querySelector('span').textContent, b.querySelector('i')?.dataset.i || 'help', ()=>b.click());
    })
  };
  deskButton(nav,'nav-prev','이전 대화','back',()=>travel(-1));
  deskButton(nav,'nav-next','다음 대화','fwd',()=>travel(1));
  let menuOrder = Object.keys(groups);
  deskButton(nav,'desk-more','앱 메뉴','menu',b=>deskMenu(b,menuOrder.map(label=>({label,sub:groups[label],more:true}))));
  const menuButtons = Object.entries(groups).map(([name,rows],i)=>deskButton(nav,'desk-'+i,name,null,b=>deskMenu(b,rows())));
  const tools = document.createElement('div');
  tools.className = 'desk-tools';
  const panel = $('panel-btn');
  panel.before(tools);
  deskButton(tools,'desk-export','대화 내보내기','download',b=>deskMenu(b,shareRows()));
  deskButton(tools,'desk-outline','질문 목차','outline',b=>deskMenu(b,outline()));
  tools.append(panel);
  function applyInterface(o) {
    DEFAULT_PH = o.placeholder;
    els.input.placeholder = DEFAULT_PH;
    const buttons = new Map(menuOrder.map((name,i)=>[name,menuButtons[i]]));
    menuOrder = o.menus;
    nav.append(...menuOrder.map(name=>buttons.get(name)));
    const extra = {
      search:['대화 검색','search',()=>toggleSearch(true)],
      settings:['설정','gear',()=>openSettings()],
      space:['스페이스','space',()=>openSpace()],
      sidebar:['사이드바 전환','panel',()=>applyCollapsed(els.app.dataset.collapsed !== 'true')],
      keys:['키보드 단축키','kbd',()=>openSettings('keys')]
    };
    tools.replaceChildren(...o.toolbar.map(id=>id==='panel' ? panel :
      $('desk-'+id) || deskButton(tools,'desk-'+id,...extra[id])));
    $('send').parentElement.append(...o.composer.map(id=>$(id)));
    const combos = KEYMAP_DEFS.map(d=>userKeys[d.id] || o.shortcuts[d.id]);
    if (new Set(combos).size === combos.length)
      for (const d of KEYMAP_DEFS) d.def = o.shortcuts[d.id];
    $('voice-btn').title = '음성 대화 (' + keyOf('voice') + ')';
  }
  panel.innerHTML = icon('panel');
  panel.title = '작업 패널 열기 또는 닫기 (Ctrl+.)';
  panel.setAttribute('aria-label', panel.title);
  panel.setAttribute('aria-controls','side');
  syncTrail();
  side.querySelectorAll('.side-tab').forEach((b) => b.addEventListener('click', () => openSide(b.dataset.tab)));
  $('side-filter').addEventListener('input', () => renderSide());
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === '.') { e.preventDefault(); side.hidden ? openSide() : closeSide(); } });
  function renderSide() {
    if (side.hidden) return;
    side.querySelectorAll('.side-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === sideTab)));
    const body = $('side-body'); const filter = $('side-filter'); filter.hidden = sideTab !== 'files' || !!VIEW.files;
    const pvOn = sideTab === 'preview'; $('side-preview').hidden = !pvOn; body.hidden = pvOn; if (pvOn) filter.hidden = true;
    body.innerHTML = '';
    if (pvOn) { previewShow(); return; }
    if (VIEW[sideTab]) { renderViewer(body, VIEW[sideTab], sideTab); return; }
    const chat = state.current;
    if (sideTab === 'changes') {
      const rows = [];
      (chat ? chat.messages : []).forEach((m, i) => { const a = m.meta && m.meta.agent; if (a && a.files) a.files.forEach((f) => rows.push({ f, m, i })); });
      if (!rows.length) { body.innerHTML = '<div class="side-note">바뀐 파일 없음</div>'; return; }
      rows.reverse().forEach(({ f, m, i }) => {
        const st = m.applied ? '적용됨' : m.discarded ? '버림' : m.reverted ? '되돌림' : '적용 전';
        const d = document.createElement('details'); d.className = 'chg';
        d.innerHTML = `<summary><span class="cp" title="${esc(f.path)}">${esc(f.path)}</span><span class="ad">+${f.added} −${f.removed}</span><span class="cs">${st}</span></summary><pre class="agent-diff">${f.diff.split('\n').map((l) => `<span class="${l[0] === '+' ? 'dadd' : l[0] === '-' ? 'ddel' : ''}">${esc(l)}</span>`).join('')}</pre>`;
        d.querySelector('summary').addEventListener('dblclick', () => { const msgEl = els.messages.querySelector(`.msg[data-idx="${i}"]`); if (msgEl) msgEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
        body.appendChild(d);
      });
      return;
    }
    if (sideTab === 'kb') { renderKb(body); return; }
    const folder = chat && chat.folder;
    if (!folder) { body.innerHTML = '<div class="side-note">연결된 폴더 없음</div>'; return; }
    const extras = extraRoots(chat);
    Promise.all([projectFiles(), ...extras.map((x) => filesOf(x.path))]).then(([list, ...xl]) => {
      if (sideTab !== 'files' || side.hidden) return;
      const q = filter.value.trim().toLowerCase();
      if (q) {
        list.filter((f) => f.toLowerCase().includes(q)).slice(0, 300).forEach((f) => body.appendChild(treeRow(f, f, 0, false)));
        extras.forEach((x, i) => xl[i].filter((f) => f.toLowerCase().includes(q)).slice(0, 100).forEach((f) => body.appendChild(treeRow(x.name + '/' + f, f, 0, false, x))));
        if (!body.children.length) body.innerHTML = '<div class="side-note">맞는 파일이 없습니다</div>';
        return;
      }
      const draw = (files, rootDir, depth0) => {
        const tree = {}; files.forEach((f) => { let n = tree; f.split('/').forEach((p, i, a) => { n[p] = n[p] || (i === a.length - 1 ? null : {}); if (n[p]) n = n[p]; }); });
        const walk = (node, pre, depth) => Object.keys(node).sort((a, b) => (node[a] === null) - (node[b] === null) || a.localeCompare(b)).forEach((k) => {
          const p = pre ? pre + '/' + k : k; const dir = node[k] !== null;
          body.appendChild(treeRow(k, p, depth, dir, rootDir));
          if (dir && treeOpen.has(rootDir ? rootDir.path + '|' + p : p)) walk(node[k], p, depth + 1);
        });
        walk(tree, '', depth0);
      };
      draw(list, null, 0);
      // 함께 붙인 폴더: 맨 아래에 폴더 이름 줄로(눌러서 펼치기)
      extras.forEach((x, i) => {
        const k = 'root|' + x.path; const open = treeOpen.has(k);
        const h = document.createElement('div'); h.className = 'tree-row tree-root'; h.title = x.path + '\n입력창에 @' + x.name + '/경로 로 붙일 수 있습니다';
        h.innerHTML = `<span class="tc">${open ? '▾' : '▸'}</span>${icon('folder')}<span class="trn"></span>`; h.querySelector('.trn').textContent = x.name;
        h.addEventListener('click', () => { open ? treeOpen.delete(k) : treeOpen.add(k); renderSide(); });
        body.appendChild(h);
        if (open) draw(xl[i], x, 1);
      });
    });
  }
  // ---- 12-07 오른쪽 패널 '자료': 자료 창고(팩 목록·켜고 끄기·만들기·가져오기·지우기·찾기) ----
  const KB = { q: '', hits: null, searching: false, prog: {}, building: null };
  const KB_BASE = [{ key: 'unity', id: 'unity-api', name: 'Unity API', src: 'unity' }, { key: 'dotnet', id: 'dotnet-api', name: 'C#·.NET API', src: 'dotnet' }];
  const mb = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + 'GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + 'MB' : Math.max(1, Math.round(b / 1e3)) + 'KB');
  window.poly.on('kb:progress', (p) => {
    if (p.done) { delete KB.prog[p.key]; KB.building = null; } else { KB.prog[p.key] = p.text; KB.building = p.key; }
    if (!side.hidden && sideTab === 'kb') { const el = $('side-body').querySelector(`[data-kb-prog="${CSS.escape(p.key)}"]`); if (el && !p.done) el.textContent = p.text.replace(/조각$/, '조각'); }
  });
  async function kbRun(key, fn, okText) {
    KB.building = key; KB.prog[key] = '준비 중'; renderSide();
    const r = await fn(); KB.building = null; delete KB.prog[key];
    if (r && r.error) flash(r.error); else if (r && r.ok) flash(`${okText} · ${r.seconds.toFixed(0)}초`);
    renderSide();
  }
  // ---- 12-07 패널 안 보기 화면: 파일·자료 문서를 줄 번호와 함께 읽기 전용으로 보여 준다(편집은 편집기에서) ----
  const VIEW = {}; // 탭 이름 -> { title, sub, text, error, lang, actions:[{label, icon, fn}], back }
  function openViewer(tab, v) { VIEW[tab] = v; renderSide(); }
  // 색칠은 대화 코드 블록과 같은 highlight() 를 쓴다. 파일 확장자 -> 그 언어 이름
  const EXT_LANG = { shader: 'cpp', hlsl: 'cpp', cginc: 'cpp', compute: 'cpp', cc: 'cpp', mjs: 'js', cjs: 'js', asmdef: 'json', asmref: 'json' };
  const langOf = (name) => { const e = String(name).split('.').pop().toLowerCase(); return EXT_LANG[e] || (LANG[e] ? e : ''); };
  function renderViewer(body, v, tab) {
    body.innerHTML = '';
    const hd = document.createElement('div'); hd.className = 'vw-head';
    hd.innerHTML = `<button type="button" class="icon-btn vw-back" title="뒤로" aria-label="뒤로">${icon('back')}</button><div class="vw-t"><strong></strong><small></small></div><span class="vw-acts"></span>`;
    hd.querySelector('strong').textContent = v.title; hd.querySelector('strong').title = v.title; hd.querySelector('small').textContent = v.sub || '';
    hd.querySelector('.vw-back').addEventListener('click', () => { delete VIEW[tab]; if (v.back) v.back(); renderSide(); });
    const acts = hd.querySelector('.vw-acts');
    if (v.editable && v.text != null && !v.edit) { const eb = document.createElement('button'); eb.type = 'button'; eb.className = 'kb-btn vw-editbtn'; eb.textContent = '편집'; eb.title = '여기서 고치기 (저장: Ctrl+S)'; eb.addEventListener('click', () => { v.edit = { text: v.text, base: v.text }; renderSide(); }); acts.appendChild(eb); }
    (v.actions || []).forEach((a) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn'; b.title = a.label; b.setAttribute('aria-label', a.label); b.innerHTML = icon(a.icon); b.addEventListener('click', a.fn); acts.appendChild(b); });
    // 12-07 전체 화면(보기·편집 둘 다). 미리 보기 전체 화면과 같은 방식
    const fb = document.createElement('button'); fb.type = 'button'; fb.className = 'icon-btn vw-full'; fb.addEventListener('click', () => previewFull()); hd.appendChild(fb); fullBtn(fb);
    body.appendChild(hd);
    if (v.edit && v.text != null) { renderEditor(body, v, hd, tab); return; }
    const box = document.createElement('div'); box.className = 'vw';
    if (v.text == null) { box.innerHTML = `<div class="side-note">${esc(v.error || '여는 중')}</div>`; body.appendChild(box); return; }
    const MAXL = 20000; let text = v.text; const lines = text.split('\n'); let cut = false;
    if (lines.length > MAXL) { text = lines.slice(0, MAXL).join('\n'); cut = true; }
    const n = Math.min(lines.length, MAXL);
    let g = ''; for (let i = 1; i <= n; i++) g += i + '\n';
    if (v.wrap) box.classList.add('vw-wrap');
    box.innerHTML = (v.wrap ? '' : `<pre class="vw-gut" aria-hidden="true">${g}</pre>`) + `<pre class="vw-code"><code>${highlight(text, v.lang)}</code></pre>`;
    body.appendChild(box);
    if (cut) { const c = document.createElement('div'); c.className = 'side-note'; c.textContent = `앞 ${MAXL}줄만 보여 줌`; body.appendChild(c); }
  }
  // 12-07 파일 직접 고치기: 색칠된 글 위에 투명 입력칸을 겹친다. Ctrl+S 저장(백업 후), Esc 취소, 저장 뒤 되돌리기
  function renderEditor(body, v, hd, tab) {
    const acts = hd.querySelector('.vw-acts'); acts.innerHTML = '';
    // 상태 글(저장 안 됨 등)은 단추 옆이 아니라 제목 아래 줄 앞에 둔다(좁아도 안 찌그러지게)
    const small = hd.querySelector('.vw-t small'); small.textContent = '';
    const st = document.createElement('span'); st.className = 'vw-state'; const subT = document.createElement('span'); subT.textContent = v.sub || '';
    small.append(st, subT);
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'kb-btn vw-btn'; cancel.textContent = '취소'; cancel.title = '편집 그만두기 (Esc)';
    const save = document.createElement('button'); save.type = 'button'; save.className = 'kb-btn kb-primary vw-btn'; save.textContent = '저장'; save.title = '저장 (Ctrl+S)';
    acts.append(cancel, save);
    const box = document.createElement('div'); box.className = 'vw vw-edit';
    box.innerHTML = `<pre class="vw-gut" aria-hidden="true"></pre><div class="vw-ed"><pre class="vw-code vw-hl" aria-hidden="true"><code></code></pre><textarea class="vw-ta" spellcheck="false" autocomplete="off" aria-label="파일 내용"></textarea></div>`;
    body.appendChild(box);
    const ta = box.querySelector('.vw-ta'), code = box.querySelector('.vw-hl code'), gut = box.querySelector('.vw-gut');
    ta.value = v.edit.text;
    let hlT = 0;
    const paint = () => { const t = ta.value; code.innerHTML = highlight(t + (t.endsWith('\n') ? ' ' : ''), v.lang); const n = t.split('\n').length; let g = ''; for (let i = 1; i <= n; i++) g += i + '\n'; gut.textContent = g; };
    const dirty = () => ta.value !== v.edit.base;
    const sync = () => { v.edit.text = ta.value; st.textContent = dirty() ? '저장 안 됨' : ''; hd.classList.toggle('vw-dirty', dirty()); save.disabled = !dirty(); };
    paint(); sync();
    ta.addEventListener('input', () => { sync(); clearTimeout(hlT); hlT = setTimeout(paint, ta.value.length > 60000 ? 250 : 30); });
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); doSave(); }
      else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { e.preventDefault(); const s = ta.selectionStart, en = ta.selectionEnd; ta.setRangeText('    ', s, en, 'end'); ta.dispatchEvent(new Event('input')); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (els.app.classList.contains('pv-full')) previewFull(false); else doCancel(); }
    });
    const doCancel = async () => { if (dirty() && !(await confirmDialog({ title: '고친 내용을 버릴까요?', body: '저장하지 않은 내용이 사라집니다.', ok: '버리기', danger: true }))) return; v.edit = null; renderSide(); };
    async function doSave() {
      if (!dirty()) return; save.disabled = true; st.textContent = '저장 중…';
      const r = await window.poly.writeFile(v.folder, v.sub, ta.value, v.edit.base);
      if (!r || r.error) { st.textContent = '저장 못 함'; save.disabled = false; flash((r && r.error) || '저장하지 못했습니다'); return; }
      const before = v.edit.base; v.text = ta.value; v.edit.base = ta.value; sync(); st.textContent = '저장됨'; fileCache.clear();
      undoChip(`${v.title} 저장했습니다 (백업 있음)`, async () => { const x = await window.poly.restoreFile(v.folder, v.sub, r.backup); if (x && x.ok) { v.text = before; if (v.edit) { v.edit = null; } renderSide(); flash('저장 전으로 되돌렸습니다'); } else flash((x && x.error) || '되돌리지 못했습니다'); });
    }
    cancel.addEventListener('click', doCancel); save.addEventListener('click', doSave);
    setTimeout(() => ta.focus(), 30);
  }
  function undoChip(text, onUndo) {
    const c = document.createElement('span'); c.className = 'achip saved'; c.textContent = text + '  ·  ';
    const u = document.createElement('button'); u.type = 'button'; u.className = 'chip-undo'; u.textContent = '되돌리기'; c.appendChild(u);
    const drop = () => { c.remove(); if (!els.chipsRow.children.length) els.chipsRow.hidden = true; };
    u.addEventListener('click', () => { drop(); onUndo(); });
    els.chipsRow.hidden = false; els.chipsRow.appendChild(c); setTimeout(drop, 10000);
  }
  // 파일 탭에서 파일 한 번 클릭: 보기 화면
  async function viewFile(rel, root = null) {
    const folder = root ? root.path : state.current && state.current.folder; if (!folder) return; const at = root ? root.name + '/' + rel : rel;
    if (/\.(pdf|png|jpe?g|gif|webp|svg|bmp|ico|mp4|webm|mp3|wav|ogg)$/i.test(rel)) { previewOpen(fileUrl(folder, rel)); return; } // PDF·사진·영상은 미리 보기 탭에서
    const name = rel.split('/').pop(); const isHtml = /\.html?$/i.test(rel);
    const actions = [
      { label: '입력창에 @경로 넣기', icon: 'at', fn: () => { const v = els.input.value; els.input.value = (v && !/\s$/.test(v) ? v + ' ' : v) + '@' + at + ' '; autosize(); els.input.focus(); } },
      { label: '편집기로 열기', icon: 'external', fn: () => window.poly.openFile(folder, rel) },
    ];
    if (isHtml) actions.unshift({ label: '미리 보기에서 열기', icon: 'globe', fn: () => previewOpen(fileUrl(folder, rel)) });
    VIEW.files = { title: name, sub: rel, text: null, lang: langOf(name), actions, folder, root: root ? root.name : '', editable: !/(^|\/)(\.env[^/]*|node_modules|\.git)(\/|$)|\.(pem|key|pfx|p12)$/i.test(rel) }; renderSide();
    const r = await window.poly.readFile(folder, rel);
    if (!VIEW.files || VIEW.files.sub !== rel) return;
    if (r && r.text != null) VIEW.files.text = r.text; else VIEW.files.error = (r && r.error) || '읽지 못했습니다';
    renderSide();
  }
  const fileUrl = (folder, rel) => 'file:///' + (String(folder).replace(/\\/g, '/').replace(/\/$/, '') + '/' + rel).split('/').map((s, i) => (i === 0 && /:$/.test(s) ? s : encodeURIComponent(s))).join('/');

  // 팩 안 둘러보기: 문서 목록(이름으로 거르기) -> 문서 원문
  async function renderKbPack(body) {
    const o = KB.open; const LIM = 200;
    const r = await window.poly.kbDocs(o.id, { q: o.q, offset: o.offset, limit: LIM });
    if (side.hidden || sideTab !== 'kb' || KB.open !== o) return;
    body.innerHTML = '';
    const hd = document.createElement('div'); hd.className = 'vw-head';
    hd.innerHTML = `<button type="button" class="icon-btn vw-back" title="팩 목록" aria-label="팩 목록">${icon('back')}</button><div class="vw-t"><strong></strong><small></small></div><span class="vw-acts"></span>`;
    hd.querySelector('strong').textContent = o.name;
    hd.querySelector('small').textContent = r && !r.error ? `문서 ${r.total.toLocaleString()}개` : '';
    hd.querySelector('.vw-back').addEventListener('click', () => { KB.open = null; renderSide(); });
    const acts = hd.querySelector('.vw-acts');
    const act = (label, ic, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn'; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = icon(ic); b.addEventListener('click', fn); acts.appendChild(b); };
    if (o.source) act('원본 폴더 열기', 'folder', async () => { const x = await window.poly.kbOpenSource(o.id); if (x && x.error) flash(x.error); });
    if (o.source && !o.base) act('원본 폴더에서 다시 만들기', 'redo', () => { if (KB.building) return flash('다른 팩을 만드는 중입니다'); kbRun(o.id, () => window.poly.kbBuildFrom(o.id), `${o.name} 다시 만듦`); });
    body.appendChild(hd);
    const note = document.createElement('div'); note.className = 'kb-note';
    note.textContent = o.base ? '이 컴퓨터의 공식 문서에서 만든 팩이라 읽기만 됩니다.' : o.source ? '내용을 바꾸려면 원본 폴더의 파일을 고친 뒤 다시 만들기.' : '가져온 팩이라 읽기만 됩니다.';
    body.appendChild(note);
    const f = document.createElement('input'); f.type = 'search'; f.className = 'side-filter kb-filter'; f.placeholder = '문서 이름으로 찾기'; f.value = o.q; f.autocomplete = 'off';
    let t = 0; f.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { o.q = f.value.trim(); o.offset = 0; renderSide(); }, 200); });
    body.appendChild(f);
    if (!r || r.error) { const e = document.createElement('div'); e.className = 'side-note'; e.textContent = (r && r.error) || '팩을 열지 못했습니다'; body.appendChild(e); return; }
    const list = document.createElement('div'); list.className = 'kb-docs';
    r.items.forEach((d) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tree-row kb-doc';
      b.innerHTML = `${icon('file')}<span class="kb-dn"></span><span class="kb-ns"></span><small></small>`;
      const full = String(d.title || d.doc); const cut = full.lastIndexOf('.', full.indexOf('(') > 0 ? full.indexOf('(') : full.length); // 짧은 이름 + 흐린 이름공간
      b.querySelector('.kb-dn').textContent = cut > 0 ? full.slice(cut + 1) : full; b.querySelector('.kb-ns').textContent = cut > 0 ? full.slice(0, cut) : ''; b.title = d.doc;
      b.querySelector('small').textContent = d.chunks > 1 ? `${d.chunks}조각` : '';
      b.addEventListener('click', async () => {
        const title = String(d.title || d.doc);
        VIEW.kb = { title, sub: o.name, text: null, lang: /\.(cs|js|ts|py|cpp|h|shader|json)$/i.test(d.doc) ? langOf(d.doc) : '', actions: [] }; renderSide();
        const x = await window.poly.kbReadDoc(o.id, d.doc);
        if (!VIEW.kb || VIEW.kb.title !== title) return;
        if (x && x.text != null) {
          VIEW.kb.text = x.text; VIEW.kb.sub = x.path ? `${o.name} · ${x.path}` : o.name; VIEW.kb.wrap = !VIEW.kb.lang;
          VIEW.kb.actions = [{ label: '복사', icon: 'copy', fn: () => { copyTextNotice(x.text); } }];
        } else VIEW.kb.error = (x && x.error) || '읽지 못했습니다';
        renderSide();
      });
      list.appendChild(b);
    });
    if (!r.items.length) list.innerHTML = '<div class="side-note">맞는 문서 없음</div>';
    body.appendChild(list);
    if (r.total > LIM) {
      const pg = document.createElement('div'); pg.className = 'kb-page';
      pg.innerHTML = `<button type="button" class="icon-btn" aria-label="앞 쪽">${icon('back')}</button><span>${o.offset + 1}–${Math.min(r.total, o.offset + LIM)} / ${r.total.toLocaleString()}</span><button type="button" class="icon-btn" aria-label="다음 쪽">${icon('fwd')}</button>`;
      const [pv, nx] = pg.querySelectorAll('button'); pv.disabled = o.offset === 0; nx.disabled = o.offset + LIM >= r.total;
      pv.addEventListener('click', () => { o.offset = Math.max(0, o.offset - LIM); renderSide(); });
      nx.addEventListener('click', () => { o.offset += LIM; renderSide(); });
      body.appendChild(pg);
    }
  }

  async function renderKb(body) {
    if (KB.open) return renderKbPack(body);
    const [list, src] = await Promise.all([window.poly.kbList(), window.poly.kbSources()]);
    if (side.hidden || sideTab !== 'kb') return;
    if (src && src.building) KB.building = src.building;
    body.innerHTML = '';
    const packs = Array.isArray(list) ? list : [];
    // 찾기
    const sb = document.createElement('form'); sb.className = 'kb-search';
    sb.innerHTML = `<input type="search" placeholder="자료에서 찾기" autocomplete="off"><button type="submit" class="icon-btn" aria-label="찾기">${icon('search')}</button>`;
    const qi = sb.querySelector('input'); qi.value = KB.q;
    sb.addEventListener('submit', async (e) => { e.preventDefault(); KB.q = qi.value.trim(); if (!KB.q) { KB.hits = null; renderSide(); return; } KB.searching = true; renderSide(); const r = await window.poly.kbSearch(KB.q, { limit: 8 }); KB.searching = false; KB.hits = Array.isArray(r) ? r.filter((h, i, a) => i < 3 || h.score / a[0].score >= 0.35).slice(0, 6) : []; renderSide(); }); // 맨 위보다 많이 약한 것(낱말 하나만 겹침)은 뺀다
    qi.addEventListener('search', () => { if (!qi.value) { KB.q = ''; KB.hits = null; renderSide(); } });
    body.appendChild(sb);
    if (KB.searching || KB.hits) {
      const res = document.createElement('div'); res.className = 'kb-hits';
      if (KB.searching) res.innerHTML = '<div class="side-note">찾는 중</div>';
      else if (!KB.hits.length) res.innerHTML = '<div class="side-note">맞는 자료 없음</div>';
      else KB.hits.forEach((h) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'kb-hit';
        b.innerHTML = '<span class="kb-hit-h"></span><span class="kb-hit-p"></span><span class="kb-hit-s"></span>';
        b.querySelector('.kb-hit-h').textContent = String(h.heading || h.doc).replace(/^(UnityEngine|UnityEditor|System)\./, ''); b.title = h.heading || h.doc; b.querySelector('.kb-hit-p').textContent = h.packName; b.querySelector('.kb-hit-s').textContent = h.snippet || '';
        b.addEventListener('click', () => openRef({ pack: h.pack, id: h.id, doc: h.doc, heading: h.heading, packName: h.packName }));
        res.appendChild(b);
      });
      body.appendChild(res);
    }
    // 팩 목록
    const total = packs.reduce((n, p) => n + (p.fileBytes || 0), 0);
    const hd = document.createElement('div'); hd.className = 'kb-head';
    hd.innerHTML = `<span>팩 ${packs.length}${packs.length ? ' · ' + mb(total) : ''}</span><span class="kb-acts"><button type="button" class="icon-btn kb-btn kb-imp" title="팩 가져오기 (.kbpack)" aria-label="팩 가져오기">${icon('import')}</button><button type="button" class="icon-btn kb-btn kb-fold" title="폴더로 팩 만들기" aria-label="폴더로 팩 만들기">${icon('folderPlus')}</button><button type="button" class="icon-btn kb-dir" title="팩 폴더 열기" aria-label="팩 폴더 열기">${icon('folder')}</button></span>`;
    hd.querySelector('.kb-imp').addEventListener('click', async () => { const r = await window.poly.kbImport(); if (r && r.error) flash(r.error); else if (r) flash(`${r.meta.name} 가져옴${r.replaced ? ' · 옛 버전은 휴지통' : ''}`); renderSide(); });
    hd.querySelector('.kb-fold').addEventListener('click', () => { if (KB.building) return flash('다른 팩을 만드는 중입니다'); kbRun('folder', () => window.poly.kbBuildFolder(), '폴더 팩 만듦'); });
    hd.querySelector('.kb-dir').addEventListener('click', () => window.poly.kbOpenDir());
    hd.querySelectorAll('.kb-btn').forEach((b) => { b.disabled = !!KB.building; });
    body.appendChild(hd);
    const box = document.createElement('div'); box.className = 'kb-list';
    if (!packs.length) box.innerHTML = '<div class="side-note">팩 없음</div>';
    packs.forEach((p) => {
      const base = KB_BASE.find((x) => x.id === p.id);
      const row = document.createElement('div'); row.className = 'kb-pack' + (p.on ? '' : ' off');
      row.innerHTML = `<div class="kb-pt"><strong></strong><small></small><small class="kb-prog" data-kb-prog="${esc(base ? base.key : p.id)}"></small></div>`
        + `<button type="button" class="kb-sw" role="switch" aria-checked="${p.on}" title="${p.on ? '켜짐 · 답할 때 찾음' : '꺼짐'}"><i></i></button>`
        + `<button type="button" class="icon-btn kb-more" aria-label="더 보기">${icon('dots')}</button><div class="menu kb-menu" hidden></div>`;
      row.querySelector('strong').textContent = p.name;
      row.querySelector('small').textContent = [mb(p.fileBytes || 0), `조각 ${Number(p.chunks || 0).toLocaleString()}`, p.builtAt ? String(p.builtAt).slice(5, 10).replace('-', '.') : '', p.vec === 'ready' ? '뜻 찾기 됨' : p.vec === 'stale' ? '뜻 찾기 다시 필요' : ''].filter(Boolean).join(' · '); row.title = [p.category, p.license, p.source].filter(Boolean).join('\n');
      const key = base ? base.key : p.id; if (KB.prog[key]) row.querySelector('.kb-prog').textContent = KB.prog[key];
      row.querySelector('.kb-sw').addEventListener('click', async () => { await window.poly.kbSetOn(p.id, !p.on); renderSide(); });
      const pt = row.querySelector('.kb-pt'); pt.classList.add('kb-open'); pt.setAttribute('role', 'button'); pt.tabIndex = 0;
      const go = () => { KB.open = { id: p.id, name: p.name, q: '', offset: 0, source: p.source, base: !!base, folder: String(p.category || '').startsWith('개발/내 자료') }; renderSide(); };
      pt.addEventListener('click', go); pt.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const menu = row.querySelector('.kb-menu');
      const item = (label, fn, danger) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'menu-item' + (danger ? ' danger' : ''); b.innerHTML = `<span class="mi-t"><strong></strong></span>`; b.querySelector('strong').textContent = label; b.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = true; fn(); }); menu.appendChild(b); };
      item('내용 보기', () => { KB.open = { id: p.id, name: p.name, q: '', offset: 0, source: p.source, base: !!base }; renderSide(); });
      if (base) item('다시 만들기 (원본 문서에서)', () => { if (KB.building) return flash('다른 팩을 만드는 중입니다'); kbRun(base.key, () => window.poly.kbBuild(base.key), `${base.name} 다시 만듦`); });
      else if (p.source) item('다시 만들기 (원본 폴더에서)', () => { if (KB.building) return flash('다른 팩을 만드는 중입니다'); kbRun(p.id, () => window.poly.kbBuildFrom(p.id), `${p.name} 다시 만듦`); });
      // 12-07 뜻으로 찾기(낱말이 달라도 비슷한 뜻을 찾음). 처음 한 번 준비(벡터 만들기)가 필요하다
      if (p.vec !== 'ready') item(p.vec === 'stale' ? '뜻으로 찾기 다시 준비' : '뜻으로 찾기 준비', () => { if (KB.building) return flash('다른 팩을 만드는 중입니다'); const k = base ? base.key : p.id; kbRun(k, () => window.poly.kbEmbed(p.id, k), `${p.name} 뜻으로 찾기 준비 끝`); });
      if (p.source) item('원본 폴더 열기', async () => { const r = await window.poly.kbOpenSource(p.id); if (r && r.error) flash(r.error); });
      item('지우기', async () => {
        const ok = await confirmDialog({ title: '팩을 지울까요?', body: `${p.name} · ${mb(p.fileBytes || 0)} · 휴지통으로 옮깁니다${base ? ' (다시 만들 수 있음)' : ''}`, ok: '지우기', danger: true });
        if (!ok) return; const r = await window.poly.kbRemove(p.id); if (r && r.error) flash(r.error); renderSide();
      }, true);
      row.querySelector('.kb-more').addEventListener('click', (e) => { e.stopPropagation(); const open = menu.hidden; body.querySelectorAll('.kb-menu').forEach((m) => { m.hidden = true; }); menu.hidden = !open; });
      box.appendChild(row);
    });
    // 이 컴퓨터에서 만들 수 있는데 아직 없는 기본 팩
    KB_BASE.filter((b) => !packs.some((p) => p.id === b.id)).forEach((b) => {
      const ver = src && src[b.src]; const row = document.createElement('div'); row.className = 'kb-pack kb-missing';
      row.innerHTML = `<div class="kb-pt"><strong></strong><small></small><small class="kb-prog" data-kb-prog="${b.key}"></small></div><button type="button" class="kb-btn">만들기</button>`;
      row.querySelector('strong').textContent = b.name; row.querySelector('small').textContent = ver ? `이 컴퓨터의 문서 ${ver}` : '이 컴퓨터에 문서 없음';
      if (KB.prog[b.key]) row.querySelector('.kb-prog').textContent = KB.prog[b.key];
      const btn = row.querySelector('.kb-btn'); btn.disabled = !ver || !!KB.building;
      btn.addEventListener('click', () => kbRun(b.key, () => window.poly.kbBuild(b.key), `${b.name} 만듦`));
      box.appendChild(row);
    });
    if (KB.building === 'folder') { const n = document.createElement('div'); n.className = 'side-note'; n.textContent = '폴더 팩 만드는 중'; box.appendChild(n); }
    body.appendChild(box);
  }
  document.addEventListener('click', () => document.querySelectorAll('.kb-menu').forEach((m) => { m.hidden = true; }));

  function treeRow(label, p, depth, dir, root = null) {
    const key = root ? root.path + '|' + p : p;
    const r = document.createElement('div'); r.className = 'tree-row'; r.style.paddingLeft = 8 + depth * 14 + 'px'; r.title = dir ? p : `${p}\n클릭: 내용 보기 · 더블클릭: 편집기로 열기`;
    r.innerHTML = `<span class="tc">${dir ? (treeOpen.has(key) ? '▾' : '▸') : ''}</span>${icon(dir ? 'folder' : 'file')}<span>${esc(label)}</span>`;
    r.addEventListener('click', () => {
      if (dir) { treeOpen.has(key) ? treeOpen.delete(key) : treeOpen.add(key); renderSide(); return; }
      clearTimeout(r._t); r._t = setTimeout(() => viewFile(p, root), 220); // 더블클릭이면 보기 대신 편집기
    });
    if (!dir) r.addEventListener('dblclick', () => { clearTimeout(r._t); window.poly.openFile(root ? root.path : state.current.folder, p); });
    return r;
  }

  // ---- 12-07 미리 보기: 앱 안 웹(webview, 따로 쓰는 세션). 폐쇄망이면 이 컴퓨터 주소(localhost·파일)만 열린다 ----
  // 탭 여러 개(크롬처럼): 탭마다 webview 하나. 전체 화면(패널을 창 가득)·새 탭·닫기. 탭은 앱을 다시 켜면 주소로 되살린다
  const PV = { tabs: [], active: null, built: false, seq: 0 };
  const pvSaved = (() => { try { const s = JSON.parse(pref.get('poly.previewTabs', 'null')); if (s && Array.isArray(s.urls)) return s; } catch { /* 없음 */ } const u = pref.get('poly.previewUrl', ''); return { urls: u ? [u] : [], active: 0 }; })();
  const pvSave = () => pref.set('poly.previewTabs', JSON.stringify({ urls: PV.tabs.map((t) => t.url || ''), served: PV.tabs.map((t) => !!t.served), active: Math.max(0, PV.tabs.indexOf(PV.active)) }));
  function previewNorm(raw) {
    const s = String(raw || '').trim(); if (!s) return '';
    if (/^(https?|file):/i.test(s)) return s;
    if (/^[a-zA-Z]:[\\/]/.test(s)) return 'file:///' + s.replace(/\\/g, '/');
    if (/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(s) || /^:\d+/.test(s)) return 'http://' + s.replace(/^:/, 'localhost:');
    if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(s)) return 'https://' + s;
    return '';
  }
  const pvBox = () => $('side-preview');
  const pvTitle = (t) => (/^file:/.test(t.url) ? decodeURIComponent(t.url.split(/[?#]/)[0].split('/').pop()) : '') || t.title || (t.url ? t.url.replace(/^https?:\/\//, '').replace(/^file:\/\/\//, '').split(/[?#]/)[0].replace(/\/$/, '').split('/').pop() || t.url : '새 탭');
  function previewBuild() {
    if (PV.built) return; PV.built = true;
    const box = pvBox();
    box.innerHTML = `<div class="pv-tabrow"><div class="pv-tabs" role="tablist"></div></div><form class="pv-bar"><button type="button" class="icon-btn pv-b" title="뒤로 (Alt+←)" aria-label="뒤로">${icon('back')}</button><button type="button" class="icon-btn pv-f" title="앞으로 (Alt+→)" aria-label="앞으로">${icon('fwd')}</button><button type="button" class="icon-btn pv-r" title="새로 고침 (F5)" aria-label="새로 고침">${icon('redo')}</button><input class="pv-url" type="text" spellcheck="false" autocomplete="off" placeholder="localhost:5173 · 파일 경로 · 주소"><button type="button" class="icon-btn pv-x" title="기본 브라우저로 열기" aria-label="기본 브라우저로 열기">${icon('external')}</button><button type="button" class="icon-btn pv-full" title="전체 화면 (F11 · Esc 로 돌아가기)" aria-label="전체 화면">${icon('expand')}</button></form><div class="pv-prog" aria-hidden="true"><i></i></div><div class="pv-msg" hidden></div><div class="pv-empty"><button type="button" class="kb-btn pv-serve">로컬 서버로 띄우기</button></div><div class="pv-views"></div>`;
    const url = box.querySelector('.pv-url');
    box.querySelector('.pv-serve').addEventListener('click', previewServeHere);
    box.querySelector('.pv-bar').addEventListener('submit', (e) => { e.preventDefault(); previewOpen(url.value, { here: true }); url.blur(); });
    const wv = () => (PV.active && PV.active.ready ? PV.active.wv : null);
    box.querySelector('.pv-b').addEventListener('click', () => { const w = wv(); if (w && w.canGoBack && w.canGoBack()) w.goBack(); });
    box.querySelector('.pv-f').addEventListener('click', () => { const w = wv(); if (w && w.canGoForward && w.canGoForward()) w.goForward(); });
    box.querySelector('.pv-r').addEventListener('click', () => pvReload());
    box.querySelector('.pv-x').addEventListener('click', () => { const u = PV.active && PV.active.url; if (u && /^https?:/i.test(u)) window.poly.openLink(u).then((x) => { if (x && x.blocked) flash('폐쇄망 모드라 바깥 브라우저로 열지 않습니다'); }); else if (u) flash('바깥 주소만 기본 브라우저로 엽니다'); });
    box.querySelector('.pv-tabrow').append(box.querySelector('.pv-full'));
    box.querySelector('.pv-full').addEventListener('click', () => previewFull());
    url.addEventListener('focus', () => url.select());
    box.addEventListener('keydown', (e) => {
      if (e.ctrlKey && (e.key === 't' || e.key === 'T')) { e.preventDefault(); pvNewTab(''); url.focus(); }
      else if (e.ctrlKey && (e.key === 'w' || e.key === 'W')) { e.preventDefault(); if (PV.active) pvClose(PV.active); }
      else if (e.key === 'F5') { e.preventDefault(); pvReload(); }
      else if (e.key === 'F11') { e.preventDefault(); previewFull(); }
    });
    pvSaved.urls.forEach((u, i) => { const t = pvNewTab(u, { lazy: true }); if (pvSaved.served && pvSaved.served[i]) t.served = true; });
    if (!PV.tabs.length) pvNewTab('');
    pvActivate(PV.tabs[Math.min(pvSaved.active || 0, PV.tabs.length - 1)]);
  }
  function pvNewTab(u, { lazy = false } = {}) {
    const t = { id: ++PV.seq, url: u || '', title: '', wv: null, ready: false, lazy: !!u && lazy };
    PV.tabs.push(t); if (u && !lazy) pvLoad(t, u); pvRenderTabs(); return t;
  }
  // 12-07 이 컴퓨터의 PDF 는 앱의 PDF 화면(그리기·형광펜·글 상자·저장)으로 연다. 그 밖은 webview
  const pvLocalPdf = (u) => /^file:/i.test(u || '') && /\.pdf$/i.test(String(u).split(/[?#]/)[0]);
  const pvFilePath = (u) => { try { return decodeURIComponent(new URL(u).pathname).replace(/^\/([a-zA-Z]:)/, '$1').replace(/\//g, '\\'); } catch { return ''; } };
  function pvEnsurePdf(t) {
    const f = document.createElement('iframe'); f.className = 'pv-view pv-pdf'; f.hidden = t !== PV.active; f.title = 'PDF';
    pvBox().querySelector('.pv-views').appendChild(f); t.wv = f; t.kind = 'pdf'; t.ready = true;
    f.addEventListener('load', () => { clearTimeout(t.stopT); t.stopT = setTimeout(() => { t.loading = false; pvRenderTabs(); }, Math.max(0, 500 - (Date.now() - (t.loadAt || 0)))); });
    return f;
  }
  function pvEnsureView(t) {
    if (t.wv && (t.kind === 'pdf') !== pvLocalPdf(t.url)) { t.wv.remove(); t.wv = null; t.ready = false; t.kind = null; }
    if (t.wv) return t.wv;
    if (pvLocalPdf(t.url)) return pvEnsurePdf(t);
    const w = document.createElement('webview'); w.className = 'pv-view'; w.setAttribute('partition', 'persist:preview'); w.setAttribute('plugins', ''); w.hidden = t !== PV.active;
    pvBox().querySelector('.pv-views').appendChild(w); t.wv = w;
    const msg = pvBox().querySelector('.pv-msg');
    w.addEventListener('dom-ready', () => { t.ready = true; });
    const sync = (e) => { if (e.url && e.url !== 'about:blank') { t.url = e.url; if (t === PV.active) pvBox().querySelector('.pv-url').value = e.url; pvSave(); pvRenderTabs(); } };
    w.addEventListener('did-navigate', sync); w.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) sync(e); });
    w.addEventListener('page-title-updated', (e) => { t.title = e.title; pvRenderTabs(); });
    w.addEventListener('did-start-loading', () => { clearTimeout(t.stopT); t.loading = true; t.loadAt = Date.now(); if (t === PV.active) msg.hidden = true; pvRenderTabs(); });
    // 이 컴퓨터 안 페이지는 너무 빨리 끝나 표시가 안 보이므로 최소 0.5초는 돌게 한다
    w.addEventListener('did-stop-loading', () => { clearTimeout(t.stopT); t.stopT = setTimeout(() => { t.loading = false; t.doneAt = Date.now(); pvRenderTabs(); }, Math.max(0, 500 - (Date.now() - (t.loadAt || 0)))); });
    w.addEventListener('did-fail-load', (e) => { if (!e.isMainFrame || e.errorCode === -3) return; t.error = e.errorCode === -20 || e.errorCode === -301 ? '막힌 주소입니다' : `열지 못했습니다 (${e.errorDescription || e.errorCode})`; if (t === PV.active) { msg.hidden = false; msg.textContent = t.error; } });
    return w;
  }
  function pvLoad(t, u) {
    t.url = u; t.lazy = false; t.error = null; const w = pvEnsureView(t);
    if (t.kind === 'pdf') { t.title = ''; t.loading = true; t.loadAt = Date.now(); w.src = 'pdfedit.html?f=' + encodeURIComponent(pvFilePath(u)); }
    else if (t.ready) w.loadURL(u); else w.setAttribute('src', u);
    pvSave(); pvRenderTabs();
  }
  // 새로 고침: 캐시를 무시하고 다시 받는다(고친 파일이 바로 보이게). 읽는 중이면 멈춘다
  function pvReload() {
    const t = PV.active; if (!t || !t.url) return;
    if (t.kind === 'pdf') { pvConfirmLeave(t, '다시 불러올까요?').then((ok) => { if (ok) pvLoad(t, t.url); }); return; }
    if (t.wv && t.loading) { try { t.wv.stop(); } catch { /* 없음 */ } return; }
    if (t.wv && t.ready) t.wv.reloadIgnoringCache(); else pvLoad(t, t.url);
  }
  function pvSyncBar() {
    const box = pvBox(); const t = PV.active; const on = !!(t && t.loading);
    box.classList.toggle('pv-loading', on);
    const r = box.querySelector('.pv-r'); if (r && r.dataset.on !== String(on)) { r.dataset.on = String(on); r.innerHTML = icon(on ? 'x' : 'redo'); r.title = on ? '멈추기' : '새로 고침 (F5)'; r.setAttribute('aria-label', on ? '멈추기' : '새로 고침'); }
  }
  function pvActivate(t) {
    if (!t) return; PV.active = t;
    if (t.lazy && t.url) pvLoad(t, t.url);
    PV.tabs.forEach((x) => { if (x.wv) x.wv.hidden = x !== t; });
    const box = pvBox(); box.querySelector('.pv-url').value = t.url || '';
    box.querySelector('.pv-empty').hidden = !!t.url;
    const msg = box.querySelector('.pv-msg'); msg.hidden = !t.error; msg.textContent = t.error || '';
    pvSave(); pvRenderTabs();
  }
  // PDF 에 저장 안 한 그림·메모가 있으면 먼저 묻는다
  async function pvConfirmLeave(t, what) {
    let dirty = false; try { dirty = t.kind === 'pdf' && t.wv && t.wv.contentWindow && t.wv.contentWindow.pdfIsDirty && t.wv.contentWindow.pdfIsDirty(); } catch { /* 없음 */ }
    if (!dirty) return true;
    return confirmDialog({ title: '저장하지 않은 그림·메모가 있습니다', body: `${pvTitle(t)} 에 넣은 내용이 사라집니다. ${what}`, ok: '저장 안 하고 진행', danger: true });
  }
  async function pvClose(t) {
    if (!(await pvConfirmLeave(t, '탭을 닫을까요?'))) return;
    const i = PV.tabs.indexOf(t); if (i < 0) return;
    if (t.wv) t.wv.remove(); PV.tabs.splice(i, 1);
    if (!PV.tabs.length) pvNewTab('');
    if (PV.active === t) pvActivate(PV.tabs[Math.max(0, i - 1)]); else { pvSave(); pvRenderTabs(); }
  }
  function pvRenderTabs() {
    const bar = pvBox().querySelector('.pv-tabs'); if (!bar) return; bar.innerHTML = '';
    PV.tabs.forEach((t) => {
      const b = document.createElement('div'); b.className = 'pv-tab' + (t === PV.active ? ' on' : '') + (t.loading ? ' loading' : ''); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(t === PV.active)); b.title = t.url || '새 탭';
      b.innerHTML = `<span class="pv-ti">${icon(/^file:/.test(t.url) ? 'file' : 'globe')}</span><span class="pv-tt"></span><button type="button" class="pv-tx" aria-label="탭 닫기" title="닫기 (Ctrl+W)">${icon('x')}</button>`;
      b.querySelector('.pv-tt').textContent = pvTitle(t);
      b.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); pvClose(t); } });
      b.addEventListener('click', (e) => { if (e.target.closest('.pv-tx')) { pvClose(t); return; } pvActivate(t); });
      bar.appendChild(b);
    });
    const plus = document.createElement('button'); plus.type = 'button'; plus.className = 'icon-btn pv-plus'; plus.title = '새 탭 (Ctrl+T)'; plus.setAttribute('aria-label', '새 탭'); plus.innerHTML = icon('plus');
    plus.addEventListener('click', () => { pvActivate(pvNewTab('')); pvBox().querySelector('.pv-url').focus(); });
    const old = bar.parentNode.querySelector(':scope > .pv-plus'); if (old) old.remove(); bar.parentNode.appendChild(plus);
    const on = bar.querySelector('.pv-tab.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    pvSyncBar();
  }
  // 전체 화면: 오른쪽 패널을 창 가득(대화·사이드바 숨김). 다시 누르거나 Esc 로 돌아온다
  function previewFull(on) {
    const want = on === undefined ? !els.app.classList.contains('pv-full') : !!on;
    els.app.classList.toggle('pv-full', want);
    const b = pvBox().querySelector('.pv-full'); if (b) { b.innerHTML = icon(want ? 'shrink' : 'expand'); b.title = want ? '전체 화면 끝내기 (Esc)' : '전체 화면 (F11 · Esc 로 돌아가기)'; }
    document.querySelectorAll('.vw-full').forEach(fullBtn);
  }
  function fullBtn(b) { const on = els.app.classList.contains('pv-full'); b.innerHTML = icon(on ? 'shrink' : 'expand'); b.title = on ? '전체 화면 끝내기 (Esc)' : '전체 화면'; b.setAttribute('aria-label', b.title); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && els.app.classList.contains('pv-full') && !document.querySelector('.lbox')) { previewFull(false); } });
  function previewShow() { previewBuild(); pvActivate(PV.active || PV.tabs[0]); }
  // here: 지금 탭에서 열기(주소 칸). 아니면 지금 탭이 비어 있을 때만 거기, 아니면 새 탭
  // 12-07 앱이 띄운 서버(내장·개발 서버)는 탭 하나를 다시 쓴다: 같은 주소 탭 -> 앱 서버 탭 순. 옛 서버의 안 열린·실패한 탭은 닫는다
  const pvOrigin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
  function previewOpen(raw, { here = false, newTab = false, server = false } = {}) {
    const u = previewNorm(raw); if (!u) { flash('열 수 없는 주소입니다'); return; }
    const go = () => {
      previewBuild();
      let t = PV.active;
      const same = PV.tabs.find((x) => x.url === u);
      if (server && !here && !newTab) {
        const o = pvOrigin(u); const reuse = (same && same.wv ? same : null) || PV.tabs.find((x) => x.url && pvOrigin(x.url) === o) || PV.tabs.find((x) => x.served);
        PV.tabs.filter((x) => x.served && x !== reuse && pvOrigin(x.url) !== o && (x.lazy || x.error || !x.wv)).forEach((x) => { if (x.wv) x.wv.remove(); PV.tabs.splice(PV.tabs.indexOf(x), 1); });
        if (reuse && t && t !== reuse && !t.url) { if (t.wv) t.wv.remove(); PV.tabs.splice(PV.tabs.indexOf(t), 1); } // 단추를 누른 빈 탭은 남기지 않는다
        if (reuse) { reuse.served = true; reuse.error = null; pvActivate(reuse); if (reuse.url === u && reuse.wv) pvReload(); else pvLoad(reuse, u); pvActivate(reuse); return; }
        t = (t && !t.url) ? t : pvNewTab(''); t.served = true; pvActivate(t); pvLoad(t, u); pvActivate(t); return;
      }
      if (!here && same) { pvActivate(same); return; }
      if (newTab || (!here && t && t.url)) t = pvNewTab('');
      pvActivate(t); pvLoad(t, u); pvActivate(t);
    };
    if (sideTab !== 'preview' || side.hidden) { openSide('preview'); }
    go();
  }
  if (window.poly.on) window.poly.on('zoom', ({percent}) => {
    const host = document.fullscreenElement || document.body;
    let badge = host.querySelector('.zoom-notice');
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'zoom-notice';
      badge.setAttribute('role', 'status');
      host.append(badge);
    }
    badge.textContent = `화면 배율 ${percent}%`;
    clearTimeout(badge.timer);
    badge.timer = setTimeout(() => badge.remove(), 1200);
  });
  // 키가 메인 쪽에서 안 잡힌 경우를 위한 예비: Ctrl + / - / 0
  document.addEventListener('keydown', (e) => { if (!(e.ctrlKey || e.metaKey) || e.altKey) return; const k = e.key; const d = k === '=' || k === '+' ? 0.5 : k === '-' || k === '_' ? -0.5 : k === '0' ? 0 : null; if (d === null) return; e.preventDefault(); window.poly.setZoom({ by: d }); });
  if (window.poly.on) window.poly.on('preview:open', (d) => { if (d && d.url) previewOpen(d.url, { newTab: !!d.newTab, server: !!d.server }); });
  async function previewServeHere() {
    const folder = state.current && state.current.folder;
    const r = await window.poly.previewServe(folder || null);
    if (r && r.url) previewOpen(r.url, { server: true }); else flash((r && r.error) || "띄우지 못했습니다");
  }
  if (window.poly.on) window.poly.on('preview:blocked', (d) => {
    const box = $('side-preview'); const msg = box && box.querySelector('.pv-msg'); if (!msg) return;
    msg.hidden = false; msg.textContent = d && d.download ? '미리 보기에서는 내려받기를 하지 않습니다' : '폐쇄망 모드라 바깥 주소는 열 수 없습니다. 입력창 아래 폐쇄망 단추에서 인터넷 허용으로 바꿀 수 있습니다.';
  });

  /* ---------- boot ---------- */
  (async () => {
    const options = await window.poly.interfaceOptions?.();
    if (options?.menus) applyInterface(options);
    state.heads = await window.poly.heads();
    const savedHead = pref.get('poly.lastHead', 'chroma');
    const availableHeads = models().filter(h => h.available);
    state.head = availableHeads.find(h => h.id === savedHead)?.id
      ?? availableHeads.find(h => h.id === 'chroma')?.id
      ?? availableHeads[0]?.id ?? 'chroma';
    const data = await window.poly.loadChats();
    // v1 stored a bare array of chats; v2 is { chats, projects }.
    if (Array.isArray(data)) { state.chats = data; state.projects = []; }
    else if (data && typeof data === 'object') { state.chats = Array.isArray(data.chats) ? data.chats : []; state.projects = Array.isArray(data.projects) ? data.projects : []; }
    state.trash = data && Array.isArray(data.trash) ? data.trash : []; purgeTrash();
    state.chats.forEach((c) => { if (c.folder) addProject(c.folder); });
    if (state.chats.length) state.current = state.chats[0]; else newChat();
    renderAll();
    els.status.dataset.state = 'idle';
  })();
})();
