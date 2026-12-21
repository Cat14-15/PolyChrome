'use strict';
// 12-15 화면 녹화: 작은 조종 창(rec.html)이 getDisplayMedia + MediaRecorder 로 찍고, 조각을 받아 webm 으로 쓴 뒤 ffmpeg 로 mp4 로 바꾼다.
// 조종 창은 화면에 안 찍히게(setContentProtection) 하고, 전체 화면 녹화 중에는 앱 창을 최소화한다. 끝나면 파일 경로를 앱에 알려 준다(채팅 첨부로 이어짐).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function create({ BrowserWindow, ipcMain, session, desktopCapturer, screen, globalShortcut, getMainWin, outDir, findFfmpeg, getStopKey = () => 'Ctrl+Shift+R', log = () => {}, notify = () => {} }) {
  const waiters = []; const notify0 = notify; notify = (ch, d) => { if (ch === 'rec:done') { const ws = waiters.splice(0); if (ws.length) { ws.forEach((f) => f(d)); if (d && d.quiet) return; } } notify0(ch, d); };
  let REC = null; // { win, ws, webm, mp4, t0, target, audio, minimized }
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 23);

  async function pickSource(target, audio) {
    const types = target === 'app' ? ['window'] : ['screen'];
    const list = await desktopCapturer.getSources({ types, thumbnailSize: { width: 1, height: 1 } });
    const mw = getMainWin();
    let src = null;
    if (target === 'app') { if (!mw || mw.isDestroyed()) return null; const id = mw.getMediaSourceId(); src = list.find((s) => s.id === id); }
    else { const did = String(screen.getPrimaryDisplay().id); src = list.find((s) => String(s.display_id) === did) || list[0]; }
    return src ? { video: src, ...(audio ? { audio: 'loopback' } : {}) } : null;
  }

  async function start({ target = 'screen', audio = true, mic = false, dark = false, quiet = false } = {}) {
    if (REC) return { ok: false, error: '이미 녹화 중이에요' };
    target = target === 'app' ? 'app' : 'screen';
    let dir; try { dir = outDir('녹화'); } catch (e) { return { ok: false, error: '저장 폴더를 열지 못했어요' }; }
    const base = path.join(dir, 'rec-' + stamp());
    const ses = session.fromPartition('poly-rec');
    ses.setDisplayMediaRequestHandler(async (_req, cb) => { try { const s = await pickSource(target, audio); cb(s || {}); } catch (e) { log('rec source failed: ' + e.message); cb({}); } }, { useSystemPicker: false });
    const win = new BrowserWindow({ width: 376, height: 68, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, transparent: true, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'rec-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'poly-rec', backgroundThrottling: false } });
    win.setAlwaysOnTop(true, 'screen-saver'); try { win.setContentProtection(true); } catch { /* 지원 안 함 */ }
    const wa = screen.getPrimaryDisplay().workArea; win.setPosition(wa.x + wa.width - 392, wa.y + 16);
    REC = { win, ws: fs.createWriteStream(base + '.webm'), webm: base + '.webm', mp4: base + '.mp4', t0: 0, target, audio, minimized: false, quiet };
    win.on('closed', () => { if (REC && REC.win === win) finish(true); });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Security Warning/.test(String(msg))) log('rec window: ' + String(msg).slice(0, 200)); });
    const current = REC;
    current.ws.on('error', err => {
      current.writeError = err.message;
      if (REC === current) finish(true);
    });
    try { current.shortcut = globalShortcut.register('CommandOrControl+Shift+R', () => stop()); } catch {}
    try {
      await win.loadFile(path.join(__dirname, 'rec.html'), { query: {
        target, audio: audio ? '1' : '0', mic: mic ? '1' : '0', dark: dark ? '1' : '0', shortcut: current.shortcut ? '1' : '0'
      } });
    } catch (err) {
      if (REC === current) await finish(true, err.message);
      return { ok: false, error: '녹화 창을 열지 못했어요' };
    }
    if (REC !== current || win.isDestroyed()) return {ok:true};
    const mw = getMainWin();
    if (target === 'screen' && mw && !mw.isDestroyed() && !mw.isMinimized()) { REC.minimized = true; mw.minimize(); }
    win.showInactive();
    log('screen rec start ' + target + (audio ? ' +sound' : ''));
    return { ok: true };
  }


  // 화면 캡처: 전체 화면(또는 이 앱 창)을 PNG 로 저장하고 클립보드에도 복사한다. 끝나면 앱에 알려 입력창 첨부로 이어진다.
  let pulse;
  function capturePulse(bounds) {
    const overlay = new BrowserWindow({...bounds, frame:false, transparent:true, show:false,
      focusable:false, skipTaskbar:true, alwaysOnTop:true, hasShadow:false, resizable:false,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
    pulse = overlay;
    const dispose = () => {
      if (pulse === overlay) pulse = null;
      if (!overlay.isDestroyed()) overlay.destroy();
    };
    setTimeout(dispose, 1800);
    overlay.setIgnoreMouseEvents(true);
    overlay.setContentProtection(true);
    const html = `<!doctype html><style>
      body{margin:0;position:fixed;inset:0;pointer-events:none;border:3px solid #fff;
        box-shadow:inset 0 0 24px #b6dfffbb,inset 0 0 6px #ac96ff;animation:shutter 420ms ease-out both}
      @keyframes shutter{0%{opacity:0}18%{opacity:.95}100%{opacity:0;inset:10px;border-radius:18px}}
      @media(prefers-reduced-motion:reduce){body{animation:none;opacity:.55}}
    </style><body></body>`;
    overlay.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html)).then(()=>{
      if (overlay.isDestroyed()) return;
      overlay.showInactive();
      setTimeout(dispose,460);
    }).catch(dispose);
  }
  async function shot({ target = 'screen' } = {}) {
    const { clipboard, ClipboardItem } = require('electron');
    try {
      if (pulse && !pulse.isDestroyed()) pulse.destroy();
      const mw = getMainWin(); let img = null, bounds;
      if (target === 'app') {
        if (!mw || mw.isDestroyed() || mw.isMinimized()) return {ok:false,error:'Polychrome 창을 열고 다시 시도해 주세요.'};
        bounds = mw.getContentBounds();
        img = await mw.webContents.capturePage();
      } else {
        const d = screen.getPrimaryDisplay(); const w = Math.round(d.size.width * (d.scaleFactor || 1)), h = Math.round(d.size.height * (d.scaleFactor || 1));
        bounds = d.bounds;
        const list = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
        const src = list.find((x) => String(x.display_id) === String(d.id)) || list[0]; img = src && src.thumbnail;
      }
      if (!img || img.isEmpty()) return { ok: false, error: '화면을 캡처하지 못했어요' };
      const file = path.join(outDir('캡처'), 'shot-' + stamp() + '.png');
      const png = img.toPNG();
      fs.writeFileSync(file, png);
      try { capturePulse(bounds); } catch (e) { log('capture feedback: '+e.message); }
      let copied = false;
      try {
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
        copied = true;
      } catch (e) { log('screen shot clipboard failed: ' + e.message); }
      log('screen shot ' + path.basename(file)); notify('shot:done', { file, name: path.basename(file), copied });
      return { ok: true, file, copied };
    } catch (e) { log('screen shot failed: ' + e.message); return { ok: false, error: String(e.message || e).slice(0, 160) }; }
  }

  function stop() { if (REC && REC.win && !REC.win.isDestroyed()) REC.win.webContents.send('rec:stop'); return { ok: !!REC }; }

  async function toMp4(webm, mp4) {
    const ff = findFfmpeg(); if (!ff) return false;
    return await new Promise((res) => {
      const p = spawn(ff, ['-nostdin', '-y', '-i', webm, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', mp4], { windowsHide: true, stdio: 'ignore' });
      p.on('error', () => res(false)); p.on('close', (c) => res(c === 0 && fs.existsSync(mp4)));
    });
  }

  async function finish(aborted, error = '') {
    const r = REC; if (!r) return; REC = null;
    try { if (r.shortcut) globalShortcut.unregister('CommandOrControl+Shift+R'); } catch { /* 없음 */ }
    try { if (r.win && !r.win.isDestroyed()) r.win.destroy(); } catch { /* 이미 닫힘 */ }
    if (!r.ws.closed) await new Promise(resolve => { r.ws.once('close', resolve); r.ws.end(); });
    const mw = getMainWin(); if (r.minimized && mw && !mw.isDestroyed()) { mw.restore(); mw.focus(); }
    if (r.writeError) { notify('rec:done', {error:'녹화 저장 실패: ' + r.writeError}); return; }
    let size = 0; try { size = fs.statSync(r.webm).size; } catch { /* 없음 */ }
    if (size < 2000) { try { fs.unlinkSync(r.webm); } catch { /* 없음 */ } notify('rec:done', { error: error || (aborted ? '녹화가 중간에 끝나서 저장할 게 없어요' : '녹화된 내용이 없어요') }); return; }
    notify('rec:busy', { text: '녹화를 저장하는 중' });
    const ok = await toMp4(r.webm, r.mp4).catch(() => false);
    if (ok) { try { fs.unlinkSync(r.webm); } catch { /* 남겨도 됨 */ } }
    const file = ok ? r.mp4 : r.webm;
    let sec = 0; try { const pr = await require('./videoedit').probe(file); sec = Math.round(Number(pr && (pr.duration || pr.dur)) || 0); } catch { /* 길이 모름 */ }
    log('screen rec done ' + path.basename(file) + ' ' + sec + 's ' + Math.round(fs.statSync(file).size / 1024) + 'KB' + (ok ? '' : ' (mp4 변환 실패: webm 그대로)'));
    notify('rec:done', { file, name: path.basename(file), sec, mp4: ok, quiet: !!r.quiet });
  }

  ipcMain.handle('rec:start', (_e, o) => start(o || {}).catch((e) => { REC = null; return { ok: false, error: String(e.message || e).slice(0, 200) }; }));
  ipcMain.handle('rec:stop', () => stop());
  ipcMain.handle('rec:chunk', (e, ab) => {
    if (!REC?.win || e.sender !== REC.win.webContents || !ab || REC.writeError) return;
    if (!REC.t0) REC.t0 = Date.now();
    // 녹화 창의 큐가 쓰기 완료 후에만 다음 조각을 전송하도록 한다.
    return new Promise(resolve => REC.ws.write(Buffer.from(ab), () => resolve()));
  });
  ipcMain.handle('rec:end', (e) => { if (REC && REC.win && e.sender === REC.win.webContents) return finish(false).then(() => true); return false; });
  ipcMain.handle('rec:error', async (e, msg) => {
    if (!REC || e.sender !== REC.win.webContents) return false;
    await finish(true, String(msg || '녹화 실패').slice(0, 200));
    return true;
  });
  ipcMain.handle('shot:take', (_e, o) => shot(o || {}));
  // 끝나고 파일이 저장될 때까지 기다린다(시연 영상처럼 결과를 바로 대화에 붙일 때)
  function stopAndWait() { return new Promise((res) => { if (!REC) return res({ error: '녹화 중이 아니에요' }); waiters.push(res); stop(); setTimeout(() => res({ error: '녹화 저장이 너무 오래 걸려요' }), 120000); }); }
  return { start, stop, stopAndWait, shot, active: () => !!REC };
}
module.exports = { create };
