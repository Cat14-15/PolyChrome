// 12-08 Jade 펫 화면: 로고(옥 프리즘) 모양의 입자 홀로그램 + 작은 대화창.
// 입자는 Canvas2D 에서 물리로 움직인다(제자리로 당기는 힘 + 숨쉬기 + 상태별 힘). 창이 움직이면 모양이 진행 방향으로 쏠리고 꼬리가 늘어난다.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cv = $('cv'), ctx = cv.getContext('2d');
  const W = 900, H = 1000, CX = W / 2, CY = H / 2, SIZE = 168;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = H * dpr;

  /* ---------------- 입자: 로고 알파에서 뽑기 ---------------- */
  const P = []; // { hx, hy, x, y, vx, vy, z, s, a, w }
  const state = { mode: 'idle', amp: 0, ampT: 0, t: 0, ring: 0, glitch: 0, mouse: null, rec: false, vm: false, sub: '', recMode: null, w: { vm: 0, standby: 0, hear: 0, prep: 0, think: 0, speak: 0, rec: 0, pause: 0 } };
  const RIP = []; let rippleAcc = 0;
  function loadPoints() {
    const im = new Image(); im.src = 'assets/head-jade.png';
    im.onload = () => {
      const N = 168; const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); g.drawImage(im, 0, 0, N, N);
      const d = g.getImageData(0, 0, N, N).data; const step = 2;
      for (let y = 0; y < N; y += step) for (let x = 0; x < N; x += step) {
        const i = (y * N + x) * 4; const a = d[i + 3]; if (a < 140) continue;
        const lum = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255; // 밝은 면(은빛)은 더 또렷한 입자로
        const ang = Math.random() * 6.2832, rr = Math.sqrt(Math.random()) * SIZE * 0.36; const hx = (x / N - 0.5) * SIZE, hy = (y / N - 0.5) * SIZE;
        // 처음에는 중심 근처에서 하나씩 빛나며 생겨난다
        P.push({ hx, hy, x: CX + hx * 0.4, y: CY + hy * 0.4, vx: 0, vy: 0, z: Math.random(), s: 0.9 + Math.random() * 1.1, a: 0.35 + lum * 0.65, w: Math.random() * 6.28, born: 0.2 + Math.random() * 1.4, hi: lum > 0.75, dx: Math.cos(ang) * rr, dy: Math.sin(ang) * rr, g: d[i + 1] > d[i] + 25, di: P.length % 3, ...(() => { const u = Math.random(), v = Math.random(), r = 17 * Math.cbrt(Math.random()), th = u * 6.283, ph = Math.acos(2 * v - 1); return { ox: r * Math.sin(ph) * Math.cos(th), oy: r * Math.sin(ph) * Math.sin(th), oz: r * Math.cos(ph) }; })(), ra: Math.random() * 6.2832, rj: (Math.random() + Math.random() - 1) * 3.2 });
      }
    };
  }
  loadPoints();

  /* ---------------- 창 속도: 화면 좌표 변화로 계산(IPC 없이) ---------------- */
  let wx = window.screenX, wy = window.screenY, wv = { x: 0, y: 0 }, last = performance.now();
  function updateWinVel(dt) {
    const nx = window.screenX, ny = window.screenY;
    const vx = (nx - wx) / Math.max(dt, 0.008), vy = (ny - wy) / Math.max(dt, 0.008); wx = nx; wy = ny;
    const k = 1 - Math.exp(-dt * 10); wv.x += (vx - wv.x) * k; wv.y += (vy - wv.y) * k; // 부드럽게
  }

  /* ---------------- 그리기 ---------------- */
  // 밝은 바탕에서도 보이도록 빛을 더하는 방식(lighter)이 아니라 진한 초록 입자를 그대로 올린다.
  const DEEP = [26, 176, 120], MID = [64, 214, 150], PALE = [150, 226, 196];
  function sprite(rgb) { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); const r = g.createRadialGradient(16, 16, 0, 16, 16, 16); r.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`); r.addColorStop(0.5, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.75)`); r.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`); g.fillStyle = r; g.fillRect(0, 0, 32, 32); return c; }
  const SPR = { deep: sprite(DEEP), mid: sprite(MID), pale: sprite(PALE), hot: sprite([220, 255, 238]), red: sprite([238, 90, 90]), amber: sprite([240, 180, 70]) };
  const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  // 이동할 때 뒤에 흩날리는 불씨(화면 좌표에 남는다: 창이 움직여도 제자리에 남아 꼬리가 된다)
  const EMB = []; let embAcc = 0;
  function emit(n, dir, sp, morph) {
    for (let k = 0; k < n && EMB.length < 420; k++) {
      const a = Math.random() * 6.2832, r = Math.sqrt(Math.random()) * SIZE * 0.3;
      const back = 0.2 + Math.random() * 0.8;
      EMB.push({ x: CX - dir.x * SIZE * 0.2 * back + Math.cos(a) * r, y: CY - dir.y * SIZE * 0.2 * back + Math.sin(a) * r,
        vx: -dir.x * sp * (0.05 + Math.random() * 0.22) + (Math.random() - 0.5) * 70, vy: -dir.y * sp * (0.05 + Math.random() * 0.22) - 20 - Math.random() * 60 + (Math.random() - 0.5) * 50,
        life: 0, max: 0.45 + Math.random() * 0.75, s: 1.6 + Math.random() * 2.6, h: Math.random() < 0.25 });
    }
  }
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; state.t += dt; const t = state.t;
    const pwx = wx, pwy = wy;
    updateWinVel(dt);
    const dwx = wx - pwx, dwy = wy - pwy;                                       // 이번 프레임에 창이 움직인 거리
    const sp = Math.hypot(wv.x, wv.y), spN = Math.min(1, sp / 380) * ((drag && drag.moved) ? 0.6 : 1);              // 0~1 이동 빠르기(보통 걸음에도 모양이 바뀌게)
    const dir = sp > 12 ? { x: wv.x / sp, y: wv.y / sp } : { x: 0, y: 0 };
    const grabbed = !!(drag && drag.moved); const morph = smooth((spN - 0.1) / 0.5) * (grabbed ? 0.45 : 1);                                     // 0 = 로고 모양, 1 = 진행 방향으로 둥글게 모인 덩어리
    state.amp += (state.ampT - state.amp) * (1 - Math.exp(-dt * 12));
    state.ring = Math.max(0, state.ring - dt * 0.9); state.glitch = Math.max(0, state.glitch - dt);
    if (Math.random() < dt * 0.3) state.glitch = 0.12;                           // 가끔 홀로그램 지직

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    if (oscale !== 1) { ctx.translate(CX, CY); ctx.scale(oscale, oscale); ctx.translate(-CX, -CY); } // Orb 크기(설정)
    const bob = Math.sin(t * 1.3) * 4 * (1 - morph) + (state.mode === 'thinking' ? Math.sin(t * 5) * 1.5 : 0);
    const breath = 1 + Math.sin(t * 1.1) * 0.018 + state.amp * 0.07;
    const cy = CY + bob;
    // 로고 자체가 바뀐다(채팅 음성 화면과 같은 방식): 생각·받아쓰기 = 점 세 개, 준비 = 도는 로딩 고리, 듣는 중 = 소리 따라 퍼짐, 대기 = 작게 숨 쉼, 말할 때 = 소리 따라 사방으로 흩뿌려짐
    { const w = state.w, tw = { vm: state.vm ? 1 : 0, standby: state.vm && state.sub === 'standby' ? 1 : 0, hear: state.sub === 'hear' ? 1 : 0, prep: state.sub === 'prep' ? 1 : 0, think: state.mode === 'thinking' && state.sub !== 'prep' ? 1 : 0, speak: state.mode === 'speaking' ? 1 : 0, rec: state.recMode === 'on' ? 1 : 0, pause: state.recMode === 'paused' ? 1 : 0 };
      for (const k in w) w[k] += (tw[k] - w[k]) * (1 - Math.exp(-dt * (k === 'hear' || k === 'speak' ? 12 : 5))); }

    // 불씨: 움직이는 동안 뒤에서 계속 생겨 위로 날리며 사라진다. 먼저 그려서 본체 뒤로 간다.
    if (morph > 0.05) { embAcc += dt * (40 + 260 * morph) * (0.4 + spN); const n = Math.floor(embAcc); embAcc -= n; emit(n, dir, sp, morph); }
    for (let i = EMB.length - 1; i >= 0; i--) {
      const e = EMB[i]; e.life += dt; if (e.life >= e.max || e.x < -20 || e.x > W + 20 || e.y < -20 || e.y > H + 20) { EMB.splice(i, 1); continue; }
      e.x -= dwx; e.y -= dwy;                                                    // 화면에 남는다
      e.vx *= Math.exp(-dt * 1.6); e.vy = e.vy * Math.exp(-dt * 1.2) - 38 * dt; // 불꽃처럼 위로 살랑이며
      e.x += (e.vx + Math.sin(t * 9 + e.max * 20) * 18) * dt; e.y += e.vy * dt;
      const k = e.life / e.max, al = (1 - k) * (1 - k) * 0.95, sz = e.s * (1 - k * 0.6) * 3.2;
      ctx.globalAlpha = al; ctx.drawImage(e.h && k < 0.5 ? SPR.hot : SPR.mid, e.x - sz / 2, e.y - sz / 2, sz, sz);
    }

    const mouse = state.mouse;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const born = Math.min(1, Math.max(0, (t - p.born) / 0.8)); if (born <= 0) continue;
      // 제자리: 로고 모양 ↔ 둥근 덩어리(앞쪽으로 살짝 치우침) 사이를 morph 로 오간다. 깊이(z)가 다른 입자는 다르게 따라와 꼬리가 층을 이룬다.
      let hx = p.hx * breath, hy = p.hy * breath;
      if (morph > 0) {
        const lead = SIZE * 0.1 * morph;
        hx = hx + (p.dx * breath + dir.x * lead - hx) * morph; hy = hy + (p.dy * breath + dir.y * lead - hy) * morph;
      }
      // 같은 방향으로 약하게 쏠림(뒤에 처진 입자)
      hx -= dir.x * spN * 10 * p.z; hy -= dir.y * spN * 10 * p.z;
      { const W_ = state.w;
        if (W_.standby > 0.01) { const sc = 1 - 0.1 * W_.standby + Math.sin(t * 1.8) * 0.03 * W_.standby; hx *= sc; hy *= sc; }               // 대기: 살짝 오므라들어 숨 쉼
        const sp3 = Math.max(W_.hear * (0.35 + state.amp * 0.9), W_.speak * state.amp * (0.5 + p.z * p.z * 2.6));                          // 듣는 중·말할 때: 소리 크기만큼 사방으로(입자마다 멀리 가는 정도가 달라 흩뿌리듯)
        if (sp3 > 0.001) { hx += hx * sp3 * 1.1; hy += hy * sp3 * 0.85 + (p.z - 0.5) * sp3 * 10; }
        if (W_.think > 0.01) { // 점 세 개: 차례로 부풀었다 가라앉는다
          const ph = 0.5 + 0.5 * Math.sin(t * 2.1 - p.di * 1.05), e2 = ph * ph * (3 - 2 * ph), sc = 0.86 + 0.2 * e2, q = W_.think * W_.think * (3 - 2 * W_.think);
          const dx = (p.di - 1) * 52 + p.ox * sc, dy = 4 + p.oy * sc - e2 * 5; hx += (dx - hx) * q; hy += (dy - hy) * q;
        }
        if (W_.prep > 0.01) { // 로딩 고리: 고리로 모여 천천히 돌고, 한 지점이 부풀어 빙글 돈다
          const a = p.ra + t * 0.35, head = t * 2.4; let dd = ((a - head) % 6.2832 + 6.2832) % 6.2832; dd = dd > 3.1416 ? dd - 6.2832 : dd;
          const bump = Math.exp(-dd * dd * 3.5), rr = 60 + p.rj * (1 + bump * 2.2) + bump * 9, q = W_.prep * W_.prep * (3 - 2 * W_.prep);
          hx += (Math.cos(a) * rr - hx) * q; hy += (Math.sin(a) * rr - hy) * q;
        }
        { const rv = Math.max(W_.rec, W_.pause); if (rv > 0.01) { // 녹음 중: 로고가 가로 점선으로 바뀌고, 소리가 들어오면 그 크기만큼 세로 막대(파형)가 되어 오른쪽으로 흐른다(일시정지는 점선 그대로)
          const NC = 22, col = Math.min(NC - 1, Math.floor(p.ra / 6.2832 * NC)), q = rv * rv * (3 - 2 * rv), hh = (state.recHist && !(W_.pause > W_.rec)) ? Math.pow(state.recHist[col] || 0, 1.7) : 0;
          const tx = ((col + 0.5) / NC - 0.5) * 200 + p.rj * 0.25, ty = (p.z * 2 - 1) * (hh * 56) + (hh < 0.03 ? Math.sin(t * 1.5 + p.w) * 0.8 : 0);
          hx += (tx - hx) * q; hy += (ty - hy) * q; p.mix = Math.min(1, Math.abs(ty) / 38); } } }
      let fx = 0, fy = 0;
      const rx = p.x - CX, ry = p.y - cy, rd = Math.hypot(rx, ry) + 0.001;
      if (state.mode === 'listening') { const w = Math.sin(t * 6 - rd * 0.08) * (6 + state.amp * 50); fx += rx / rd * w; fy += ry / rd * w; }
      if (state.mode === 'speaking') { const w = (state.amp * 90) * (0.4 + p.z); fx += rx / rd * w * Math.sin(t * 9 + p.w); fy += ry / rd * w * Math.sin(t * 9 + p.w); }
      if (mouse) { const mx = p.x - mouse.x, my = p.y - mouse.y, md = Math.hypot(mx, my); if (md < 70) { const f = (1 - md / 70) * 260; fx += mx / (md + 1) * f; fy += my / (md + 1) * f; } }
      fx += Math.sin(t * 1.7 + p.w) * 9; fy += Math.cos(t * 1.4 + p.w * 1.3) * 9;
      const k = (state.mode === 'thinking' ? 30 : 38) * (1 - 0.55 * spN * (0.4 + p.z)) * (0.8 + (1 - p.z) * 0.4); // 움직일 때 깊은 입자일수록 약하게 당겨 꼬리가 길다
      const ax = (CX + hx - p.x) * k + fx, ay = (cy + hy - p.y) * k + fy;
      p.vx = (p.vx + ax * dt) * Math.exp(-dt * 6.5); p.vy = (p.vy + ay * dt) * Math.exp(-dt * 6.5);
      p.x += p.vx * dt; p.y += p.vy * dt;
      let dx = 0; if (state.glitch > 0 && Math.floor((p.y + t * 90) / 7) % 5 === 0) dx = (Math.sin(p.y * 3.1) * 6) * (state.glitch / 0.12);
      const scan = 0.78 + 0.22 * Math.sin(p.y * 1.15 + t * 3.2);                  // 가로 줄무늬
      let al = (0.55 + p.a * 0.45) * scan * born * (0.9 + state.amp * 0.4) * (1 + state.w.hear * 0.2); if (state.mode === 'thinking') al *= 0.85 + 0.3 * Math.sin(t * 4 + p.w);
      const sz = (p.s * 3.4) * (1 + morph * 0.25);
      ctx.globalAlpha = Math.min(1, al);
      { const rvv = Math.max(state.w.rec, state.w.pause), ga = Math.min(1, al);
        if (rvv > 0.02) { const pz = state.w.pause > state.w.rec, mx = rvv * (pz ? 1 : Math.max(0, Math.min(1, ((p.mix || 0) - 0.3) / 0.4))); ctx.globalAlpha = ga * (1 - mx); ctx.drawImage(p.g ? SPR.deep : (p.hi ? SPR.pale : SPR.mid), p.x + dx - sz / 2, p.y - sz / 2, sz, sz); ctx.globalAlpha = ga * mx; ctx.drawImage(pz ? SPR.amber : SPR.red, p.x + dx - sz / 2, p.y - sz / 2, sz, sz); } // 막대: 가운데는 초록, 끝으로 갈수록 빨강(소리가 클수록 빨간 부분이 길어짐). 일시정지는 주황 점선
        else ctx.drawImage(p.g ? SPR.deep : (p.hi ? SPR.pale : SPR.mid), p.x + dx - sz / 2, p.y - sz / 2, sz, sz); }
    }
    // ---- 켜짐 신호(한 번 퍼지는 고리) · 녹음 중 표시(빨간 고리·점·글자; 조용한 녹음이면 켜지지 않음) ----
    { const w = state.w;
      if (state.ring > 0.01) { ctx.globalAlpha = state.ring * 0.7; ctx.strokeStyle = 'rgb(150,226,196)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(CX, cy, 70 + (1 - state.ring) * 110, 0, 6.2832); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---------------- 마우스: 펫·창 위에서만 클릭을 받고 나머지는 통과 ---------------- */
  let capturing = false;
  const panel = $('panel'), menu = $('menu');
  let oscale = 1; try { const v = parseFloat(localStorage.getItem('jade.scale')); if (v >= 0.5 && v <= 1.8) oscale = v; } catch { /* 기본 크기 */ }
  const overOrb = (x, y) => Math.hypot(x - CX, y - CY) < 80 * oscale;
  const overUi = (el) => !!(el && (el.closest('#panel') || el.closest('#menu') || el.closest('#nudge')));
  function setCapture(on) { if (on !== capturing) { capturing = on; window.pet.ignore(!on); } }
  window.addEventListener('mousemove', (e) => {
    state.mouse = overOrb(e.clientX, e.clientY) ? { x: e.clientX, y: e.clientY } : null;
    if (drag || pdrag) return;
    setCapture(overOrb(e.clientX, e.clientY) || overUi(e.target));
  });
  window.addEventListener('mouseleave', () => { state.mouse = null; if (!drag) setCapture(false); });

  /* ---------------- 끌기·클릭 ---------------- */
  let drag = null;
  window.addEventListener('mousedown', async (e) => {
    if (e.button !== 0 || !overOrb(e.clientX, e.clientY) || overUi(e.target)) return;
    const b = await window.pet.bounds(); if (!b) return;
    drag = { sx: e.screenX, sy: e.screenY, bx: b.x, by: b.y, moved: false };
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    const dx = e.screenX - drag.sx, dy = e.screenY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) { panel.style.visibility = 'hidden'; $('nudge').style.visibility = 'hidden'; $('cap').style.visibility = 'hidden'; }
    drag.moved = true; window.pet.drag({ on: true, x: drag.bx + dx, y: drag.by + dy });
  });
  window.addEventListener('mouseup', () => {
    if (!drag) return; const d = drag; drag = null;
    if (d.moved) { panel.style.visibility = ''; $('nudge').style.visibility = ''; $('cap').style.visibility = ''; }
    if (d.moved) window.pet.drag({ on: false }); else if (playing) stopSpeak(); else togglePanel();
  });
  window.addEventListener('contextmenu', (e) => {
    if (!overOrb(e.clientX, e.clientY)) return; e.preventDefault();
    if (!panel.hidden && !vmode) togglePanel(false);
    menu.hidden = false; setCapture(true);
    // 메뉴는 눌린 자리에서 열되, 화면(작업 영역) 밖으로 나가면 왼쪽·위쪽으로 뒤집어 열어 가려지지 않게 한다
    const mw = menu.offsetWidth || 150, mh = menu.offsetHeight || 190, sc = window.screen, aL = sc.availLeft || 0, aT = sc.availTop || 0, aR = aL + sc.availWidth, aB = aT + sc.availHeight;
    let x = e.clientX, y = e.clientY;
    if (window.screenX + x + mw > aR - 8) x -= mw; if (window.screenY + y + mh > aB - 8) y -= mh;
    if (window.screenX + x < aL + 8) x = aL + 8 - window.screenX; if (window.screenY + y < aT + 8) y = aT + 8 - window.screenY;
    menu.style.left = Math.max(0, Math.min(W - mw, x)) + 'px'; menu.style.top = Math.max(0, Math.min(H - mh, y)) + 'px';
  });
  window.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) menu.hidden = true; });
  let wander = true; try { wander = localStorage.getItem('jade.wander') !== '0'; } catch { /* 기본 켜짐 */ } let topOn = true; try { topOn = localStorage.getItem('jade.top') !== '0'; } catch { /* 기본 켜짐 */ }
  const setTopLabel = () => { const b = menu.querySelector('[data-a="top"]'); if (b) b.textContent = '항상 위에 두기: ' + (topOn ? '켜짐' : '꺼짐'); };
  setTopLabel(); window.pet.top(topOn); window.pet.wander(wander); { const wb = menu.querySelector('[data-a="wander"]'); if (wb) wb.textContent = wander ? '돌아다니기 끄기' : '돌아다니기 켜기'; }
  menu.addEventListener('click', async (e) => {
    const a = e.target && e.target.dataset && e.target.dataset.a; if (!a) return; menu.hidden = true;
    if (a === 'panel') togglePanel(); else if (a === 'close') window.pet.close(); else if (a === 'app') window.pet.openApp();
    else if (a === 'voice') setVmode(!vmode);
    else if (a === 'settings') openOs();
    else if (a === 'cal') window.pet.calOpen();
    else if (a === 'speak') { const on = localStorage.getItem('orbSpeak') === '0'; localStorage.setItem('orbSpeak', on ? '1' : '0'); speakLabel(); if (!on) { try { window.pet.ttsCancel(); } catch { /* 없음 */ } } }
    else if (a === 'sfx') { const c = window.PolySfx ? window.PolySfx.get() : { on: true }; await window.pet.sfxSet({ on: !c.on }); sfxLabel(); if (!c.on) sfx('ok'); }
    else if (a === 'top') { topOn = !topOn; try { localStorage.setItem('jade.top', topOn ? '1' : '0'); } catch { /* 무시 */ } await window.pet.top(topOn); setTopLabel(); }
    else if (a === 'wander') { wander = !wander; try { localStorage.setItem('jade.wander', wander ? '1' : '0'); } catch { /* 저장 못 해도 됨 */ } await window.pet.wander(wander); menu.querySelector('[data-a="wander"]').textContent = wander ? '돌아다니기 끄기' : '돌아다니기 켜기'; }
  });

  /* ---------------- 대화창 ---------------- */
  const msgs = $('msgs'), inp = $('inp'), stat = $('stat');
  const chat = []; let busy = false, cur = null, voiceReply = false, caps = { stt: false, tts: false };
  let follow = true; msgs.addEventListener('scroll', () => { follow = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40; }); const speakOn = () => { try { return localStorage.getItem("orbSpeak") !== "0"; } catch { return true; } }; // 위로 올려 읽는 중에는 아래로 끌어내리지 않는다 / 답을 소리로도 말한다(기본 켬)
  window.pet.caps().then((c) => { caps = c; $('mic').hidden = !c.stt; });
  // 대화창·알림·자막 자리: 기본은 펫 위. 위/좌우가 화면 밖으로 잘리면 펫 옆(오른쪽 → 왼쪽)으로 놓는다.
  function place(el, w, h) {
    const sc = window.screen, aL = sc.availLeft || 0, aT = sc.availTop || 0, aR = aL + sc.availWidth, aB = aT + sc.availHeight;
    const sx = window.screenX, sy = window.screenY, ox = sx + CX; h = el.offsetHeight || h;
    const fitsH = ox - w / 2 >= aL + 8 && ox + w / 2 <= aR - 8;
    const fitsUp = sy + CY - 126 - h >= aT + 8, fitsDown = sy + CY + 96 + h <= aB - 8;
    let mode = 'above';
    if (!(fitsH && fitsUp)) mode = fitsH && fitsDown ? 'below' : (ox + 95 + w <= aR - 8 ? 'right' : (ox - 95 - w >= aL + 8 ? 'left' : (fitsDown ? 'below' : 'above')));
    el.style.transform = 'none'; const off = el === panel ? panelOff : { x: 0, y: 0 };
    if (mode === 'above' || mode === 'below') {
      el.style.left = clampN(CX - w / 2 + off.x, 0, W - w) + 'px';
      el.style.bottom = clampN((mode === 'above' ? H - CY + 126 : H - (CY + 96) - h) + off.y, 0, H - h) + 'px'; return;
    }
    el.style.left = clampN((mode === 'right' ? CX + 95 : CX - 95 - w) + off.x, 0, W - w) + 'px';
    let bottom = Math.max(H - CY - 80, H - (aB - 8 - sy)); if (sy + H - bottom - h < aT + 8) bottom = Math.max(0, H - (aT + 8 + h - sy));
    el.style.bottom = clampN(bottom + off.y, 0, H - h) + 'px';
  }
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  let pdrag = false; let panelOff = { x: 0, y: 0 }; try { const o = JSON.parse(localStorage.getItem('jade.panelOff') || 'null'); if (o && isFinite(o.x) && isFinite(o.y)) panelOff = o; } catch { /* 처음 */ }
  { const hd = panel.querySelector('header'); let dr = null;
    hd.addEventListener('mousedown', (e) => { if (e.button !== 0 || e.target.closest('button')) return; pdrag = true; dr = { sx: e.screenX, sy: e.screenY, ox: panelOff.x, oy: panelOff.y }; e.preventDefault(); });
    window.addEventListener('mousemove', (e) => { if (!dr) return; panelOff = { x: dr.ox + (e.screenX - dr.sx), y: dr.oy - (e.screenY - dr.sy) }; place(panel, 348, 340); });
    window.addEventListener('mouseup', () => { if (dr) { dr = null; pdrag = false; try { localStorage.setItem('jade.panelOff', JSON.stringify(panelOff)); } catch { /* 저장 못 해도 됨 */ } } });
    hd.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; panelOff = { x: 0, y: 0 }; try { localStorage.removeItem('jade.panelOff'); } catch { /* 무시 */ } place(panel, 348, 340); }); }
  setInterval(() => { try { if (!panel.hidden) place(panel, 348, 340); if (!os.hidden) place(os, 400, 340); if (!$('nudge').hidden) place($('nudge'), 330, 90); if (!$('cap').hidden) place($('cap'), 330, 80); } catch { /* 계산 실패는 무시 */ } }, 250);

  // ---- Orb 설정 패널: 왼쪽 분류 + 오른쪽 내용(메인 설정과 같은 모양). 우클릭 메뉴의 설정 항목을 여기로 모았다
  const os = $('os'), osNav = $('os-nav'), osPg = $('os-pg'); let osTab = '일반';
  const OS_TABS = ['일반', '크기', '소리', '단축키', '기타'];
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } };
  const row = (title, sub, ctl) => '<div class="os-row"><div>' + title + (sub ? '<small>' + sub + '</small>' : '') + '</div>' + ctl + '</div>';
  const sw = (id, on) => '<button type="button" class="os-sw' + (on ? ' on' : '') + '" data-sw="' + id + '" role="switch" aria-checked="' + !!on + '"></button>';
  async function osRender() {
    osNav.innerHTML = OS_TABS.map((t) => '<button type="button" role="tab" data-tab="' + t + '" class="' + (t === osTab ? 'on' : '') + '">' + t + '</button>').join('');
    let h = '';
    if (osTab === '일반') h = row('항상 위에 두기', '다른 창 위에 계속 보여요', sw('top', topOn)) + row('돌아다니기', '가만히 있으면 화면을 천천히 돌아다녀요', sw('wander', wander));
    else if (osTab === '크기') h = row('Orb 크기', '작게 하면 화면을 덜 가려요', '<input id="os-scale" type="range" min="50" max="180" step="5" value="' + Math.round(oscale * 100) + '"><span class="os-val" id="os-scale-v">' + Math.round(oscale * 100) + '%</span>') + row('기본 크기로', '', '<button type="button" class="os-btn" data-act="scale100">100%</button>');
    else if (osTab === '소리') { const c = window.PolySfx ? window.PolySfx.get() : { on: true, vol: 0.6 }; const vv = Math.round((c.vol == null ? 0.6 : c.vol) * 100); h = row('음성 답변', 'Jade 가 답을 소리 내어 읽어요', sw('speak', lsGet('orbSpeak', '1') !== '0')) + row('효과음', '켜짐·꺼짐 알림 소리', sw('sfx', c.on)) + row('효과음 크기', '', '<input id="os-vol" type="range" min="0" max="100" step="5" value="' + vv + '"><span class="os-val" id="os-vol-v">' + vv + '%</span>'); }
    else if (osTab === '단축키') { let k = {}; try { k = (await window.pet.keysGet()) || {}; } catch { /* 기본값 */ } h = row('Orb 부르기·대화창', '', '<kbd>' + (k.orbCall || 'Alt+J') + '</kbd>') + row('Orb 에게 말하기(음성)', '', '<kbd>' + (k.orbTalk || 'Alt+M') + '</kbd>') + row('지금 화면 보기', '', '<kbd>' + (k.orbScreen || 'Alt+S') + '</kbd>') + row('녹음 시작·끝', '소리를 파일로 저장해요', '<kbd>Alt+N</kbd>') + row('조용한 녹음 시작·끝', '표시·효과음이 없어요', '<kbd>Alt+Shift+N</kbd>') + row('단축키 바꾸기', '앱 설정 화면에서 바꿔요', '<button type="button" class="os-btn" data-act="app">앱 열기</button>'); }
    else h = row('일정 카드', '오늘·내일 일정을 카드로 봐요', '<button type="button" class="os-btn" data-act="cal">열기</button>') + row('앱 열기', '', '<button type="button" class="os-btn" data-act="app">열기</button>') + row('Orb 모드 끄기', '다시 켜려면 앱에서 /pet', '<button type="button" class="os-btn warn" data-act="close">끄기</button>');
    osPg.innerHTML = h;
  }
  function openOs() { menu.hidden = true; if (!panel.hidden && !vmode) togglePanel(false); os.hidden = false; setCapture(true); place(os, 400, 340); window.pet.panel(true); osRender(); }
  osNav.addEventListener('click', (e) => { const t = e.target && e.target.dataset && e.target.dataset.tab; if (t) { osTab = t; osRender(); } });
  osPg.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sw) {
      const id = b.dataset.sw;
      if (id === 'top') { topOn = !topOn; try { localStorage.setItem('jade.top', topOn ? '1' : '0'); } catch { /* 무시 */ } await window.pet.top(topOn); setTopLabel(); }
      else if (id === 'wander') { wander = !wander; try { localStorage.setItem('jade.wander', wander ? '1' : '0'); } catch { /* 무시 */ } await window.pet.wander(wander); }
      else if (id === 'speak') { const on = localStorage.getItem('orbSpeak') === '0'; localStorage.setItem('orbSpeak', on ? '1' : '0'); if (!on) { try { window.pet.ttsCancel(); } catch { /* 무시 */ } } }
      else if (id === 'sfx') { const c = window.PolySfx ? window.PolySfx.get() : { on: true }; await window.pet.sfxSet({ on: !c.on }); if (!c.on) sfx('ok'); }
      osRender(); return;
    }
    const a = b.dataset.act; if (!a) return;
    if (a === 'scale100') { oscale = 1; try { localStorage.setItem('jade.scale', '1'); } catch { /* 무시 */ } osRender(); }
    else if (a === 'app') window.pet.openApp(); else if (a === 'cal') window.pet.calOpen(); else if (a === 'close') window.pet.close();
  });
  osPg.addEventListener('input', (e) => {
    if (e.target.id === 'os-scale') { oscale = Math.max(0.5, Math.min(1.8, Number(e.target.value) / 100)); $('os-scale-v').textContent = Math.round(oscale * 100) + '%'; try { localStorage.setItem('jade.scale', String(oscale)); } catch { /* 무시 */ } }
    else if (e.target.id === 'os-vol') { const v = Number(e.target.value) / 100; $('os-vol-v').textContent = Math.round(v * 100) + '%'; window.pet.sfxSet({ vol: v }); }
  });
  $('os-x').addEventListener('click', () => { os.hidden = true; });
  function togglePanel(force) {
    const open = force != null ? force : panel.hidden; if (open) menu.hidden = true; panel.hidden = !open; if (open) window.__panelOpenAt = Date.now(); window.pet.panel(open); if (open) place(panel, 348, 340);
    if (open) { syncKey = ''; syncFromMain(); if (!msgs.children.length) msgs.innerHTML = '<div class="hint">할 일, 메모, 일정 정리를 부탁해 보세요.<br>예: "내일 오후 3시 치과 가기 할 일에 추가해 줘"</div>'; setTimeout(() => inp.focus(), 30); setCapture(true); }
  }
  // 메인 대화와 맞추기: 대화창이 열려 있고 펫이 답을 받는 중이 아니면 1.5초마다 메인의 최근 메시지를 가져와 같은 내용으로 보여 준다
  let syncKey = '';
  async function syncFromMain() {
    if (panel.hidden || busy || vmode) return;
    let r = null; try { r = await window.pet.history(); } catch { return; } if (!r || !Array.isArray(r.messages)) return;
    const key = JSON.stringify([r.running, r.messages.map((m) => m.role + m.content)]); if (key === syncKey || busy) return; syncKey = key;
    msgs.innerHTML = ''; chat.length = 0;
    for (const m of r.messages) { bubble(m.role === 'user' ? 'u' : 'a', m.content); chat.push({ role: m.role, content: m.content }); }
    if (r.running) { const w = bubble('a', ''); w.classList.add('wait'); w.innerHTML = '<i></i><i></i><i></i>'; }
    if (!r.messages.length) msgs.innerHTML = '<div class="hint">할 일, 메모, 일정 정리를 부탁해 보세요.<br>예: "내일 오후 3시 치과 가기 할 일에 추가해 줘"</div>';
    msgs.scrollTop = msgs.scrollHeight;
  }
  setInterval(syncFromMain, 1500);
  function bubble(cls, text) { if (cls === 'u') follow = true; const h = msgs.querySelector('.hint'); if (h) h.remove(); const d = document.createElement('div'); d.className = 'b ' + cls; d.textContent = text; msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight; return d; }
  function setMode(m, text) { state.mode = m; if (m === 'idle' && !state.vm && state.sub === 'prep') state.sub = ''; if (text != null) stat.textContent = text; }
  $('p-x').addEventListener('click', () => togglePanel(false));
  window.addEventListener('blur', () => { if (!menu.hidden) menu.hidden = true; if (!panel.hidden && !vmode && !pdrag && !busy && Date.now() - (window.__panelOpenAt || 0) > 1500) togglePanel(false); }); // 답을 기다리는 중·막 연 직후의 포커스 이동으로는 닫지 않는다
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!os.hidden) os.hidden = true; else if (vmode) setVmode(false); else if (!menu.hidden) menu.hidden = true; else togglePanel(false); } });

  async function send(text, viaVoice) {
    text = String(text || '').trim(); if (!text || busy) return;
    busy = true; inp.value = ''; bubble('u', text); chat.push({ role: 'user', content: text });
    cur = bubble('a', ''); cur.classList.add('wait'); cur.innerHTML = '<i></i><i></i><i></i>'; setMode('thinking', '생각하는 중…');
    let res = null;
    try { res = await window.pet.chat({ headId: 'jade', messages: chat.slice(-12), voice: !!viaVoice, effort: 'low' }); } catch (e) { res = { error: String(e.message || e) }; }
    // 모델이 가끔 한글 낱말 가운데에 엉뚱한 외국어 조각을 끼워 넣는다(예: 천adamente요). 사용자가 쓰지 않은 그런 조각이 보이면 한 번 다시 받는다.
    if (res && res.ok && /[가-힣][A-Za-z]{4,}[가-힣]/.test(String(res.text || '')) && !/[A-Za-z]{4,}/.test(String(chat[chat.length - 1] && chat[chat.length - 1].content || ''))) { try { const r2 = await window.pet.chat({ headId: 'jade', messages: chat.slice(-12), voice: !!viaVoice, effort: 'low' }); if (r2 && r2.ok && !/[가-힣][A-Za-z]{4,}[가-힣]/.test(String(r2.text || ''))) res = r2; } catch { /* 처음 답 그대로 */ } }
    busy = false;
    if (res && res.ok) {
      const out = String(res.text || '').trim(); cur.classList.remove('wait'); cur.textContent = out || '(답이 비어 있습니다)'; chat.push({ role: 'assistant', content: out });
      setMode('idle', '대기 중'); sfx('done');
      showCap(out); if (viaVoice || voiceReply || vmode || speakOn()) await speak(out);
    } else if (res && res.aborted) { cur.remove(); setMode('idle', '중단됨'); }
    else { cur.className = 'b e'; cur.textContent = (res && res.error) || '답을 받지 못했습니다'; chat.pop(); setMode('idle', '오류'); sfx('err'); }
    if (follow) msgs.scrollTop = msgs.scrollHeight;
  }
  $('form').addEventListener('submit', (e) => { e.preventDefault(); send(inp.value, false); });
  window.pet.onEvent(({ ch, data }) => {
    if (ch === 'delta' && cur && busy) { if (cur.classList.contains('wait')) { cur.classList.remove('wait'); cur.textContent = ''; } cur.textContent += data.text || ''; if (follow) msgs.scrollTop = msgs.scrollHeight; state.ampT = 0.25; setTimeout(() => { state.ampT = 0; }, 120); }
    else if (ch === 'nudge' && data && data.text) showNudge(data.text);
    else if (ch === 'cmd' && data) runCmd(data.a);
    else if (ch === 'rec') setRec(data);
    else if (ch === 'reclv') { const h = state.recHist || (state.recHist = new Array(22).fill(0)); h.shift(); h.push(Math.max(0, Math.min(1, (Number(data) || 0) * 1.1))); }
    else if (ch === 'sfx' && window.PolySfx) { window.PolySfx.apply(data); sfxLabel(); }
    else if (ch === 'status' && !busy && data && !state.vm && !rec && state.recMode !== 'on' && (state.mode === 'idle' || state.mode === 'thinking')) { // 앱 창(또는 다른 곳)에서 시작한 요청도 Orb 가 같이 반응: 불러오는 중=원으로 모임, 생각 중, 끝나면 원래대로
      if (data.state === 'loading') { state.sub = 'prep'; setMode('thinking', (data.text || '').replace(/\s*준비됨$/, '')); }
      else if (data.state === 'busy' || data.state === 'routing') { if (state.sub === 'prep') state.sub = ''; setMode('thinking', (data.text || '').replace(/\s*준비됨$/, '')); }
      else if (data.state === 'ready' || data.state === 'error') { if (state.sub === 'prep') state.sub = ''; setMode('idle', '대기 중'); }
    }
    else if (ch === 'status' && busy && data && data.text) { stat.textContent = data.text.replace(/\s*준비됨$/, ''); if (!state.vm) { if (data.state === 'loading') state.sub = 'prep'; else if (state.sub === 'prep') state.sub = ''; } } // 모델을 불러오는 동안은 음성 모드 준비할 때처럼 Orb 가 원으로 모인다
  });

  /* ---------------- 음성: 말하기(받아쓰기) / 읽어 주기 ---------------- */
  let rec = null, audioCtx = null, playing = null;
  $('mic').addEventListener('click', async () => {
    if (busy) return;
    if (rec) { // 끝내고 받아쓰기
      const r = rec; rec = null; $('mic').classList.remove('rec'); setMode('thinking', '받아쓰는 중…'); state.ampT = 0; state.sub = ''; sfx('got');
      try { const out = await r.stop(false); if (!out || out.voiced < 0.25) { setMode('idle', '잘 들리지 않았어요'); return; }
        const tr = await window.pet.transcribe(out.wav, out.seconds, '');
        const text = tr && tr.text ? String(tr.text).trim() : ''; if (!text) { setMode('idle', '받아쓰지 못했어요'); return; }
        send(text, true);
      } catch (e) { setMode('idle', '마이크 오류'); }
      return;
    }
    try { rec = await window.PolyVoice.startRecording(); $('mic').classList.add('rec'); setMode('listening', '듣는 중… (다시 누르면 끝)');
      sfx('listen'); (function lv() { if (!rec) { state.sub = ''; return; } state.ampT = (rec.voiceLevel ? rec.voiceLevel() : rec.level()) * 0.9; state.sub = rec.vad && rec.vad().speech ? 'hear' : 'standby'; requestAnimationFrame(lv); })();
    } catch (e) { setMode('idle', '마이크를 쓸 수 없습니다'); }
  });
  let spkId = 0; // 말하기 순번: 새로 말하기 시작하면 앞에 말하던 소리는 끊고, 합성 중이던 옛 답은 버린다(겹쳐 말하지 않게)
  function speak(text) {
    return new Promise(async (done) => {
      if (!caps.tts || !text) return done();
      const my = ++spkId; stopSpeak();
      try {
        await window.pet.ttsCancel(); const r = await window.pet.ttsSpeak(text.slice(0, 500), { speed: 1.02, steps: 6 });
        if (my !== spkId) return done();
        if (!r || !r.samples) return done();
        audioCtx = audioCtx || new AudioContext(); const f = new Float32Array(r.samples); const buf = audioCtx.createBuffer(1, f.length, r.sampleRate); buf.copyToChannel(f, 0);
        const src = audioCtx.createBufferSource(); src.buffer = buf; const an = audioCtx.createAnalyser(); an.fftSize = 512; src.connect(an); an.connect(audioCtx.destination);
        const td = new Uint8Array(an.fftSize); setMode('speaking', '말하는 중…'); playing = src;
        let alive = true; src.onended = () => { alive = false; if (playing === src) { playing = null; state.ampT = 0; setMode('idle', vmode ? '듣고 있어요' : '대기 중'); } done(); }; // 끊긴 옛 소리가 끝나도 새 말하기 상태는 건드리지 않는다
        (function lv() { if (!alive) return; an.getByteTimeDomainData(td); let s = 0; for (let i = 0; i < td.length; i++) { const x = (td[i] - 128) / 128; s += x * x; } state.ampT = Math.min(1, Math.sqrt(s / td.length) * 4); requestAnimationFrame(lv); })();
        src.start();
      } catch (e) { setMode('idle', '대기 중'); done(); }
    });
  }
  function stopSpeak() { if (playing) { try { playing.stop(); } catch { /* 이미 끝남 */ } } }

  // 먼저 챙기기 알림: 조용한 말풍선(소리 없음). 대화창이 열려 있으면 대화에 한 줄로 넣는다.
  let nudgeT = null;
  function sfxLabel() { const b = menu.querySelector('[data-a="sfx"]'); if (b && window.PolySfx) b.textContent = window.PolySfx.get().on ? '효과음 끄기' : '효과음 켜기'; }
  function speakLabel() { const b = menu.querySelector('[data-a="speak"]'); if (b) b.textContent = speakOn() ? '음성 답변 끄기' : '음성 답변 켜기'; }
  setTimeout(sfxLabel, 800); setTimeout(speakLabel, 800);
  function setRec(d) { state.recMode = d && d.on && !d.secret ? (d.paused ? 'paused' : 'on') : null; }
  if (window.PolySfx) window.PolySfx.init(window.pet);
  try { window.pet.recGet().then(setRec).catch(() => {}); } catch { /* 이전 버전 */ }
  function showNudge(text) {
    if (!panel.hidden) { bubble('a', text); window.pet.nudgeAct('ack'); return; }
    sfx('nudge'); $('nudge-t').textContent = text; $('nudge').hidden = false; state.glitch = 0.2; clearTimeout(nudgeT); nudgeT = setTimeout(() => { $('nudge').hidden = true; }, 20000);
  }
  $('nudge-ok').addEventListener('click', () => { $('nudge').hidden = true; window.pet.nudgeAct('ack'); });
  $('nudge-sn').addEventListener('click', () => { $('nudge').hidden = true; window.pet.nudgeAct('snooze'); });

  /* ---------------- 음성 모드: 듣기 -> 받아쓰기 -> 답 -> 소리 내어 읽기 -> 다시 듣기 (채팅의 음성 모드와 같은 흐름) ---------------- */
  let vmode = false, vrec = null, capT = null;
  const cap = $('cap');
  function showCap(t) { if (!cap) return; if (!panel.hidden) { cap.hidden = true; return; } cap.textContent = String(t || '').slice(0, 160); cap.hidden = !t; clearTimeout(capT); capT = setTimeout(() => { cap.hidden = true; }, 9000 + String(t || '').length * 60); }
  const sfx = (n) => { try { if (window.PolySfx) window.PolySfx.play(n); } catch { /* 소리 없이 */ } };
  function setVmode(on) {
    vmode = on; $('vm').classList.toggle('on', on); state.vm = on;
    if (!on) { stopSpeak(); if (vrec) { const r = vrec; vrec = null; r.stop(true).catch(() => {}); } state.sub = ''; setMode('idle', '대기 중'); state.ampT = 0; sfx('voiceOff'); showCap('음성 대화를 껐어요'); return; }
    if (!caps.stt) { vmode = false; state.vm = false; $('vm').classList.remove('on'); setMode('idle', '음성 인식을 쓸 수 없어요'); sfx('err'); return; }
    state.ring = 1; state.sub = 'prep'; sfx('voiceOn'); showCap('음성 대화가 켜졌어요 · 말씀하세요');   // 켜졌다는 신호: 소리 + 퍼지는 고리 + 둘레 입자 고리
    vloop();
  }
  // 한 번 듣는 사이클: 준비(마이크 열고 바닥 소음 재기) -> 대기(말 기다림) -> 듣는 중(사람 목소리 감지) -> 말 끝 -> 받아쓰기
  async function vloop() {
    let idle = 0, first = true;
    while (vmode) {
      if (busy || playing) { state.sub = ''; await new Promise((r) => setTimeout(r, 200)); continue; }
      state.sub = 'prep'; setMode('listening', '준비하는 중…');
      let r; try { r = await window.PolyVoice.startRecording(); } catch { setMode('idle', '마이크를 쓸 수 없습니다'); sfx('err'); setVmode(false); return; }
      vrec = r; const t0 = performance.now(); let spoke = false, prev = t0; const ep = window.PolyVoice.endpointer({ noSpeech: 12, maxSpeech: 40 });
      while (vmode && vrec === r) {
        await new Promise((x) => setTimeout(x, 40)); const now = performance.now(), dt = Math.min(0.1, (now - prev) / 1000); prev = now;
        state.ampT = r.voiceLevel() * 0.9; const st = ep.feed(r.vad().speech, dt);
        if (!spoke && now - t0 > 450 && state.sub === 'prep') { state.sub = 'standby'; setMode('listening', '말씀하세요'); if (!first) sfx('listen'); first = false; }
        if (st.started && !spoke) { spoke = true; state.sub = 'hear'; setMode('listening', '듣는 중…'); sfx('hear'); }
        if (st.done || st.giveup || now - t0 > 48000) break;
      }
      if (!vmode || vrec !== r) return; vrec = null; state.ampT = 0; state.sub = '';
      if (!spoke) { await r.stop(true).catch(() => {}); if (++idle >= 2) { setMode('idle', '조용해서 음성 모드를 껐어요'); setVmode(false); return; } continue; }
      idle = 0; setMode('thinking', '받아쓰는 중…'); sfx('got');
      try {
        const out = await r.stop(false); if (!out || out.voiced < 0.25) { continue; }
        const tr = await window.pet.transcribe(out.wav, out.seconds, ''); const text = tr && tr.text ? String(tr.text).trim() : ''; if (!text) continue;
        if (/^(음성\s*모드\s*(끝|꺼|종료)|그만|대화\s*(끝|종료))[.!\s]*$/.test(text)) { setVmode(false); return; }
        await send(text, true);
      } catch { setMode('idle', '받아쓰기 오류'); }
    }
  }
  $('vm').addEventListener('click', () => setVmode(!vmode));
  // 전역 단축키(앱이 보내 줌): Ctrl+Alt+Space 음성 대화 켜기/끄기, Ctrl+Alt+V 한 번 말해서 입력(받아쓰기), Ctrl+Alt+T 글로 입력
  function runCmd(a) {
    if (a === 'voice') { if (panel.hidden && !vmode) { /* 대화창 없이도 동작, 자막으로 답이 보임 */ } setVmode(!vmode); }
    else if (a === 'panel') { if (panel.hidden) { togglePanel(true); setTimeout(() => inp.focus(), 80); } else togglePanel(false); }
    else if (a === 'type') { togglePanel(true); setTimeout(() => inp.focus(), 80); }
    else if (a === 'call') { if (panel.hidden) { togglePanel(true); setTimeout(() => inp.focus(), 80); } else if (document.hasFocus() && document.activeElement === inp) togglePanel(false); else { window.pet.panel(true); setTimeout(() => inp.focus(), 60); setTimeout(() => inp.focus(), 250); } }
    else if (a === 'focus') { if (!panel.hidden) { setTimeout(() => inp.focus(), 30); setTimeout(() => inp.focus(), 200); } }
  }
  window.petSelfTest = () => ({ particles: P.length, mode: state.mode });
})();
