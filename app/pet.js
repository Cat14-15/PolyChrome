'use strict';
// 12-08 Jade 펫: 화면 위에 떠 있는 작은 입자 홀로그램 창(투명·항상 위·작업표시줄에 안 보임).
// 이 모듈은 창 만들기·이동(돌아다니기·끌기)·메시지 전달만 한다. 그림은 renderer/pet.html, 대화는 main.js 의 handleChat 을 부른다.
const path = require('path');

const W = 900, H = 1000;           // 창 크기(투명, 빈 곳은 마우스가 통과). 펫은 아래 가운데, 대화창은 그 위
const ORB = { cx: W / 2, cy: H / 2 }; // 창 안에서 펫의 중심

function create({ BrowserWindow, screen, ipcMain, app, onChat, onOpenApp, log = () => {}, sttReady, ttsReady, onState, onHistory }) {
  let win = null, wander = true, panelOpen = false, dragging = false, hover = false, timer = null, anim = null, lastActive = Date.now();

  const work = () => screen.getPrimaryDisplay().workArea;
  const clampPos = (x, y) => { const a = screen.getPrimaryDisplay().bounds; return { x: Math.round(Math.max(a.x - (W / 2 - 70), Math.min(a.x + a.width - (W / 2 + 70), x))), y: Math.round(Math.max(a.y + 70 - ORB.cy, Math.min(a.y + a.height - 70 - ORB.cy, y))) }; };
  const alive = () => win && !win.isDestroyed();

  function open() {
    if (alive()) { win.show(); return; }
    const a = work();
    win = new BrowserWindow({
      width: W, height: H, x: a.x + a.width - 140 - W / 2, y: a.y + a.height - 140 - ORB.cy,
      transparent: true, frame: false, resizable: false, movable: false, hasShadow: false, skipTaskbar: true, alwaysOnTop: true, focusable: true, show: false, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'pet-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver'); // 작업 표시줄·다른 항상 위 창보다도 위(윈도우가 가끔 뒤로 보내므로 아래 타이머가 다시 올림)
    win.setIgnoreMouseEvents(true, { forward: true }); try { const b0 = win.getBounds(); win.setBounds({ x: b0.x, y: b0.y, width: W, height: H }); } catch { /* 일부 환경은 화면보다 큰 창을 줄인다 */ }
    win.loadFile(path.join(__dirname, 'renderer', 'pet.html'));
    win.once('ready-to-show', () => { win.showInactive(); });
    win.on('closed', () => { win = null; stopTimer(); try { onState && onState(false); } catch { /* 무시 */ } });
    try { onState && onState(true); } catch { /* 무시 */ }
    startTimer();
    log('pet open');
  }
  function close() { if (alive()) win.close(); win = null; stopTimer(); }
  function toggle() { if (alive()) { close(); return false; } open(); return true; }

  // ---- 돌아다니기: 가끔 화면 안의 다른 자리로 천천히 이동. 대화창이 열렸거나 끌고 있거나 마우스를 올려 둔 동안은 가만히 ----
  function startTimer() {
    stopTimer();
    const tick = () => {
      if (!alive()) return;
      const idle = Date.now() - lastActive;
      if (wander && !panelOpen && !dragging && !hover && !anim && idle > 9000 && Math.random() < 0.35) goTo(randomSpot());
      timer = setTimeout(tick, 4000 + Math.random() * 6000);
    };
    timer = setTimeout(tick, 8000);
  }
  function stopTimer() { clearTimeout(timer); timer = null; anim = null; }
  function randomSpot() {
    const a = work(); const b = win.getBounds();
    const cx = a.x + 120 + Math.random() * (a.width - 240), cy = a.y + 120 + Math.random() * (a.height - 240);
    // 너무 멀리 한 번에 가지 않게 현재 자리에서 최대 한 화면의 60% 만
    const mx = b.x + ORB.cx, my = b.y + ORB.cy; const dx = Math.max(-a.width * 0.6, Math.min(a.width * 0.6, cx - mx)), dy = Math.max(-a.height * 0.6, Math.min(a.height * 0.6, cy - my));
    return clampPos(b.x + dx, b.y + dy);
  }
  function goTo(to, force) {
    if (!alive()) return; const from = win.getBounds(); const dist = Math.hypot(to.x - from.x, to.y - from.y); if (!Number.isFinite(dist) || (!force && dist < 40) || dist < 2) return;
    const dur = Math.min(4200, 1400 + dist * 3.2); const t0 = Date.now();
    if (anim) clearInterval(anim);
    anim = setInterval(() => {
      if (!alive() || dragging) { clearInterval(anim); anim = null; return; }
      const t = Math.min(1, (Date.now() - t0) / dur); const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // 천천히 출발·천천히 멈춤
      const px = Math.round(from.x + (to.x - from.x) * e), py = Math.round(from.y + (to.y - from.y) * e);
      if (!Number.isFinite(px) || !Number.isFinite(py)) { clearInterval(anim); anim = null; return; }
      try { win.setPosition(px, py); } catch (err) { clearInterval(anim); anim = null; log('pet move: ' + err.message); return; }
      if (t >= 1) { clearInterval(anim); anim = null; lastActive = Date.now(); }
    }, 16);
  }

  // ---- 창 안(pet.html)에서 오는 요청 ----
  ipcMain.handle('pet:ignore', (_e, ignore) => { if (alive()) win.setIgnoreMouseEvents(!!ignore, { forward: true }); hover = !ignore; if (!ignore) lastActive = Date.now(); return true; });
  ipcMain.handle('pet:drag', (_e, p) => { if (!alive()) return false; dragging = !!p.on; if (anim) { clearInterval(anim); anim = null; } if (Number.isFinite(p.x) && Number.isFinite(p.y)) { const c = clampPos(p.x, p.y); try { win.setPosition(c.x, c.y); } catch { /* 위치 오류 무시 */ } } lastActive = Date.now(); return true; });
  ipcMain.handle('pet:bounds', () => (alive() ? win.getBounds() : null));
  // 다른 프로그램(브라우저 등)이 앞에 있을 때 단축키로 불러도 입력창에 바로 쓸 수 있게 창을 앞으로 가져와 포커스를 훔친다(윈도우는 그냥 focus() 를 무시한다)
  function grabFocus() { if (!alive()) return; try { win.showInactive(); win.setAlwaysOnTop(true, 'screen-saver'); win.focus(); win.webContents.focus(); } catch { /* 포커스 실패는 무시 */ } }
  ipcMain.handle('pet:panel', (_e, open) => { panelOpen = !!open; lastActive = Date.now(); if (alive() && open) { grabFocus(); } return true; });
  // 대화창(창 안 x 36~384, 위쪽 y 약 60)이 화면 가장자리에서 잘리면 창을 안쪽으로 밀어 넣는다
  function keepPanelOnScreen() { const a = work(), b = win.getBounds(); let nx = b.x, ny = b.y; const L = 36, R = 384, T = 56; if (b.x + L < a.x + 8) nx = a.x + 8 - L; if (b.x + R > a.x + a.width - 8) nx = a.x + a.width - 8 - R; if (b.y + T < a.y + 8) ny = a.y + 8 - T; if (nx !== b.x || ny !== b.y) goTo({ x: nx, y: ny }, true); }
  let onTop = true, topTimer = null;
  function applyTop() { if (!alive()) return; try { win.setAlwaysOnTop(onTop, 'screen-saver'); if (onTop && !win.isVisible()) win.showInactive(); } catch { /* 무시 */ } }
  ipcMain.handle('pet:top', (_e, on) => { onTop = !!on; applyTop(); clearInterval(topTimer); topTimer = onTop ? setInterval(applyTop, 3000) : null; return onTop; });
  ipcMain.handle('pet:wander', (_e, on) => { if (on != null) wander = !!on; return wander; });
  ipcMain.handle('pet:close', () => { close(); return true; });
  ipcMain.handle('pet:openApp', () => { try { onOpenApp && onOpenApp(); } catch { /* ignore */ } return true; });
  ipcMain.handle('pet:chat', async (_e, payload) => onChat({ ...payload }));
  ipcMain.handle('pet:history', async () => { try { return onHistory ? await onHistory() : null; } catch { return null; } });
  ipcMain.handle('pet:caps', async () => ({ stt: !!(sttReady && sttReady()), tts: !!(ttsReady && ttsReady()) }));

  function forward(ch, data) { if (alive()) { try { win.webContents.send('pet:event', { ch, data }); } catch { /* 창이 닫히는 중 */ } } }
  function hideForShot(on) { if (alive()) { try { win.setOpacity(on ? 0 : 1); } catch { /* 무시 */ } } }
  return { hideForShot, grabFocus, toggle, open, close, forward, isOpen: alive, wake: () => { lastActive = Date.now(); } };
}

module.exports = { create, W, H, ORB };
