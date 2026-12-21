const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme, shell } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const uiConfig = require('./interfaceOptions');
const interfaceOptions = uiConfig.loadOptions();
const path = require('path');
const scanCore = require('./core.cjs');
app.on('before-quit', scanCore.close);
const { HEADS, ROOT, COMPANY, COMPANY_FULL, COMPANY_Q } = require('./heads');
const { prepareContext } = require('./clm');
const { runAmber, POLICY: AMBER_POLICY } = require('./amber');
// 12-14 헤드가 이 앱의 만들기 기능을 모르고 "못 만든다"고 답하던 문제: 모든 답변 시스템 안내에 같이 넣는다(웹 검색 경로는 AMBER_POLICY 를 쓰므로 거기에도)
const APP_FEATURES = require('./appFeatures');
const { pickTier } = require('./tier');
const { describeApproval } = require('./approval');
const { streamChat } = require('./stream');
const { appendFeedback } = require('./feedback');
const { createAgent, isUnityProject } = require('./agent/service');
const { classifyIntent, isFeatureRequest, answerToClarify, isSmallTalk, CLARIFY } = require('./intent');
const serve = require('./serve');
const PA = require('./agent/projectagent');
// 12-07 미리 보기 띄우기: 개발 서버(npm run dev, 승인 뒤) 또는 내장 서버(폴더 그대로). 개발 서버는 앱을 닫을 때 같이 끈다
let devProc = null; // { folder, cmd, proc, url }
function startDev(folder, cmd) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, { cwd: folder, shell: true, windowsHide: true, env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0' } });
    devProc = { folder, cmd, proc, url: null }; log(`dev server start pid ${proc.pid}: ${cmd} @ ${folder}`);
    let done = false; const fin = (u) => { if (done) return; done = true; clearTimeout(t); resolve(u); };
    const t = setTimeout(() => fin(null), 40000);
    const onData = (b) => { const m = /https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d+)[^\s]*/i.exec(String(b).replace(/\[[0-9;]*m/g, '')); if (m) { const u = m[0].replace('0.0.0.0', '127.0.0.1').replace(/[)\].,]+$/, ''); devProc.url = u; fin(u); } };
    proc.stdout.on('data', onData); proc.stderr.on('data', onData);
    proc.on('exit', (c) => { log(`dev server exit ${c}`); if (devProc && devProc.proc === proc) devProc = null; fin(null); });
  });
}
function stopDev() { if (devProc && devProc.proc.exitCode === null) execFile('taskkill', ['/pid', String(devProc.proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); devProc = null; }
async function servePreview(folder) {
  const cmd = folder && serve.devCommand(folder);
  if (cmd) {
    if (devProc && devProc.folder === folder && devProc.proc.exitCode === null && devProc.url) return { url: devProc.url, how: 'dev', cmd };
    const ok = await askUserApproval({ op: 'exec.shell', args: { command: cmd, folder: path.basename(folder) }, why: '이 프로젝트의 개발 서버를 띄워 미리 보기에 열려고 합니다. 앱을 닫으면 같이 꺼집니다.' });
    if (ok) { stopDev(); const url = await startDev(folder, cmd); if (url) return { url, how: 'dev', cmd }; }
  }
  const root = serve.webRoot(folder);
  const dir = root || serve.sample(path.join(app.getPath('userData'), 'preview-sample'));
  const r = await serve.start(dir);
  return { url: r.url, how: root ? 'static' : 'sample', root: root ? path.relative(folder, root) || '.' : null };
}
// 12-07 프로젝트 에이전트용 손: 서버(적용 전 수정 덮어 보기)·명령 실행(2분)·페이지 확인(숨은 창)
async function agentServe(folder, { command, overlay, staged = [] } = {}) {
  if (command) {
    const ok = await askUserApproval({ op: 'exec.shell', args: { command, folder: path.basename(folder) }, why: '개발 서버를 띄워 미리 보기에 열려고 합니다. 개발 서버는 저장된 파일만 보여 줍니다. 앱을 닫으면 같이 꺼집니다.' });
    if (!ok) return { error: '사용자가 거절했습니다' };
    stopDev(); const url = await startDev(folder, command); if (!url) return { error: '개발 서버 주소를 찾지 못했습니다(40초)' };
    send('preview:open', { url, server: true }); return { url, how: 'dev' };
  }
  const root = serve.webRoot(folder, staged);
  const dir = root || serve.sample(path.join(app.getPath('userData'), 'preview-sample'));
  const ov = overlay && root ? (abs) => { const rel = path.relative(folder, abs).split(path.sep).join('/'); return rel.startsWith('..') ? null : overlay(rel); } : null;
  const r = await serve.start(dir, { overlay: ov });
  send('preview:open', { url: r.url, server: true });
  return { url: r.url, how: root ? 'static' : 'sample', root: root ? path.relative(folder, root) || '.' : null };
}
function runShell(cmd, { cwd, timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const proc = spawn('chcp 65001>nul & ' + cmd, { cwd, shell: true, windowsHide: true, env: { ...process.env, FORCE_COLOR: '0', CI: '1', BROWSER: 'none' } });
    log(`agent run pid ${proc.pid}: ${cmd} @ ${cwd}`);
    let out = ''; const add = (b) => { if (out.length < 200000) out += String(b); };
    proc.stdout.on('data', add); proc.stderr.on('data', add);
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); }, timeoutMs);
    proc.on('close', (code) => { clearTimeout(t); resolve({ code, timedOut, out: out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').slice(-6000) }); });
    proc.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
  });
}
async function checkPage(url, { actions = [], shot = false } = {}) {
  const { session } = require('electron');
  const w = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { partition: 'persist:preview', sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const errors = [], warnings = [], failed = []; let status = null;
  const wc = w.webContents;
  wc.on('console-message', (e, lv0, msg0, line0, src0) => {
    const d = e && typeof e.message === 'string' ? e : { level: lv0, message: msg0, lineNumber: line0, sourceId: src0 };
    const lv = typeof d.level === 'string' ? d.level : ['verbose', 'info', 'warning', 'error'][d.level];
    const m = `${d.message}${d.sourceId ? ` (${String(d.sourceId).split('/').pop()}:${d.lineNumber})` : ''}`;
    if (lv === 'error') errors.push(m); else if (lv === 'warning') warnings.push(m);
  });
  wc.on('did-navigate', (_e, _u, code) => { status = code; });
  wc.on('did-fail-load', (_e, code, desc, u, isMain) => { if (isMain) failed.push(`${u} ${desc}`); });
  const pv = session.fromPartition('persist:preview');
  pv.webRequest.onCompleted({ urls: ['<all_urls>'] }, (d) => { if (d.webContentsId === wc.id && d.statusCode >= 400) failed.push(`${d.statusCode} ${d.url}`); });
  pv.webRequest.onErrorOccurred({ urls: ['<all_urls>'] }, (d) => { if (d.webContentsId === wc.id && d.error !== 'net::ERR_ABORTED') failed.push(`${d.error} ${d.url}`); });
  try {
    await Promise.race([wc.loadURL(url), sleep(15000)]).catch((e) => failed.push(String(e.message || e).slice(0, 200)));
    await sleep(1500);
    // 동작 확인: CSS 선택자 클릭 / 입력칸에 글 넣기를 차례로(페이지 안에서 실행, 결과 한 줄씩)
    const done = [];
    for (const a of actions) {
      const sel = String((a && (a.click || a.type)) || '').slice(0, 200); if (!sel) continue;
      const js = a.click
        ? `(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return 'not found'; e.click(); return 'clicked';})()`
        : `(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return 'not found'; e.focus(); e.value=${JSON.stringify(String(a.text || ''))}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return 'typed';})()`;
      const res = await wc.executeJavaScript(js, true).catch((e) => 'error: ' + e.message);
      done.push(`${a.click ? 'click' : 'type'} ${sel}: ${res}`); await sleep(300);
    }
    const title = wc.getTitle();
    const text = await wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 2000) : ""', true).catch(() => '');
    // 12-12 겹침 검사: 눈으로 보기 애매한 1~2픽셀 겹침·맞닿음을 수치로 찾는다(글이 있는 칸·버튼·그림·입력칸끼리, 부모-자식 관계는 제외)
    let overlaps = [];
    try {
      overlaps = await wc.executeJavaScript(`(() => {
        const vis = (e) => { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; const r = e.getBoundingClientRect(); return r.width >= 4 && r.height >= 4; };
        const own = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
        const els = [...document.querySelectorAll('body *')].filter((e) => !/^(SCRIPT|STYLE|LINK|META|HEAD|BR|SVG|PATH)$/i.test(e.tagName) && vis(e) && (own(e) || /^(BUTTON|IMG|INPUT|SELECT|TEXTAREA|VIDEO|CANVAS)$/i.test(e.tagName))).slice(0, 150);
        const nm = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : '') + (own(e) ? '("' + e.textContent.trim().slice(0, 14) + '")' : '');
        const out = [];
        for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
          const a = els[i], b = els[j]; if (a.contains(b) || b.contains(a)) continue;
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ox > 1 && oy > 1) out.push(nm(a) + ' 와 ' + nm(b) + ' 가 겹침 (가로 ' + Math.round(ox) + 'px, 세로 ' + Math.round(oy) + 'px)');
          else if (ox > 1 && oy > -2) out.push(nm(a) + ' 와 ' + nm(b) + ' 가 거의 맞닿음 (간격 ' + Math.round(-oy) + 'px)');
          else if (oy > 1 && ox > -2) out.push(nm(a) + ' 와 ' + nm(b) + ' 가 거의 맞닿음 (간격 ' + Math.round(-ox) + 'px)');
        }
        return out.slice(0, 8);
      })()`, true).catch(() => []);
    } catch { overlaps = []; }
    // 12-12 화면 보기: 동작을 마친 뒤의 페이지를 한 장 찍어(최대 폭 800) 모델이 눈으로 확인하게 한다
    let shotUrl = null;
    if (shot) { try { await sleep(300); const img = await wc.capturePage(); const sz = img.getSize(); if (sz.width > 10 && sz.height > 10) { const k = Math.min(1, 800 / Math.max(sz.width, sz.height)); const im2 = k < 1 ? img.resize({ width: Math.round(sz.width * k), height: Math.round(sz.height * k) }) : img; const jp = im2.toJPEG(75); shotUrl = 'data:image/jpeg;base64,' + jp.toString('base64'); try { fs.writeFileSync(path.join(ROOT, 'logs', 'app', 'last-check-shot.jpg'), jp); } catch { /* 디버그용 사본 */ } } } catch (e) { log('check shot failed: ' + e.message); } }
    return { status, title, errors, warnings, failed: [...new Set(failed)], text, actions: done, overlaps, shot: shotUrl };
  } catch (e) { return { error: e.message }; }
  finally { pv.webRequest.onCompleted(null); pv.webRequest.onErrorOccurred(null); w.destroy(); }
}
const bridgePkg = require('./agent/bridgepkg');
const BRIDGE_SRC = path.join(ROOT, 'demo', 'bridge_pkg', 'com.polychrome.bridge');
const bridgeDeclined = new Set();
const { Bridge } = require('./agent/bridge');
// 연결 패키지가 있는데 아직 연결 전이면: Unity 에디터가 열려 있을 때(Temp/UnityLockfile) 컴파일·연결을 기다린다. 안 열려 있으면 안내만 하고 파일 모드로 진행.
async function waitForUnity(folder, send, signal, ms = 150000) {
  const st = bridgePkg.status(folder);
  if (!st.installed) return false;
  const tryPing = async () => { const b = new Bridge(folder); if (!b.available()) return false; try { await b.ping(); return true; } catch { return false; } };
  if (await tryPing()) return true;
  if (!fs.existsSync(path.join(folder, 'Temp', 'UnityLockfile'))) { send('agent:step', { kind: 'warn', text: 'Unity에서 이 프로젝트를 열면 씬을 보고 게임을 실행해 확인할 수 있습니다(지금은 파일만 수정)' }); return false; }
  send('agent:step', { kind: 'run', text: 'Unity 컴파일·연결 기다리는 중' });
  const t0 = Date.now();
  while (Date.now() - t0 < ms && !(signal && signal.aborted)) { if (await tryPing()) { send('agent:step', { kind: 'ok', text: 'Unity 연결됨' }); return true; } await new Promise((r) => setTimeout(r, 3000)); }
  send('agent:step', { kind: 'warn', text: 'Unity 연결을 확인하지 못했습니다(파일만 수정). Unity 창에서 컴파일 오류가 없는지 확인해 주세요' });
  return false;
}

// 12-14 작업 표시줄이 Electron 기본 원자 아이콘 대신 앱 아이콘을 쓰도록 앱 고유 이름표를 둔다(Windows)
const WINDOWS_APP_ID = 'com.celnua.polychrome.desktop';
try { app.setAppUserModelId(WINDOWS_APP_ID); } catch { /* 없음 */ }
// 바탕화면·시작 메뉴의 Polychrome 바로 가기에도 같은 앱 ID 와 아이콘을 적어 둔다(작업 표시줄이 Electron 기본 아이콘으로 보이는 걸 막음). 우리 실행 파일을 가리키는 바로 가기만 고친다.
app.whenReady().then(() => { if (process.platform !== 'win32' || process.env.POLY_SELFTEST) return; try {
  const ico = path.join(__dirname, 'polychrome-mono.ico');
  const dirs = [app.getPath('desktop'), path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  for (const dir of dirs) {
    let names = []; try { names = fs.readdirSync(dir).filter((n) => /\.lnk$/i.test(n)); } catch { continue; }
    for (const n of names) { // Windows 가 알림 때 자동으로 만든 'Electron.lnk' 도 같은 실행 파일을 가리키며 작업 표시줄 아이콘을 정하므로, 우리 실행 파일을 가리키는 건 모두 고친다
      const f = path.join(dir, n); let cur; try { cur = shell.readShortcutLink(f); } catch { continue; }
      if (path.resolve(cur.target || '').toLowerCase() !== path.resolve(process.execPath).toLowerCase()) continue;
      if (cur.appUserModelId === WINDOWS_APP_ID && (cur.icon || '').toLowerCase() === ico.toLowerCase()) continue;
      shell.writeShortcutLink(f, 'update', { appUserModelId: WINDOWS_APP_ID, icon: ico, iconIndex: 0 });
    }
  }
} catch { /* 바로 가기를 못 고쳐도 앱은 계속 */ } });
// Self-test must never touch the real chat history.
if (process.env.POLY_E2E) app.setPath('userData', path.join(process.env.POLY_E2E, 'userdata-' + (process.env.POLY_E2E_TAG || 'e2e')));  // 실제 대화 기록과 분리(매번 새 폴더)
if (process.env.POLY_SELFTEST) {
  const ud = path.join(process.env.POLY_SELFTEST, 'userdata');
  app.setPath('userData', ud);
  if (process.env.POLY_SEED) { fs.mkdirSync(ud, { recursive: true }); fs.copyFileSync(process.env.POLY_SEED, path.join(ud, 'chats.json')); }
}

// 12-07 폐쇄망 모드(기본). 메인 프로세스의 바깥 연결을 막고 기록한다(netguard.js). 화면 쪽은 whenReady 에서 session 으로 막는다.
const imgtext = require('./imgtext');
const netguard = require('./netguard').create({ file: path.join(app.getPath('userData'), 'network.json'), logFile: path.join(app.getPath('userData'), 'network-log.jsonl'), onChange: (st) => { try { send('net:status', st); } catch { /* 창 전 */ } } });
netguard.install();
// Chromium 이 스스로 하는 통신(구성요소 업데이트·맞춤법 사전 받기·도메인 보고 등)은 모드와 상관없이 끈다
for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'disable-sync', 'no-pings', 'disable-breakpad', 'no-default-browser-check']) app.commandLine.appendSwitch(sw);
app.commandLine.appendSwitch('disable-features', 'AutofillServerCommunication,OptimizationHints,MediaRouter,Translate,CertificateTransparencyComponentUpdater');

const PORT = 18990;
const BASE = `http://127.0.0.1:${PORT}`;
const CTX = 8192;
// Keep the chat and project model on the same allocation.
const VIOLET_CTX = [20480,24576,32768].includes(Number(process.env.POLY_CTX)) ? Number(process.env.POLY_CTX) : 20480;
const optsFor = (h) => (h && HEADS.violet && h.file === HEADS.violet.file ? { ctx: VIOLET_CTX, ncmoe: HEADS.violet.agentNcmoe || 24 } : {});
const ctxFor = (h) => optsFor(h).ctx || CTX;
const ROUTER_PORT = 18991;
const ROUTER_BASE = `http://127.0.0.1:${ROUTER_PORT}`;
const SERVER = path.join(ROOT, 'runtime', 'llama-server.exe');
// 생각을 켜는 모델은 에이전트 한 턴의 최대 토큰에 생각 예산만큼 더한다(agent/loop.js 가 읽음).
if (HEADS.violet.extraTokens && !process.env.POLY_EXTRA_TOKENS) process.env.POLY_EXTRA_TOKENS = String(HEADS.violet.extraTokens);
if (!process.env.POLY_COMPACT) process.env.POLY_COMPACT = '1';   // 12-05 긴 작업 기억 압축(toolloop_v5 compactMsgs)
const LOG_DIR = path.join(ROOT, 'logs', 'app');

let win = null;
let server = null; // { file, proc }
let router = null; // resident Quartz process used only for routing: { proc }
let routerPromise = null;
let gpuDevice; // undefined = not probed yet, null = none
let aborter = null;
let busy = false;
let abortRequestedAt = 0; // 12-07: 앞 요청을 기다리는 동안 누른 중단도 반영

const previewPorts = new Set(); let lastPreviewUrl = null; // 12-07 휴대폰 미리 보기: 앱이 미리 보기로 연 localhost 주소만 통과시킨다
let petMirror = false; let petRouting = false; // 12-08 펫 창에서 시작한 대화 동안은 delta·status 를 펫 창으로만 보낸다(메인 화면에 끼어들지 않게)
const send = (ch, data) => {
  // 진행 상태(불러오는 중·생각 중·끝)는 누가 시작했든 앱 창과 Orb 가 같이 본다(동기화). 답 글자 같은 나머지는 시작한 쪽에만 간다
  if (ch === 'status') { try { global.__pet && global.__pet.forward(ch, data); } catch { /* 펫 창 없음 */ } if (petRouting) { try { if (win && !win.isDestroyed()) win.webContents.send(ch, data); } catch { /* 무시 */ } return; } }
  if (petRouting) { try { global.__pet && global.__pet.forward(ch, data); } catch { /* 펫 창 없음 */ } return; } if (ch === 'preview:open' && data && data.url) { try { const u = new URL(data.url); if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname) && u.port) { previewPorts.add(Number(u.port)); lastPreviewUrl = u; } } catch { /* 주소가 아님 */ } } if (petMirror && ch !== 'status') { try { global.__pet && global.__pet.forward(ch, data); } catch { /* 펫 창 없음 */ } } if (win && !win.isDestroyed()) win.webContents.send(ch, data); try { global.__remote && global.__remote.forward(ch, data); } catch { /* 휴대폰 전달 실패는 무시 */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (line) => {
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); fs.appendFileSync(path.join(LOG_DIR, 'app.log'), `${new Date().toISOString()} ${line}\n`); } catch { /* ignore */ }
};

function probeDevice() {
  return new Promise((resolve) => {
    execFile(SERVER, ['--list-devices'], { timeout: 20000, windowsHide: true }, (err, stdout, stderr) => {
      const text = `${stdout}\n${stderr}`;
      const m = text.match(/(Vulkan\d+):\s*NVIDIA/i);
      resolve(m ? m[1] : null);
    });
  });
}

function killServer() {
  return new Promise((resolve) => {
    if (!server) return resolve();
    const { proc } = server;
    server = null;
    if (proc.exitCode !== null) return resolve();
    proc.once('exit', () => resolve());
    execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    setTimeout(resolve, 5000);
  });
}

// Heads that share a base file but use different LoRA adapters need different server processes.
const headKey = (head, o = {}) => `${head.file}|${head.lora && fs.existsSync(head.lora) ? head.lora : ''}|${o.ctx || ''}|${o.ncmoe || ''}`;

// KV 파일은 최근 6개, 합계 4GB 까지만 둔다.
function pruneKv(dir) {
  const fl = fs.readdirSync(dir).filter((f) => f.endsWith('.bin')).map((f) => { const st = fs.statSync(path.join(dir, f)); return { f, t: st.mtimeMs, n: st.size }; }).sort((a, b) => b.t - a.t);
  let sum = 0; fl.forEach((x, i) => { sum += x.n; if (i >= 6 || sum > 4 * 1024 ** 3) { try { fs.unlinkSync(path.join(dir, x.f)); } catch { /* ignore */ } } });
}

// 12-07 그래픽카드(NVIDIA)가 안 보일 때(충전기 뺌·절전 모드·드라이버) 35B 를 내장 그래픽(Vulkan) 또는 CPU 로 돌린다. 느리지만 멈추지 않는다.
//   순서: NVIDIA(CUDA) -> CPU(runtime_b12977). 내장 그래픽(Vulkan)은 POLY_FORCE_DEVICE=igpu 일 때만(긴 입력에서 메모리 부족).
const ALT_SERVER = path.join(ROOT, 'runtime_b12977', 'llama-server.exe');
const devCache = new Map(); // exe -> { t, text }
function listDevices(exe) {
  const c = devCache.get(exe); if (c && Date.now() - c.t < 60000) return Promise.resolve(c.text);
  return new Promise((resolve) => execFile(exe, ['--list-devices'], { timeout: 20000, windowsHide: true }, (err, so, se) => { const text = `${so}\n${se}`; devCache.set(exe, { t: Date.now(), text }); resolve(text); }));
}
async function deviceFallback(head) {
  if (head.device !== 'CUDA0' || !head.server) return { head, mode: 'gpu' };
  const force = process.env.POLY_FORCE_DEVICE;
  if (!force) {
    if (server && server.mode === 'gpu' && server.file === head.file && server.proc.exitCode === null) return { head, mode: 'gpu' };
    if (/CUDA0/.test(await listDevices(head.server))) return { head, mode: 'gpu' };
  }
  if (!fs.existsSync(ALT_SERVER)) return { head, mode: 'gpu' }; // 대신 돌릴 실행기가 없으면 원래대로(안내 오류가 난다)
  const vk = (/(Vulkan\d+):\s*([^\n(]+)/.exec(await listDevices(ALT_SERVER)) || []);
  // 12-07 측정: 내장 그래픽(780M)은 긴 입력에서 Vulkan 메모리 부족으로 실패, CPU 는 읽기 35·쓰기 7.8 tok/s 로 안정 -> 기본은 CPU, 내장 그래픽은 강제할 때만(조정 전)
  const mode = force === 'igpu' && vk[1] ? 'igpu' : 'cpu';
  let extra = [...(head.extraArgs || [])];
  if (mode === 'cpu') { const i = extra.indexOf('-ncmoe'); if (i >= 0) extra.splice(i, 2); }
  return { mode, gpuName: vk[2] ? vk[2].trim() : '',
    head: { ...head, server: ALT_SERVER, device: mode === 'cpu' ? 'none' : vk[1], gpuLayers: mode === 'cpu' ? '0' : head.gpuLayers, extraArgs: extra, agentNcmoe: mode === 'cpu' ? 0 : head.agentNcmoe } };
}

// 12-08 다른 모델 서버(llama-server)가 같이 떠 있으면 메모리를 나눠 써서 35B 가 못 올라온다. 우리 것 말고 몇 개가 어떤 크기로 떠 있는지 알려 준다(끄지는 않는다).
function otherServers() {
  try {
    const out = require('child_process').execFileSync('tasklist', ['/FI', 'IMAGENAME eq llama-server.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 4000, windowsHide: true });
    const mine = server && server.proc ? server.proc.pid : -1;
    return out.split(/\r?\n/).map((l) => [...l.matchAll(/"([^"]*)"/g)].map((m) => m[1])).filter((c) => c.length > 4 && Number(c[1]) !== mine).map((c) => ({ pid: Number(c[1]), gb: (parseInt(c[4].replace(/[^0-9]/g, ''), 10) || 0) / 1048576 }));
  } catch { return []; }
}
async function startModelServer(head, opts, fb, key) {
  if (gpuDevice === undefined) gpuDevice = await probeDevice();
  const args = ['-m', head.file, '--host', '127.0.0.1', '--port', String(PORT), '-c', String(opts.ctx || CTX),
    '-ngl', head.gpuLayers || 'all', '--fit', 'off', '--no-webui', '--reasoning', 'off'];
  // Per-head extra launch flags (e.g. Violet: MoE experts on CPU + draft model). Draft file missing -> drop draft flags.
  if (Array.isArray(head.extraArgs)) {
    const x = head.extraArgs, i = x.indexOf('-md');
    const draftOk = i < 0 || fs.existsSync(x[i + 1]);
    for (let k = 0; k < x.length; k++) {
      const flag = x[k], isDraftFlag = flag === '-md' || flag === '-ngld' || (i >= 0 && flag.startsWith('--spec'));
      if (!draftOk && isDraftFlag) { k++; continue; } // skip the flag and its value
      // 에이전트 모드: 전문가 CPU 층 수를 줄이고(속도, E21), 슬롯 1개(KV 재사용)
      if (opts.ncmoe && flag === '-ncmoe') { args.push(flag, String(opts.ncmoe)); k++; continue; }
      args.push(flag);
    }
    if (opts.ctx) args.push('-np', '1');
  }
  // 12-05 프로젝트 KV 저장 폴더(같은 프로젝트를 다시 열 때 긴 입력을 처음부터 읽지 않음)
  const KV_DIR = path.join(ROOT, 'cache', 'kv'); try { fs.mkdirSync(KV_DIR, { recursive: true }); pruneKv(KV_DIR); args.push('--slot-save-path', KV_DIR); } catch { /* no kv */ }
  if (head.lora && fs.existsSync(head.lora)) args.push('--lora', head.lora);
  if (head.device) args.push('--device', head.device); else if (gpuDevice) args.push('--device', gpuDevice);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const out = fs.openSync(path.join(LOG_DIR, 'llama-server.log'), 'a');
  let proc;
  try { proc = spawn(head.server || SERVER, args, { cwd: ROOT, stdio: ['ignore', out, out], windowsHide: true }); }
  finally { fs.closeSync(out); }
  server = { file: head.file, key, proc, ready: false, mode: fb.mode };
  log(`spawn ${head.id} ${args.join(' ')}`);
}

let pendingModel = null;
async function ensureModel(head, opts = {}) {
  const key = headKey(head, opts) + '|' + head.server + '|' + head.device;
  while (pendingModel) {
    const active = pendingModel;
    if (active.key === key) return active.promise;
    try { await active.promise; } catch { /* 다른 모델의 실패는 전파하지 않는다 */ }
  }
  const promise = loadModel(head, opts);
  pendingModel = { key, promise };
  try { return await promise; } finally { pendingModel = null; }
}

async function loadModel(head, opts, _tried = false) {
  const head0 = head;
  const fb = await deviceFallback(head); head = fb.head;
  if (fb.mode === 'cpu') opts = { ...opts, ncmoe: 0 };
  const key = headKey(head, opts) + '|' + fb.mode;
  const reuse = server && server.key === key && server.proc.exitCode === null;
  if (reuse && server.ready) {
    // 12-16 오래 쉬면 서버가 모델을 내려 메모리를 돌려준다(engines.js IDLE_SLEEP). 다음 요청이 깨우는 동안(약 25초) 멈춘 것처럼 보이지 않게 알린다.
    try { const pr = await (await fetch(`${BASE}/props`, { signal: AbortSignal.timeout(2000) })).json();
      if (pr.is_sleeping) { log('model asleep, waking'); send('status', { state: 'loading', head: head.uiId || head.id, text: '쉬던 모델을 깨우는 중…' }); }
    } catch { /* 확인 못 해도 요청은 그대로 보낸다 */ }
    return { swapped: false, seconds: 0 };
  }
  if (!fs.existsSync(head.file)) throw new Error(`모델 파일이 없습니다: ${head.file}`);
  const t0 = Date.now();
  // 장치 안내는 본문에 붙이지 않고 상태 칸 툴팁(note)으로만
  const fbNote = fb.mode === 'igpu' ? '내장 그래픽으로 실행' : fb.mode === 'cpu' ? 'CPU로 실행' : '';
  send('status', { state: 'loading', head: head.uiId || head.id, text: head.tier === '35B' ? '모델 불러오는 중…' : `${head.short} 불러오는 중…`, ...(fbNote ? { note: fbNote } : {}) });
  if (fb.mode !== 'gpu') log(`device fallback: ${fb.mode} ${fb.gpuName || ''}`);
  if (!reuse) {
    await killServer();
    await startModelServer(head, opts, fb, key);
  }
  const proc = server.proc;
  const deadline = Date.now() + 180000;
  for (;;) {
    if (server?.proc !== proc) throw Object.assign(new Error('중단'), { name: 'AbortError' });
    if (proc.exitCode !== null) { server = null;
      // 12-07 기록 끝부분을 보고 흔한 원인을 사람 말로: 그래픽카드가 안 보임(절전·Eco 모드·드라이버) / 메모리 부족
      let tail = ''; try { const f = path.join(LOG_DIR, 'llama-server.log'); const st = fs.statSync(f); const fd = fs.openSync(f, 'r'); const len = Math.min(st.size, 8000); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, st.size - len); fs.closeSync(fd); tail = b.toString('utf8'); } catch { /* 없음 */ }
      // 12-08 메모리 부족이거나 이유 모를 종료면 4초 뒤 한 번 더 시도한다(다른 서버가 막 닫히는 중일 수 있다). 그래도 안 되면 떠 있는 다른 서버를 알려 준다.
      const oom = /out of memory|failed to allocate|cudaMalloc failed/i.test(tail), noGpu = /no CUDA-capable device|invalid device: CUDA|failed to initialize CUDA/i.test(tail);
      if (!noGpu && !_tried) { log(`llama-server 종료(코드 ${proc.exitCode}), 4초 뒤 한 번 더 시도`); send('status', { state: 'loading', head: head.uiId || head.id, text: '모델을 다시 불러오는 중…' }); await sleep(4000); return loadModel(head0, opts, true); }
      const oth = otherServers(); const othNote = oth.length ? ` 지금 다른 모델 서버(llama-server)가 ${oth.length}개 더 떠 있습니다(${oth.map((o) => 'PID ' + o.pid + ' ' + o.gb.toFixed(1) + 'GB').join(', ')}). 필요 없다면 닫은 뒤 다시 시도해 주세요.` : '';
      if (/no CUDA-capable device|invalid device: CUDA|failed to initialize CUDA/i.test(tail)) throw new Error('그래픽카드(NVIDIA)를 찾지 못했습니다. 충전기를 연결하고, 노트북의 GPU 모드가 절전(Eco)이 아닌지 확인하거나 컴퓨터를 다시 시작해 주세요.');
      if (/out of memory|failed to allocate|cudaMalloc failed/i.test(tail)) throw new Error('그래픽카드 메모리가 부족해 모델을 올리지 못했습니다. 다른 큰 프로그램(게임·Unity 등)을 닫고 다시 시도해 주세요.' + othNote);
      throw new Error(`llama-server가 종료되었습니다 (코드 ${proc.exitCode}). logs/app/llama-server.log 확인.` + othNote); }
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok && server?.proc === proc && proc.exitCode === null) break;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) { await killServer(); throw new Error('모델 로딩 시간 초과'); }
    if (abortRequestedAt >= t0) { const ae = new Error('중단'); ae.name = 'AbortError'; throw ae; } // 불러오는 중에 중지를 누르면 기다리지 않고 멈춘다(서버는 계속 떠서 다음에 바로 쓴다)
    await sleep(300);
  }
  const seconds = (Date.now() - t0) / 1000;
  server.ready = true;
  log(`ready ${head.id} ${seconds.toFixed(2)}s`);
  send('status', { state: 'ready', head: head.uiId || head.id, text: `${head.short} 준비됨 (${seconds.toFixed(1)}초)`, seconds });
  return { swapped: true, seconds };
}


// Quartz (0.8B) stays loaded in its own small process, so routing never forces a model swap of the main server.
function ensureRouter(silent) {
  if (router && router.proc.exitCode !== null) { router = null; routerPromise = null; }
  if (!routerPromise) routerPromise = startRouter(silent).catch((e) => { routerPromise = null; router = null; throw e; });
  return routerPromise;
}

async function startRouter(silent) {
  const head = HEADS.quartz;
  if (!fs.existsSync(head.file)) throw new Error(`모델 파일이 없습니다: ${head.file}`);
  if (gpuDevice === undefined) gpuDevice = await probeDevice();
  const t0 = Date.now();
  if (!silent) send('status', { state: 'loading', head: 'quartz', text: 'Quartz 라우터 불러오는 중…' });
  // CPU only: the 8 GB GPU is already nearly full with the 9B head, and sharing it made generation crawl.
  const args = ['-m', head.file, '--host', '127.0.0.1', '--port', String(ROUTER_PORT), '-c', '2048',
    '-ngl', '0', '--device', 'none', '--no-webui', '--reasoning', 'off'];
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const out = fs.openSync(path.join(LOG_DIR, 'router.log'), 'a');
  const proc = spawn(SERVER, args, { cwd: ROOT, stdio: ['ignore', out, out], windowsHide: true });
  fs.closeSync(out);
  router = { proc };
  log(`spawn router ${args.join(' ')}`);
  const deadline = Date.now() + 120000;
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`라우터가 종료되었습니다 (코드 ${proc.exitCode}). logs/app/router.log 확인`);
    try { if ((await fetch(`${ROUTER_BASE}/health`)).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) { execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); throw new Error('라우터 로딩 시간 초과'); }
    await sleep(250);
  }
  log(`router ready ${((Date.now() - t0) / 1000).toFixed(2)}s`);
}

function killRouter() {
  if (router && router.proc.exitCode === null) execFile('taskkill', ['/pid', String(router.proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
  router = null; routerPromise = null;
}

async function classify(text, base = BASE) {
  const prompt = `Classify the user's request into exactly one word: unity (ONLY if the request explicitly asks about Unity, C# game scripting or a Unity project), unreal (ONLY if it explicitly asks about Unreal Engine / C++ game code), web (web development, documents, research, facts), chat (anything else: general questions, questions about the assistant, the app or its maker, small talk).\nRequest: ${text.slice(0, 600)}\nAnswer with one word only.`;
  const t0 = Date.now();
  const r = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false } }),
  });
  const j = await r.json();
  const word = String(j.choices?.[0]?.message?.content || '').toLowerCase();
  const label = ['unity', 'unreal', 'web', 'chat'].find((k) => word.includes(k)) || 'chat';
  return { label, seconds: (Date.now() - t0) / 1000, raw: word.trim() };
}

// 12-06 프로젝트 규칙 파일: 프로젝트 폴더의 POLYCHROME.md (없으면 AGENTS.md, CLAUDE.md). 대화와 에이전트 모두에 붙는다.
const RULE_FILES = ['POLYCHROME.md', 'AGENTS.md', 'CLAUDE.md'];
function rulesFor(folder) {
  if (!folder) return null;
  for (const n of RULE_FILES) { try { const t = fs.readFileSync(path.join(folder, n), 'utf8').trim(); if (t) return { name: n, text: t.slice(0, 4000) }; } catch { /* none */ } }
  return null;
}
// 12-06 @파일·파일 트리용 목록(프로젝트 폴더 안, 빌드 폴더 제외)
async function listProjectFiles(folder, max = 3000) {
  const out = [];
  const skip = new Set([...SKIP, 'Build', 'Builds', 'Binaries', 'Intermediate', 'Saved', 'DerivedDataCache']);
  async function visit(dir, prefix, depth) {
    if (depth > 8 || out.length >= max) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      const name = entry.name;
      if (skip.has(name) || name.startsWith('.') || name.endsWith('.meta')) continue;
      if (entry.isDirectory()) await visit(path.join(dir, name), prefix + name + '/', depth + 1);
      else out.push(prefix + name);
      if (out.length >= max) return;
    }
  }
  await visit(folder, '', 0);
  return out;
}
function insideFolder(folder, rel) { const f = path.resolve(folder, String(rel)); return f.startsWith(path.resolve(folder) + path.sep) ? f : null; }

function isUnrealProject(folder) {
  try { return !!folder && fs.readdirSync(folder).some((f) => /\.uproject$/i.test(f)); } catch { return false; }
}
function projectRoute(folder) {
  if (!folder) return null;
  if (isUnityProject(folder)) return { label: 'unity', seconds: 0, via: 'folder' };
  if (isUnrealProject(folder)) return { label: 'unreal', seconds: 0, via: 'folder' };
  return null;
}

const { keywordRoute, routeRule, PROJ_WORDS, IMAGE_ASK, IMG_EDIT_ASK, IMG_EDIT_LOOSE, IMG_EDIT_NOT } = require('./route'); // 12-07 규칙으로만 헤드를 고른다(route.js)

const SKIP = new Set(['node_modules', 'Library', 'Temp', 'Logs', 'obj', 'bin', '.git', '.venv', 'Packages', 'ProjectSettings', 'UserSettings']);
const EXT = new Set(['.cs', '.cpp', '.h', '.hpp', '.js', '.ts', '.html', '.css', '.json', '.md', '.py', '.txt']);

function walk(dir, depth, out, base) {
  if (depth > 4 || out.length >= 200) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, depth + 1, out, base);
    else if (EXT.has(path.extname(e.name).toLowerCase())) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
}

function folderContext(folder, userText, overview = false) {
  if (!folder || !fs.existsSync(folder)) return '';
  const files = [];
  walk(folder, 0, files, folder);
  const lower = userText.toLowerCase();
  const picked = files.filter((f) => {
    const b = path.basename(f).toLowerCase();
    const n = b.replace(/\.[^.]+$/, '');
    return lower.includes(b) || (n.length >= 4 && lower.includes(n));
  }).slice(0, 3);
  let ctx = `[프로젝트 폴더: ${path.basename(folder)}]\n파일 목록(일부):\n${files.slice(0, 60).join('\n')}\n`;
  for (const f of picked) {
    try {
      const body = fs.readFileSync(path.join(folder, f), 'utf8').slice(0, 5000);
      ctx += `\n--- ${f} ---\n${body}\n`;
    } catch { /* unreadable */ }
  }
  // 질문(설명) 모드: C# 스크립트마다 앞부분(선언·주석)을 조금씩 넣어 "무엇이 있고 각 스크립트가 뭘 하는지" 답할 수 있게 한다(읽기만, 총 6000자).
  if (overview) {
    let budget = 6000;
    const NL = String.fromCharCode(10);
    // 12-06: 씬 목록도 넣는다(무슨 게임인지 답하는 데 필요). .unity/.umap 은 walk 의 EXT 에 없어서 따로 찾는다.
    try {
      const scenes = []; const find = (d, depth) => { if (depth > 5 || scenes.length > 20) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (SKIP.has(e.name) || e.name.startsWith('.')) continue; const f = path.join(d, e.name); if (e.isDirectory()) find(f, depth + 1); else if (/\.(unity|umap)$/i.test(e.name)) scenes.push(path.relative(folder, f).split(path.sep).join('/')); } };
      find(folder, 0); if (scenes.length) ctx += NL + '씬/맵: ' + scenes.join(', ') + NL;
    } catch { /* ignore */ }
    for (const f of files.filter((x) => /\.cs$/i.test(x) && !/(^|[/\\])Editor[/\\]/.test(x) && !picked.includes(x)).slice(0, 14)) {
      try {
        const head = fs.readFileSync(path.join(folder, f), 'utf8').split(NL).slice(0, 28).join(NL).slice(0, 900);
        if (head.length > budget) break; budget -= head.length;
        ctx += NL + '--- ' + f + ' (앞부분) ---' + NL + head + NL;
      } catch { /* unreadable */ }
    }
  }
  return ctx;
}


// Thinking effort -> per-request thinking budget (verified on llama-server: enable_thinking + thinking_budget_tokens).
// 12-06 Qwen4 템플릿은 서버가 '생각 low' 로 떠 있을 때 enable_thinking=false 만 보내면 오류(Conflicting thinking settings)를 낸다. 둘을 맞춰 보낸다.
// 12-07 답에 섞이는 이모지(그림 기호) 제거. 한글·영문·코드 기호는 건드리지 않는다.
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu;
// 12-07 Qwen4 Q3 가 한국어에서 바이트 조각을 빼먹어 글자가 깨지는(스�립팅) 문제: 문법으로 '올바른 UTF-8'만 나오게 강제한다.
// 같은 문법으로 한자(CJK)와 이모지도 막는다. 실험: experiments/tts/gtest.js (깨짐·한자·이모지 0, 속도 거의 같음).
const CLEAN_GRAMMAR = String.raw`root ::= [^\x00\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u2600-\u27BF\U0001F000-\U0001FAFF]*`;
const stripEmoji = (t) => String(t || '').replace(EMOJI_RE, '');
const thinkKw = (head, think) => (head && Array.isArray(head.extraArgs) && head.extraArgs.includes('--reasoning-effort')
  ? { enable_thinking: !!think, reasoning_effort: think ? 'low' : 'off' } : { enable_thinking: !!think });
const EFFORT = { low: { think: false, budget: 0 }, medium: { think: true, budget: 500 }, high: { think: true, budget: 1500 } };

// Idle prefill: while the user is away, let the already-loaded model read the conversation so the next answer starts sooner.
// Never swaps models, never runs while a chat is in flight, and is cancelled the moment a real request starts.
let warmAborter = null;
async function warmContext({ headId, messages }) {
  if (busy || warmAborter) return { skipped: 'busy' };
  const head = HEADS[headId];
  if (!head || !head.file || !server || server.key !== headKey(head, optsFor(head)) || server.proc.exitCode !== null) return { skipped: 'model-not-loaded' };
  const msgs = [{ role: 'system', content: head.system || '' }, ...messages.map((m) => ({ role: m.role, content: m.content }))];
  warmAborter = new AbortController();
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: warmAborter.signal,
      body: JSON.stringify({ messages: msgs, max_tokens: 1, temperature: 0, chat_template_kwargs: thinkKw(head, false) }),
    });
    if (!r.ok) return { skipped: `http-${r.status}` }; // e.g. conversation longer than the context: CLM trims per request instead
    const j = await r.json();
    const out = { ok: true, tokens: j.timings?.prompt_n ?? null, cached: j.timings?.cache_n ?? null, seconds: (Date.now() - t0) / 1000 };
    log(`warm ${JSON.stringify(out)}`);
    return out;
  } catch (e) {
    return { skipped: e.name === 'AbortError' ? 'aborted' : e.message };
  } finally { warmAborter = null; }
}

// 승인 요청: 렌더러에 확인창을 띄우고 답을 기다린다(10분 안에 답이 없으면 거절).
const approvals = new Map(); let approvalSeq = 0;
// 12-07 에이전트에 줄 MCP 도구(켜진 서버가 없으면 null — 아무것도 띄우지 않음)
async function mcpForAgent() {
  try { const m = global.__mcpM && global.__mcpM(); if (!m || !m.list().servers.some((s) => s.enabled)) return null; const tools = await m.tools(); return tools.length ? { tools, call: (s, n, a) => m.call(s, n, a) } : null; } catch (e) { log(`mcp tools failed: ${e.message}`); return null; }
}
function askUserApproval(req) {
  if (process.env.POLY_E2E_APPROVE) return Promise.resolve(process.env.POLY_E2E_APPROVE === 'yes'); // E2E 시험 전용
  return new Promise((resolve) => {
    const id = ++approvalSeq; const t = setTimeout(() => { const f = approvals.get(id); if (f) f(false); }, 600000);
    const cancel = () => approvals.get(id)?.(false);
    req.signal?.addEventListener('abort',cancel,{once:true});
    approvals.set(id, (ok, choice) => { log('approval ' + req.op + ' ' + (ok ? 'allow' : 'deny') + (req.signal?.aborted ? ' (aborted)' : '') + ' · ' + String(req.title || '').slice(0, 40)); req.signal?.removeEventListener('abort',cancel); clearTimeout(t); approvals.delete(id); resolve(ok ? (Number.isInteger(choice) ? choice : true) : false); send('agent:approve-done', { id, ok: !!ok }); try { global.__remote && global.__remote.approvalDone(id); } catch { /* 없음 */ } });
    // 12-15 승인이 필요한데 창이 뒤에 있거나 최소화돼 있으면 알림을 띄우고, 누르면 앱이 앞으로 나온다
    try { if (win && !win.isDestroyed() && (!win.isFocused() || win.isMinimized())) { const { Notification } = require('electron'); if (Notification.isSupported()) { const nt = new Notification({ title: '승인이 필요해요', body: String(req.title || '작업 승인'), silent: false }); nt.on('click', () => { try { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } catch { /* 없음 */ } }); nt.show(); try { win.flashFrame(true); } catch { /* 없음 */ } } } } catch { /* 알림 실패는 무시 */ }
    const {signal, ...visible} = req;
    send('agent:approve', { id, ...visible, ...describeApproval(visible) });
  });
}
const SHIM_DLL = path.join(ROOT, 'experiments', 'round43', 'shim', 'bin_e19', 'Shim.dll');
const CHECK_DLL = path.join(__dirname, 'agent', 'unitycheck', 'bin', 'UnityCheck.dll');
const agentReady = (folder) => isUnityProject(folder) && (fs.existsSync(SHIM_DLL) || fs.existsSync(CHECK_DLL)) && !!HEADS.violet && fs.existsSync(HEADS.violet.file);
const agent = createAgent({
  base: BASE, shimDll: SHIM_DLL, checkDll: CHECK_DLL, log,
  askUser: (req) => askUserApproval(req),
  ensureModel: () => ensureModel(HEADS.violet, optsFor(HEADS.violet)),
  emit: (t) => send('delta', { text: t }),
  emitStep: (s) => send('agent:step', s.kind === 'usage' ? {...s, contextLimit:ctxFor(HEADS.violet)} : s),
  kbDoc: (q) => require('./kb/attach').docText(kbStore(), q), // 12-07 unity.doc 에 자료 창고 결과도
});

// 12-06 Cyan 이 작업 중 모르는 것(Unity API, 오류 메시지, 사실)을 Amber 에게 맡긴다. 같은 35B 서버에서 Amber 지시문 + 웹 도구로 답한다.
async function askAmber(question) {
  const q = String(question || '').slice(0, 600);
  if (!q.trim()) return '질문이 비어 있습니다.';
  send('status', { state: 'busy', head: 'amber', text: `Amber 가 찾는 중: ${q.slice(0, 40)}` });
  const r = await runAmber({ base: BASE, messages: [{ role: 'user', content: q }], system: AMBER_POLICY + '\n6. Cyan(Unity 에이전트)의 질문입니다. 코드에 바로 쓸 수 있게 핵심(정확한 이름·시그니처·주의점)만 5줄 안으로 답하세요.',
    webEnabled: true, maxCalls: 3, maxTokens: 700, signal: aborter && aborter.signal, kw: (t) => thinkKw(HEADS.amber, t) });
  const src = [...new Set(r.trace.flatMap((t) => (String(t.text || '').match(/주소: (\S+)/g) || []).map((x) => x.slice(4))))].slice(0, 3);
  return (r.text || '찾지 못했습니다.').slice(0, 2500) + (src.length ? `\n(출처: ${src.join(', ')})` : '');
}

// 12-07 오프라인 점검: 인터넷 없이 쓰는 데 필요한 것이 이 컴퓨터에 다 있는지 한 번에 본다
function offlineCheck(folder) {
  const items = [];
  const add = (group, name, ok, detail) => items.push({ group, name, ok: !!ok, detail: detail || '' });
  const size = (f) => { try { const b = fs.statSync(f).size; return b > 1e9 ? (b / 1e9).toFixed(1) + 'GB' : (b / 1e6).toFixed(0) + 'MB'; } catch { return ''; } };
  add('모델', '실행기 (llama-server)', fs.existsSync(SERVER), fs.existsSync(SERVER) ? '' : '없음');
  const seen = new Set();
  for (const h of Object.values(HEADS)) {
    if (!h.file || seen.has(h.file)) continue; seen.add(h.file);
    const ok = fs.existsSync(h.file); add('모델', `${h.short || h.id} 모델`, ok, ok ? `${path.basename(h.file)} · ${size(h.file)}` : `없음: ${path.basename(h.file)}`);
  }
  const mmAt = (HEADS.violet.extraArgs || []).indexOf('--mmproj'); // 12-17 지금 쓰는 엔진의 사진 부품
  const mm = mmAt >= 0 ? HEADS.violet.extraArgs[mmAt + 1] : path.join(ROOT, 'models', 'qwen38_22g', 'mmproj-F16.gguf');
  add('모델', '사진 보기 부품 (mmproj)', fs.existsSync(mm), fs.existsSync(mm) ? size(mm) : '없음 — 사진 질문을 못 받습니다');
  try { const stt = require('./stt').create({ root: ROOT }); add('음성', '받아쓰기 (whisper)', stt.ready(), stt.ready() ? '' : 'runtime_whisper 또는 models/whisper 없음'); } catch (e) { add('음성', '받아쓰기 (whisper)', false, e.message); }
  try { const tts = require('./tts').create({ root: ROOT }); add('음성', '목소리 (TTS)', tts.ready(), tts.ready() ? '' : '목소리 모델 없음'); } catch (e) { add('음성', '목소리 (TTS)', false, e.message); }
  add('Unity', '연결 패키지 (브리지)', fs.existsSync(BRIDGE_SRC), fs.existsSync(BRIDGE_SRC) ? '' : '없음');
  if (folder) {
    let d = null; try { d = require('./agent/service').docsDirFor ? require('./agent/service').docsDirFor(folder) : null; } catch { /* 없음 */ }
    add('Unity', 'Unity 문서 창고', !!d, d ? 'Unity 에디터에 들어 있는 API 문서' : '이 프로젝트의 Unity 에디터에서 문서를 찾지 못함');
  }
  const st = netguard.status();
  add('네트워크', st.mode === 'closed' ? '폐쇄망 모드' : '인터넷 허용 모드', st.mode === 'closed', st.mode === 'closed' ? `이번 실행: 바깥 연결 0건 · 막은 시도 ${st.blocked}건` : `이번 실행: 바깥 연결 ${st.external}건`);
  return { items, ok: items.every((x) => x.ok || x.group === 'Unity') };
}

// 12-07 휴대폰 폴더 고르기 도우미: 홈 폴더(예: C:\Users\이름) 안으로만 제한
const HOME_SKIP = /^(\.|\$|AppData$|node_modules$|NTUSER|ntuser)/i;
function homeAbs(rel) {
  const home = require('os').homedir(); const abs = path.resolve(home, String(rel || '').replace(/^[\/]+/, ''));
  const r = path.relative(home, abs); return r.startsWith('..') || path.isAbsolute(r) ? null : abs;
}
function listHomeDirs(rel) {
  const home = require('os').homedir(); const abs = homeAbs(rel); if (!abs) return { error: '홈 폴더 밖은 볼 수 없습니다' };
  const here = path.relative(home, abs).split(path.sep).filter(Boolean);
  const dirs = fs.readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory() && !HOME_SKIP.test(e.name)).map((e) => e.name).sort((a, b) => a.localeCompare(b, 'ko')).slice(0, 300);
  return { rel: here.join('/'), name: here.length ? here[here.length - 1] : '내 폴더', parent: here.length ? here.slice(0, -1).join('/') : null, dirs: dirs.map((n) => ({ name: n, rel: [...here, n].join('/') })), isProject: false };
}
let kbStore = () => null; // 12-07 app.whenReady 에서 채움(자료 창고)
// 12-08 Jade 저장소(할 일·메모·설정): 사용자 데이터 폴더 안 jade/jade.json. 처음 쓸 때 만든다
let _jade = null; const jadeCtx = {}, jadeCtxTmp = {};
// 시크릿 대화는 파일에 아무것도 남기지 않는 빈 임시 저장소를 쓴다(앱을 끄면 사라짐, 실제 기록도 보이지 않음)
let _jadeTmp = null; const jadeStoreFor = (incog) => incog ? (_jadeTmp || (_jadeTmp = require('./jade/store').create({ dir: '', memory: true }))) : jadeStore();
const jadeStore = () => _jade || (_jade = require('./jade/store').create({ dir: path.join(app.getPath('userData'), 'jade') }));
// 12-08 Jade 5단계: 구글 캘린더·Gmail. 폐쇄망 모드·시크릿 대화에서는 꺼짐. 로그인은 사용자가 브라우저에서 직접, 토큰은 OS 보호(safeStorage)로 암호화 저장
let _jgoogle = null;
const jadeGoogle = () => _jgoogle || (_jgoogle = require('./jade/google').create({
  dir: path.join(app.getPath('userData'), 'jade'),
  openUrl: (u) => { try { if (/^https:\/\/accounts\.google\.com\//.test(u)) shell.openExternal(u); } catch (e) { log('google open: ' + e.message); } },
  enc: (t) => { try { const { safeStorage } = require('electron'); if (safeStorage.isEncryptionAvailable()) return 'os:' + safeStorage.encryptString(String(t)).toString('base64'); } catch { /* 아래 평문 */ } return 'plain:' + t; },
  dec: (t) => { t = String(t); if (t.startsWith('os:')) { const { safeStorage } = require('electron'); return safeStorage.decryptString(Buffer.from(t.slice(3), 'base64')); } return t.replace(/^plain:/, ''); } }));
const googleAllowed = (incog) => !incog && netguard.mode() !== 'closed';
function jadeNotify(text) { try { if (petRef && petRef.isOpen()) petRef.forward('nudge', { text, kind: 'google' }); } catch { /* 펫 없음 */ } log('jade notify: ' + text.slice(0, 60)); }
let petRef = null;
// 메일 답장 초안: 35B 로 한 번 쓴다(받은 메일 본문은 이 컴퓨터 안 모델에게만 전달)
async function draftReply({ mail, body, hint, tone }) {
  try {
    await ensureModel(HEADS.jade, optsFor(HEADS.jade));
    const prompt = `아래 받은 메일에 대한 답장 본문만 한국어로 써라. 인사말·본문·맺음말, 정중하고 간결하게(말투: ${tone || '공손'}). 메일에 없는 사실(날짜·금액·약속)은 지어내지 말고 모르면 "확인 후 알려드리겠습니다"라고 써라. 설명이나 따옴표 없이 답장 글만.
${hint ? '사용자가 담으라고 한 내용: ' + hint + '\n' : ''}[받은 메일]
보낸 사람: ${mail.from}
제목: ${mail.subject}
${String(body || mail.snippet || '').slice(0, 3000)}`;
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 500, temperature: 0.3, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    const j = await r.json(); return String(j.choices?.[0]?.message?.content || '').trim();
  } catch (e) { log('draftReply: ' + e.message); return ''; }
}
// 12-08 Jade 6단계: 문서 초안(35B)·자료 팩 만들기. 파일은 사용자가 승인한 뒤에만 쓴다(work.js)
async function draftDoc({ topic, kind }) {
  try {
    await ensureModel(HEADS.jade, optsFor(HEADS.jade));
    const prompt = `"${topic}" 주제로 ${kind} 초안을 한국어 마크다운으로 써라. 제목은 쓰지 말고(앱이 붙임) 소제목(##)과 항목 위주로 간결하게. 구체적인 날짜·금액·이름·수치처럼 내가 모르는 사실은 지어내지 말고 [확인 필요]로 표시해라. 설명 없이 문서 내용만.`;
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 900, temperature: 0.4, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    const j = await r.json(); return String(j.choices?.[0]?.message?.content || '').trim();
  } catch (e) { log('draftDoc: ' + e.message); return ''; }
}
async function jadeMakePack(root) {
  const name = path.basename(root) || '내 자료';
  const id = 'my-' + (name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || require('crypto').createHash('sha1').update(root).digest('hex').slice(0, 8));
  if (!global.__kbBuild) return { error: '자료 창고를 아직 쓸 수 없어요' };
  const r = await global.__kbBuild(id, (dir) => require('./kb/build').buildFolder(dir, root, id, name, '개발/내 자료'));
  if (r && r.error) return { error: r.error };
  const p = (() => { try { return kbStore().list().find((x) => x.id === id); } catch { return null; } })();
  return { name: p ? p.name : name, docs: p && p.docs != null ? p.docs : (p && p.count != null ? p.count : null) };
}
// 12-08 Jade 7단계: 회의 녹음 요약(whisper -> 35B), 화면 이해(사용자가 부를 때만 한 장 캡처해 이 컴퓨터 안 모델에게)
let meetingLast = null; let mSess = null; // 마지막 녹음({text,file}) / 진행 중 녹음의 받아쓰기 상태
// 12-09 정해진 문장이 아니어도 녹음 명령을 알아듣게: 규칙(정규식)이 못 잡은 "녹음" 관련 말만 모델에게 한 번 물어 어떤 동작인지 고른다.
// 직전 대화도 같이 보여 줘서 "응"·"그래" 같은 짧은 대답도 이해한다. 모델이 못 정하면 평소처럼 대화로 넘어간다.
// 12-09 Jade 해석기: 규칙(정규식)이 먼저 가로채면 질문까지 명령으로 오해한다 -> 모델이 먼저 읽고, 앱이 가진 명령 중 하나로 바꾸거나(실행은 기존 코드가 안전하게) "명령 아님"이면 대화로 넘긴다.
// 반환: 문자열(실행할 명령) / null(명령 아님 -> 모델 대화) / undefined(해석 실패 -> 예전 규칙으로)
async function jadeRoute(user, prevAssistant, prevUser, st) {
  try {
    const t0 = Date.now();
    await ensureModel(HEADS.jade, optsFor(HEADS.jade));
    st = st || {};
    // 앞부분(고정)은 매번 같아야 llama-server 가 계산해 둔 앞부분을 재사용한다(빨라짐). 상태·대화는 맨 뒤.
    const prompt = '너는 비서 앱 Jade 의 해석기다. 사용자의 마지막 말을 읽고 JSON 한 줄만 출력해라: {"cmd":"...또는 null","to":"none|web_search|webdev|unity|unreal|screen|image"}\n'
      + 'cmd: 앱 기능을 "지금 실행해 달라는 요청"이면 아래 [명령 목록]의 알맞은 한 줄로 바꾼다. 질문·설명 요청·잡담·그 밖의 말이면 null.\n'
      + 'to: cmd 가 null 일 때, 이 질문에 누가 답해야 하는지. web_search=오늘 날씨·뉴스·가격·스포츠·최신 정보·"검색해줘"처럼 인터넷에서 찾아야 하는 것, 그리고 역사·전쟁·과학·인물·영화·제품·장소·사건·수치 같은 구체적인 사실을 묻거나 "~라고 아는데 맞아?"처럼 사실 여부를 확인하려는 질문(틀리면 곤란하니 네가 알 것 같아도 검색으로 확인하게 한다. 개념 설명·번역·코딩·상담·잡담은 제외)("이 영화 정보 알려줘", "찾아서 알려줘봐", "인터넷에서 찾을 수 있잖아", "왜 몰라?" 같은 따지는 말 포함 — 앞 대화에서 말한 대상을 찾아 달라는 뜻이면 web_search) / webdev=HTML·CSS·JS·웹페이지 만들기·고치기 / unity=Unity·C# 게임 스크립트 / unreal=Unreal·블루프린트 / screen=사용자의 지금 화면에 보이는 것을 직접 봐야 답할 수 있는 요청("지금 내가 보고 있는 페이지가 뭐야", "이 화면 설명해줘", "이 에러 뭐야", "화면에 뭐 있어", "이거 번역해줘"처럼 이것이 화면을 가리킬 때). "너 내 화면 볼 수 있잖아?"처럼 화면을 볼 수 있느냐고 묻거나 따지는 말도 screen(말로만 답하지 말고 바로 보고 답하게) / image=그림·이미지·일러스트·아이콘·로고를 새로 그려/만들어 달라는 요청("고양이 그려줘", "로고 만들어줘", "아까 그림 더 밝게 다시 그려줘"; 이미 있는 사진을 보라는 말·코딩·문서 만들기는 제외) / none=그 밖의 모든 대화(일반 지식·번역·상담·잡담 포함). cmd 가 있으면 to 는 none.\n\n'
      + '[명령 목록] (<…>는 사용자 말에서 그대로 옮긴다. 날짜·시간·이름·번호를 바꾸거나 지어내지 마라)\n'
      + '- 할 일 추가: "<내용> 할 일에 추가해 줘" / 보기: "할 일 보여 줘", "오늘 할 일 보여줘", "내일 일정 보여줘" / 완료: "<번호>번 끝냈어", "<제목> 완료" / 고치기: "<제목> <새 날짜·시간>으로 바꿔줘"("그거" 같은 말은 직전 대화를 보고 제목으로 바꿔 쓴다), "<제목> 제목을 <새 제목>으로 바꿔줘" / 삭제: "<번호>번 삭제", "<제목> 할 일에서 지워줘"(할 일 삭제는 항상 "할 일에서"를 붙인다) / 메모 삭제: "<단어> 메모 지워줘"(앱 상태의 할 일·메모 목록을 보고 어느 쪽인지 정한다)\n'
      + '- 메모 저장: "메모: <내용>" / 찾기: "메모에서 <단어> 찾아줘" / 목록: "메모 보여줘"\n'
      + '- "오늘 요약해 줘", "하루의 지도", "방금 거 취소"(되돌려줘·취소해줘도 이것), "최근 한 일 보여줘", "프라이버시 장부 보여줘", "별명 지워줘"\n'
      + '- 사람: "<이름> 카드 만들어 줘", "<이름> 카드 보여줘", "<이름>한테 <내용>기로 했어", "<이름>한테는 존댓말 써"\n'
      + '- 일정: "일정 카드"(일정 화면 열기), "일정 가져오기", "가져온 일정 지워줘"\n'
      + '- 파일: "<폴더> 폴더 정리해줘", "<제목> 보고서 만들어서 저장해줘"\n'
      + '- 설정: "별명 <이름>", "말투 사무적으로 해줘" / "말투 친근하게 해줘" / "말투 짧게 해줘", "기분 기록 켜줘|꺼줘|보여줘", "먼저 챙기기 켜줘|꺼줘"\n'
      + '- 녹음: "녹음 시작"(소리만 파일로), "회의 녹음 시작"(받아쓰기+요약), 몰래·조용히·시크릿이면 "조용히 녹음 시작"/"조용히 회의 녹음 시작", "녹음 끝", "녹음 일시정지", "녹음 계속", "녹음 중이야?", "방금 녹음 요약해줘", "지금까지 요약해줘", "방금 녹음 삭제해줘"(파일 삭제 요청), "방금 녹음 열어줘"(파일을 열어 들을 수 있게·재생), "녹음 폴더 열어줘". 녹음 중에 "종료해줘·그만·끝"은 앱 종료가 아니라 "녹음 끝"\n'
      + '- 구글 캘린더·Gmail 관련 요청은 사용자 말을 그대로 cmd 로 쓴다\n'
      + '직전에 비서가 "…할까요?" 하고 물었고 사용자가 응·네·그래·아니요 라고 했으면 그 말을 그대로 cmd 로 쓴다.\n'
      + '실행 요청이 아니면 cmd 는 반드시 null: 예) "조용한 녹음할 때 주의할 게 있어?", "할 일 관리 어떻게 해?", "녹음기 추천해줘", "치과 갈 때 뭐 챙겨?", 코딩·번역·상식 질문. 사용자가 분명히 시키지 않았으면 할 일·메모를 만들지 마라.\n'
      + '예: "치과 예약 잡아놔 모레 오후 2시"={"cmd":"모레 오후 2시 치과 예약 할 일에 추가해 줘","to":"none"}(새 약속·예약을 잡으라는 말은 바꾸기가 아니라 추가), "오늘 서울 날씨 어때"={"cmd":null,"to":"web_search"}, "내일 치과 할 일에 넣어줘"={"cmd":"내일 치과 할 일에 추가해 줘","to":"none"}, "recite 뜻이 뭐야"={"cmd":null,"to":"none"}, "HTML로 버튼 만들어줘"={"cmd":null,"to":"webdev"}\n\n'
      + '[지금 할 일] ' + ((st.todos || []).join(' / ') || '없음') + '\n[지금 메모] ' + ((st.memos || []).join(' / ') || '없음') + '\n'
      + '앱 상태: 녹음 ' + (st.on ? (st.paused ? '일시정지 중' : '하는 중') : '안 하는 중') + ', 방금 끝낸 녹음 파일 ' + (st.hasLast ? '있음' : '없음') + '\n'
      + (prevUser ? '[직전 사용자 말] ' + prevUser.slice(0, 120) + '\n' : '') + (prevAssistant ? '[직전 비서 답] ' + prevAssistant.slice(0, 200) + '\n' : '') + '[마지막 사용자 말] ' + user.slice(0, 200);
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 90, temperature: 0, cache_prompt: true, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }), signal: aborter ? aborter.signal : undefined });
    const j = await r.json(); const t = String(j.choices?.[0]?.message?.content || ''); const mm = /\{[\s\S]*\}/.exec(t); if (!mm) return undefined;
    const o = JSON.parse(mm[0]); const c = o.cmd; const s = (c == null || c === 'null' || c === false) ? '' : String(c).trim();
    const to = ['web_search', 'webdev', 'unity', 'unreal', 'screen', 'image'].includes(o.to) && !s ? o.to : 'none';
    log('jadeRoute ' + (Date.now() - t0) + 'ms');
    return { cmd: s ? s.slice(0, 300) : null, to };
  } catch (e) { if (e.name === 'AbortError') throw e; log('jadeRoute: ' + e.message); return undefined; }
}
async function summarizeMeeting(tx) {
  try {
    await ensureModel(HEADS.jade, optsFor(HEADS.jade));
    const ask = async (prompt, max) => { const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: max, temperature: 0.2, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); const j = await r.json(); return String(j.choices?.[0]?.message?.content || '').trim(); };
    const RULES = '규칙: 받아쓴 글에 나온 내용만 쓴다. 담당자·기한·숫자는 말에 나왔을 때만 적고 없으면 [확인 필요]. 받아쓰기가 틀렸을 수 있으니 의심스러운 이름·숫자는 [확인 필요]. 지어내지 않는다.';
    let text = tx; const parts = []; for (let i = 0; i < text.length; i += 5000) parts.push(text.slice(i, i + 5000));
    if (parts.length > 1) { const notes = []; for (const p of parts) notes.push(await ask('아래는 회의 녹음을 받아쓴 글의 일부다. 핵심 내용·결정·할 일(누가 무엇을 언제까지)을 빠짐없이 짧은 항목으로 정리해라. ' + RULES + '\n\n' + p, 500)); text = notes.join('\n'); }
    return await ask('아래는 회의·통화 녹음을 받아쓴 글(또는 그 정리)이다. 한국어로 아래 형식 그대로 써라.\n## 요약\n- (3~6줄)\n## 결정\n- (없으면 "없음")\n## 할 일\n- 담당: 할 일 (기한) — 항목마다 한 줄, 없으면 "없음"\n## 확인 필요\n- (불확실한 것)\n' + RULES + '\n\n' + text.slice(0, 12000), 700);
  } catch (e) { log('summarizeMeeting: ' + e.message); return ''; }
}
const jadeMeeting = {
  // 렌더러가 녹음기를 가진다. 여기서는 부르기만 한다.
  _js: async (code) => { if (!win || win.isDestroyed()) return { error: '앱 창이 없어요' }; try { return await win.webContents.executeJavaScript(code); } catch (e) { return { error: String(e.message || e).slice(0, 120) }; } },
  start: (o) => jadeMeeting._js('window.PolyApp.meetingStart(' + JSON.stringify(o || {}) + ')'),
  stop: () => jadeMeeting._js('window.PolyApp.meetingStop()'),
  pause: () => jadeMeeting._js('window.PolyApp.meetingPause()'), resume: () => jadeMeeting._js('window.PolyApp.meetingResume()'),
  setLevel: (lv) => jadeMeeting._js('window.PolyApp.meetingLevel(' + JSON.stringify(lv) + ')'), setKeep: (k) => jadeMeeting._js('window.PolyApp.meetingKeep(' + (k ? 'true' : 'false') + ')'),
  partial: () => jadeMeeting._js('window.PolyApp.meetingFlush()'),
  status: () => jadeMeeting._js('window.PolyApp.meetingStatus()'), setSecret: (v) => jadeMeeting._js('window.PolyApp.meetingSecret(' + (v ? 'true' : 'false') + ')'),
  latest: () => meetingLast || (() => { try { const dir = path.join(app.getPath('documents'), 'Jade', '회의녹음'); const l = fs.readdirSync(dir).filter((x) => /.wav$/i.test(x)).map((x) => ({ x, t: fs.statSync(path.join(dir, x)).mtimeMs })).sort((p, q) => q.t - p.t)[0]; return l && Date.now() - l.t < 24 * 3600 * 1000 ? { text: null, file: path.join(dir, l.x) } : null; } catch { return null; } })(), // 앱을 다시 켠 뒤에도 최근 24시간 안의 마지막 녹음 파일을 찾는다
  cleanup: () => {},
  open: async (f) => { try { const e = await require('electron').shell.openPath(f); return e ? { error: String(e).slice(0, 100) } : { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } },
  openFolder: async () => { try { const dir = path.join(app.getPath('documents'), 'Jade', '회의녹음'); fs.mkdirSync(dir, { recursive: true }); const e = await require('electron').shell.openPath(dir); return e ? { error: String(e).slice(0, 100) } : { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } },
  trash: async (f) => { try { await require('electron').shell.trashItem(f); return { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } },
  transcribe: async (f) => (global.__stt ? global.__stt.transcribeFile(f) : { error: '받아쓰기를 아직 쓸 수 없어요' }),
  summarize: summarizeMeeting,
};
const SCREEN_Q = /^(?:지금\s*)?(?:내\s*)?(?:화면|스크린샷?|모니터)(?:을|를|좀)?\s*(?:좀\s*)?(?:봐|보고|읽어|설명|분석|요약|확인)/;
const STREAM_SCREEN_Q = /^(?:지금\s*)?(?:내\s*)?화면\s*변화(?:를)?\s*(?:연속|실시간|계속)\s*(?:분석|확인|보여|알려|봐)(?:해|해줘|해 줘|해주세요|줘|주세요)?[.!?\s]*$/;
async function captureScreenForJade(raw = false, streaming = false) {
  try {
    const { desktopCapturer, screen } = require('electron'); const d = screen.getPrimaryDisplay();
    // 앱 창은 건드리지 않는다(내리거나 앞으로 올리면 포커스가 옮겨져 Orb 대화창이 꺼진다). Orb 창(대화창)만 잠깐 투명하게 해서 화면에 안 찍히게 한다
    const pg = global.__pet; if (!streaming && pg && pg.hideForShot) { pg.hideForShot(true); await sleep(250); }
    let src; try { const l = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.min(1920, d.size.width), height: Math.min(1200, d.size.height) } }); src = l.find((x) => String(x.display_id) === String(d.id)) || l[0]; } catch (e2) { log("capture sources: " + e2.message); }
    if (!src || src.thumbnail.isEmpty()) return null;
    if (raw) return src.thumbnail;
    return 'data:image/jpeg;base64,' + src.thumbnail.toJPEG(78).toString('base64');
  } catch (e) { log('capture screen: ' + e.message); return null; } finally { try { if (!streaming) global.__pet?.hideForShot?.(false); } catch { /* 무시 */ } }
}
// 12-12 영상·사진을 보고 고쳐 달라는 요청: 수정 에이전트 루프는 사진을 못 받으므로, 먼저 35B(사진 보기 부품)가 장면을 글로 적은 '관찰 메모'를 만들어 요청에 붙여 넘긴다.
// 보이는 것만 시각과 함께 적게 해서(추측·창작 금지) 에이전트가 근거로 쓰게 한다. 틀릴 수 있다고 메모에 밝힌다.
async function observeImages(imgs, request, signal) {
  const list = imgs.map((x, i) => (i + 1) + '. ' + String(x.name || '사진').slice(0, 80)).join('\n');
  const content = [{ type: 'text', text: '사용자가 고쳐 달라고 한 요청: "' + String(request).slice(0, 600) + '"\n\n아래 사진은 사용자가 보여 준 화면 또는 영상 장면이다(영상이면 시간순, 이름 끝의 괄호가 그 장면의 시각이다):\n' + list + '\n\n각 장면마다 눈에 보이는 것만 적어라. 형식: "장면 번호 (시각): 보이는 물체·화면 요소·글자(보이는 그대로), 앞 장면과 달라진 점, 어색하거나 잘못돼 보이는 점(겹침·잘림·위치·색·움직이지 않음·갑자기 사라짐 등)". 마지막 줄에 "요청과 관련된 관찰 요약:"으로 3줄 안에 정리해라. 보이지 않는 것은 추측하지 말고, 장면 사이에 일어난 일은 모른다고 적어라. 한국어로 900자 안쪽.' }, ...imgs.map((x) => ({ type: 'image_url', image_url: { url: x.url } }))];
  const res = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ messages: [{ role: 'system', content: '너는 화면과 영상 장면을 보고 사실만 적는 관찰자다. 한국어만 쓰고 영어를 섞지 마라. 코드는 쓰지 마라.' }, { role: 'user', content }], temperature: 0.2, max_tokens: 1400, chat_template_kwargs: thinkKw(HEADS.violet, false) }) });
  if (!res.ok) throw new Error('관찰 실패 ' + res.status);
  const j = await res.json(); const t = stripEmoji(String(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '').trim());
  if (!t) throw new Error('관찰 결과가 비어 있음');
  return '\n\n[첨부한 영상·사진을 모델이 먼저 보고 적은 관찰 메모 — 사용자가 직접 쓴 글이 아니고 틀릴 수 있다. 메모와 코드가 다르면 코드를 직접 확인해라]\n' + t;
}

// 12-12 이미지 만들기(Magenta, id iris): 35B 가 그릴 내용을 영어 프롬프트로 다듬고(웹이 켜져 있고 폐쇄망이 아니면 대상의 생김새를 찾아 본다),
// 8GB 그래픽카드에서 35B 와 FLUX 가 같이 못 올라가므로 35B 를 내린 뒤 FLUX.1 schnell 로 그린다. 다음 질문 때 35B 는 앱이 알아서 다시 불러온다.
const IMG_WRITER = '너는 이미지 생성 모델(FLUX)에 줄 영어 프롬프트를 쓰는 작가다. 사용자의 요청(과 앞 대화)을 읽고 그릴 그림을 구체적으로 정해라: 주제, 모습, 구도, 배경, 조명, 스타일, 색감. 요청에 없는 큰 요소를 지어내지 마라. 사용자가 "아까 그거 더 밝게"처럼 앞 그림을 고치라고 하면 앞 대화에 적힌 영어 요청문을 바탕으로 바꿔라. 글자(문구)를 그림 속에 넣는 것은 피하고, 꼭 필요하면 짧은 영어 단어만. 일반 사진은 피사체와 바닥과 배경이 자연스럽게 이어지는 하나의 장면으로 구성해라. 피사체가 하나여도 흰 바닥이나 흰 배경을 임의로 추가하지 마라. 배경 제거 처리는 앱이 담당하므로 투명 요청일 때는 피사체만 묘사하고 배경과 바닥은 묘사하지 마라. 정확히 아래 세 줄 형식으로만 출력해라(다른 말 금지):\nSIZE: square 또는 wide 또는 tall(가로로 넓은 풍경·배너면 wide, 세로 포스터·폰 배경이면 tall, 그 밖에는 square)\nPROMPT: <영어 프롬프트 한 문단>\nSAY: <사용자에게 보여 줄, 무엇을 그렸는지 한국어 한 문장>';
// 12-12 부분 편집: 그림 전체를 모델에 맡기면 다른 곳이 바뀌거나 엉뚱한 물건이 바뀌므로, 대상 위치(상자)만 잘라 고치고 그 상자 안에만 도로 붙인다(상자 밖은 원본 그대로).
function prepSource(url) {
  const { nativeImage } = require('electron'); const m = /^data:image\/\w+;base64,(.+)$/.exec(url || ''); if (!m) return null;
  const ni = nativeImage.createFromBuffer(Buffer.from(m[1], 'base64')); const s0 = ni.getSize(); if (!s0.width || !s0.height) return null;
  const k = Math.sqrt(768 * 768 / (s0.width * s0.height)); const w = Math.max(256, Math.min(1024, Math.round(s0.width * k / 64) * 64)), h = Math.max(256, Math.min(1024, Math.round(s0.height * k / 64) * 64));
  return { ni: ni.resize({ width: w, height: h }), w, h };
}
function planRegion(url, bb) {
  const src = prepSource(url); if (!src) return null; const { w, h } = src; const n = (v) => Math.max(0, Math.min(1000, Number(v)));
  const x1 = n(bb.x1) / 1000 * w, y1 = n(bb.y1) / 1000 * h, x2 = n(bb.x2) / 1000 * w, y2 = n(bb.y2) / 1000 * h;
  const bw = x2 - x1, bh = y2 - y1; if (!(bw > 8 && bh > 8) || bw * bh < w * h * 0.004 || bw * bh > w * h * 0.6) return null;
  const px = Math.max(48, bw * 0.5), py = Math.max(48, bh * 0.5);
  let cx1 = Math.max(0, Math.floor(x1 - px)), cy1 = Math.max(0, Math.floor(y1 - py)), cx2 = Math.min(w, Math.ceil(x2 + px)), cy2 = Math.min(h, Math.ceil(y2 + py));
  const grow = (a, b, max, minLen) => { const len = b - a; if (len >= minLen) return [a, b]; const c = (a + b) / 2; a = Math.max(0, Math.round(c - minLen / 2)); b = Math.min(max, a + minLen); a = Math.max(0, b - minLen); return [a, b]; };
  [cx1, cx2] = grow(cx1, cx2, w, 256); [cy1, cy2] = grow(cy1, cy2, h, 256);
  const cw = cx2 - cx1, ch = cy2 - cy1; const k = Math.max(384, Number(process.env.POLY_REGION_SIDE) || 512) / Math.max(cw, ch);
  const ow = Math.max(256, Math.round(cw * k / 64) * 64), oh = Math.max(256, Math.round(ch * k / 64) * 64);
  const mx = Math.max(10, bw * 0.08), my = Math.max(10, bh * 0.08);
  const T = { x1: Math.max(cx1, Math.floor(x1 - mx)), y1: Math.max(cy1, Math.floor(y1 - my)), x2: Math.min(cx2, Math.ceil(x2 + mx)), y2: Math.min(cy2, Math.ceil(y2 + my)) };
  const crop = src.ni.crop({ x: cx1, y: cy1, width: cw, height: ch }).resize({ width: ow, height: oh });
  return { src, crop, cropUrl: 'data:image/png;base64,' + crop.toPNG().toString('base64'), c: { x1: cx1, y1: cy1, w: cw, h: ch }, T, ow, oh };
}
function compositeRegion(region, editedFile) {
  const { nativeImage } = require('electron'); const { src, c, T } = region; const w = src.w;
  const ed = nativeImage.createFromPath(editedFile).resize({ width: c.w, height: c.h });
  const base = Buffer.from(src.ni.toBitmap()), eb = Buffer.from(ed.toBitmap()); const F = 12;
  for (let y = T.y1; y < T.y2; y++) for (let x = T.x1; x < T.x2; x++) {
    const d = Math.min(x - T.x1, T.x2 - 1 - x, y - T.y1, T.y2 - 1 - y); const a = Math.max(0, Math.min(1, (d + 1) / F));
    const bi = (y * w + x) * 4, ei = ((y - c.y1) * c.w + (x - c.x1)) * 4;
    for (let k = 0; k < 3; k++) base[bi + k] = Math.round(base[bi + k] * (1 - a) + eb[ei + k] * a);
  }
  return nativeImage.createFromBitmap(base, { width: w, height: src.h }).toPNG();
}
// 12-13 여러 장 요청 전용 작가: 대상 묘사 1개 + 장마다 자세 1개만 받는다(앱이 장마다 프롬프트를 조립). 한 그림에 여러 개를 늘어놓는 시트가 나오지 않게 한다.
const multiWriter = (n) => '너는 이미지 생성 모델(FLUX)에 줄 영어 묘사를 쓰는 작가다. 사용자가 같은 대상을 ' + n + '장의 서로 다른 그림으로 각각 따로 그려 달라고 했다. 한 그림에는 대상이 정확히 하나만 나온다(여러 개를 나란히 놓은 시트·프레임 모음·콜라주를 그리라는 뜻이 아니다). 아래 형식으로만 출력해라(다른 말 금지):\nSIZE: square\nSUBJECT: <영어. 대상 하나의 생김새·화풍·색·배경 문구만. 사용자가 게임 스프라이트·캐릭터·아이콘을 말했으면 "isolated single subject centered, floating on plain solid pure white background, no ground, no floor, no cast shadow, no text" 로 끝낸다. 자세·동작·"frame"·"sheet"·"multiple" 이라는 말은 쓰지 마라>\n' + Array.from({ length: n }, (_, k) => 'POSE: <영어. ' + (k + 1) + '번째 그림에서 대상이 취하는 자세·동작만 구체적으로(예: left leg far forward, right arm back, body leaning forward). 다른 장과 눈에 띄게 달라야 한다>').join('\n') + '\nSAY: <사용자에게 보여 줄 한국어 한 문장: 무엇을 몇 장 그렸는지>';
let pendingEdit = null; // 편집 되묻기 대기: { url, req, q, at }
// 12-12 그림 편집용 작가: 요청한 변화만 영어 지시문으로. 나머지는 그대로 두라고 못 박는다.
const KONTEXT_WRITER = '너는 그림 편집 모델(FLUX Kontext)에 줄 영어 편집 지시문을 쓰는 작가다. 첨부된 그림을 직접 보고, 사용자가 바꿔 달라고 한 것만 영어 한두 문장으로 정확히 지시해라(예: "Change the red car to blue.", "Make the whole image a watercolor painting."). 대상은 그림에서 보이는 위치·모양으로 영어로 정확히 가리켜라(예: "the spoon on the left, the one closer to the top of the picture"). 사용자가 되물음에 답한 위치는 반드시 그대로 반영하고, 대상이 아닌 물건(예: 컵)의 이름은 지시문에 쓰지 마라. 바꿔 달라고 하지 않은 것은 절대 건드리지 말고, 지시문 끝에 "Keep everything else exactly the same: the composition, objects, colors, lighting and details." 를 붙여라(스타일 전체 변경이면 "Keep the same composition and objects."). 사용자가 "은은하게·살짝·조금만"처럼 약하게 바꾸라고 해도 지시문은 평소처럼 쓰고 약하게 만드는 일은 앱이 따로 처리하니 신경 쓰지 마라. 요청한 대상이 그림 속에 없거나, 같은 종류가 여러 개라 어느 것인지 정할 수 없거나, 무엇을 어떻게 바꾸라는 건지 모호하면 그림을 고치지 말고 되물어라: 그림에서 실제로 보이는 후보를 짧게 나열해 어느 것인지 묻는 한국어 한두 문장. 분명하면 되묻지 마라. 되물을 때는 정확히 한 줄 "ASK: <한국어 질문>" 만 출력하고, 아니면 정확히 아래 두 줄 형식으로만 출력해라(다른 말 금지):\nPROMPT: <영어 지시문>\nSAY: <사용자에게 보여 줄, 무엇을 바꿨는지 한국어 한 문장>';
// 12-13 영상 편집: 모델은 편집 계획(JSON)만 쓰고, 실제 실행은 videoedit.js 가 허용된 동작과 값 범위 안에서 ffmpeg 로 한다.
const VIDEO_EDIT_ASK = /(잘라|자르|잘라내|컷\s*편집|트림|앞부분|뒷부분|배속|빠르게\s*(해|돌려|만들)|느리게\s*(해|돌려|만들)|슬로|소리\s*(빼|없애|지워|제거|끄)|음소거|무음|자막\s*(넣|달|입혀|붙여|만들|추가)|자막을?\s*(넣|달|입혀)|gif|짤로|움짤|회전|돌려\s*줘|뒤집|크기를?\s*(줄|늘|바꿔)|해상도|화질을?\s*(낮|줄)|용량\s*(줄|작게)|페이드|서서히|mp3|소리만|오디오만|음성만|영상\s*편집|편집해|합쳐|합치|이어\s*붙|이어\s*줘|하나로\s*(만들|붙|합))/i;
const VIDEO_EDIT_NOT = /(설명|요약|무슨\s*내용|뭐\s*하|뭔\s*내용|알려|분석|번역|[?？]\s*$)/;
const VIDEO_PLANNER = '너는 영상 편집 계획을 짜는 도우미다. 사용자의 요청을 아래 동작의 목록(JSON)으로 바꿔라. 반드시 JSON 한 줄로만 답한다: {"ops":[...],"say":"한국어 한 문장으로 무엇을 하는지"} 또는 요청이 모호하면 {"ask":"한국어 되묻는 말"}.\n동작: {"op":"trim","start":초,"end":초}(구간만 남김. 시간은 초 숫자) / {"op":"speed","factor":0.25~4}(1보다 크면 빠르게) / {"op":"mute"}(소리 제거) / {"op":"scale","width":가로픽셀} / {"op":"rotate","deg":90|180|270} / {"op":"fade","in":초,"out":초} / {"op":"subtitles"}(받아쓴 말을 자막으로 입힘, 받아쓰기가 있을 때만) / {"op":"gif","fps":5~24,"width":픽셀}(GIF 로 저장) / {"op":"audio_only"}(소리만 mp3 로) / {"op":"frame","at":초}(그 시각의 장면 한 장을 사진(PNG)으로 저장. 다른 동작과 같이 쓰지 않는다. "3분 20초 장면 사진으로", "가장 ~한 장면 한 장" 같은 요청).\n규칙: 영상 길이 안에서만 시간을 쓴다. "앞 5초"는 start 0,end 5. "마지막 3초"는 start 길이-3. "N초부터"는 end 를 영상 길이로. 받아쓰기에 시각이 있으면 "인사말 빼고"처럼 말 내용으로 구간을 정한다. 한 번에 여러 동작을 순서대로 쓸 수 있다(최대 12). 추가 동작: {"op":"keep","ranges":[[시작,끝],[시작,끝],...]}(여러 구간만 남겨 이어 붙임. "이 부분들만", "중간 빼고"처럼 구간이 둘 이상일 때). 꾸미기 동작: {"op":"crop","aspect":"9:16"|"1:1"|"4:5"|"16:9"}(가운데를 그 비율로 자름. 쇼츠·릴스·정사각형) / {"op":"zoom","factor":1.1~4,"x":0~1,"y":0~1}(확대, x·y 는 확대 중심) / {"op":"color","brightness":-1~1,"contrast":0.3~3,"saturation":0~3,"gamma":0.3~3}(밝기·대비·채도 보정) / {"op":"filter","name":"bw"|"sepia"|"warm"|"cool"|"vintage"|"vivid"|"dramatic"|"fade"}(흑백·세피아·따뜻한·차가운·빈티지·선명한·드라마틱·빛바랜) / {"op":"blur","strength":1~40} / {"op":"sharpen"} / {"op":"denoise"} / {"op":"vignette"} / {"op":"flip","dir":"h"|"v"}(좌우·상하 뒤집기) / {"op":"reverse"}(거꾸로 재생) / {"op":"fps","fps":5~60} / {"op":"volume","factor":0~4}(소리 크기) / {"op":"normalize"}(소리 크기 고르게) / {"op":"upscale","width":1280~3840}(해상도 키우기·업스케일) / {"op":"temperature","value":-1~1}(색온도: +따뜻 -차갑) / {"op":"blurfit","aspect":"9:16"}(세로 영상으로 바꾸되 빈 곳을 흐린 배경으로 채움. 가로 영상을 쇼츠·릴스용으로 만들 때 crop 대신 쓸 수 있다) / {"op":"glitch"} / {"op":"grain","strength":3~40}(필름 입자) / {"op":"pixelate","size":4~64}(모자이크) / {"op":"mirror"}(좌우 대칭) / {"op":"shake"}(흔들림) / {"op":"audio_fade","in":초,"out":초}(소리만 페이드) / {"op":"denoise_audio"}(소리 잡음 줄이기) / {"op":"audio_preset","name":"bass"|"treble"|"voice"|"echo"|"telephone"}(저음·고음 강조·목소리 또렷·울림·전화 소리) / filter name 에 "cinematic"(영화 같은 색감)·"invert"(반전)·"sketch"(스케치)도 있다. / {"op":"overlay","asset":번호,"x":0~1,"y":0~1,"width":0.05~1,"start":초,"end":초,"opacity":0~1}([얹을 수 있는 자료]의 사진을 영상 위에 얹음: 로고·스티커·워터마크. x·y 는 0=왼쪽·위, 1=오른쪽·아래, width 는 영상 가로 대비 비율) / {"op":"pip","asset":번호,"x":0.97,"y":0.97,"width":0.28,"start":초,"end":초}(자료의 영상을 작은 화면으로 넣음: 화면 속 화면) / {"op":"bgm","asset":번호,"volume":0~1,"duck":true,"fade_in":초,"fade_out":초,"loop":true}(자료의 음악·소리를 배경음악으로 섞음. duck 은 말할 때 배경음악을 줄임. 영상 길이에 맞게 반복·페이드) / {"op":"shape","shape":"box"|"filled_box"|"underline"|"star"|"heart"|"dot"|"arrow"|"check"|"diamond","x":0~1,"y":0~1,"w":0~1,"h":0~1,"color":"#RRGGBB","start":초,"end":초}(도형·강조 표시). 자료가 필요한 동작은 [얹을 수 있는 자료]에 있는 번호만 쓰고, 알맞은 자료가 없으면 {"ask":"..."}로 어떤 파일이 필요한지 알려라. / {"op":"text","text":"글자","start":초,"end":초,"pos":"top"|"center"|"bottom","size":픽셀,"color":"#RRGGBB"}(그 구간에 글자 넣기: 제목·자막·워터마크). 사용자가 "분위기"·"느낌"처럼 막연히 말하면 알맞은 filter·color 를 네가 골라라. 규칙: 자막(subtitles)은 항상 맨 앞에 쓴다. 영상이 여러 개면 앱이 이미 순서대로 이어 붙여 하나로 만들어 준 것이니 합치는 동작은 쓰지 않는다. 요청이 영상에 보이는 모습(사람·표정·웃는 장면·물건·화면에 나오는 것)에 달려 있어 시각과 받아쓰기만으로 구간을 정할 수 없으면, 추측하지 말고 {"look":true} 한 줄만 답해라(그러면 장면 사진을 보여 준다). 영상에 무엇이 보이는지는 네가 모르는 게 아니라 아직 안 본 것이니, 시각으로 정할 수 없다며 되묻는(ask) 대신 반드시 먼저 {"look":true}를 답해라. 되묻는 건 장면 사진을 본 뒤에도 알 수 없을 때만 한다. 장면 사진이 주어지면 사진에 표시된 구간 경계를 기준으로 keep 의 구간을 정하고, 해당하는 장면이 없으면 {"ask":"..."}로 알려라.';
// 12-13 화면 시안(웹·앱 디자인): 모델이 HTML+CSS 한 장을 쓰고, 앱이 스크립트·바깥 주소를 걷어낸 뒤 파일로 저장한다. 말풍선에서는 스크립트가 꺼진 칸(sandbox)에 보여 준다.
const DESIGN_ASK = /(시안|목업|mock-?up|와이어\s*프레임|랜딩\s*페이지|(웹|앱|화면|UI|ui|홈페이지|사이트)\s*디자인|(로그인|회원가입|메인|홈|설정|결제|프로필|대시보드)\s*화면|대시보드)[\s\S]{0,20}(만들|그려|디자인|짜|보여|해\s*줘|해줘)/;
const DESIGN_EDIT = /(바꿔|바꾸|고쳐|수정|키워|줄여|크게|작게|넣어|빼|추가|지워|색|배경|폰트|글자|간격|둥글|어둡|밝게|다크|정렬)/;
const DESIGN_SYS = '너는 웹·앱 화면 디자이너다. 요청한 화면의 시안을 완성된 HTML 문서 한 장으로만 답한다(설명 없이 <!DOCTYPE html>부터 </html>까지). 규칙: CSS 는 <style> 안에만 쓴다. 스크립트·외부 링크·외부 글꼴·외부 이미지는 쓰지 않는다(그림은 CSS 그라데이션·도형·인라인 SVG 로). 글은 한국어, 폰트는 system-ui, "Malgun Gothic", sans-serif. 가로 폭에 맞게 늘어나는 반응형으로, 여백·정렬·색 대비를 신경 쓴 현대적인 모습으로 만든다. 색은 3가지 안쪽으로 통일하고 버튼은 눈에 띄게 한다. 이모지 아이콘은 쓰지 않는다. 요청에 없는 기능 설명은 넣지 않는다. 전체 분량은 CSS 150줄·본문 100줄 안쪽으로 짧게 하고, 같은 속성을 되풀이해서 쓰지 않는다. 글은 순수 한국어로만 쓰고 한자·일본어·영어 단어를 섞지 않는다(브랜드 이름만 예외). 레이아웃은 반드시 이 뼈대의 방식을 따른다: body{margin:0;font-family:system-ui,"Malgun Gothic",sans-serif} .wrap{max-width:960px;margin:0 auto;padding:0 24px} header{display:flex;justify-content:space-between;align-items:center;padding:18px 0} .hero{padding:72px 0;text-align:center} .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px} .card{padding:20px;border-radius:14px} .btn{display:inline-block;padding:14px 28px;border-radius:999px;font-size:18px} footer{padding:32px 0;text-align:center}. 칸을 나란히 놓을 때는 flex 대신 위 .grid 를 쓰고, 글자가 세로로 한 글자씩 꺾이지 않게 한다. 위쪽에서 아래로 header, 큰 제목과 버튼이 있는 .hero, 카드 3개 .grid, footer 순서로 구성한다.';
function cleanDesignHtml(t) {
  let h = String(t || ''); const f = /```(?:html)?\s*([\s\S]*?)```/i.exec(h); if (f) h = f[1]; const i = h.search(/<!DOCTYPE|<html/i); if (i > 0) h = h.slice(i); const j = h.lastIndexOf('</html>'); if (j > 0) h = h.slice(0, j + 7);
  if (!/<html|<body/i.test(h)) return '';
  h = h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<(link|iframe|object|embed|base|meta\s+http-equiv)[^>]*>/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/@import[^;]*;/gi, '').replace(/(src|href|poster|action)\s*=\s*("|')\s*(https?:)?\/\/[^"']*\2/gi, '$1=$2#$2').replace(/url\(\s*['"]?(https?:)?\/\/[^)]*\)/gi, 'none');
  h = h.replace(/^([^\n]+)\n(?:\1\n)+/gm, '$1\n'); // 같은 줄이 연달아 되풀이되면 한 줄만(모델이 같은 속성을 계속 쓰는 고장 막기)
  if (!/<\/html>/i.test(h)) h += '\n</body></html>';
  return h;
}
// 12-13 이어 말하기 판단은 정해진 낱말이 아니라 모델이 한다: 직전에 만든 결과물을 고쳐 달라는 말인지, 아니면 다른 이야기인지.
// 낱말 패턴에 안 걸리는 말(예: "의자 하나 입체로 뽑아 줘")도 모델이 뜻으로 가른다. 필수 안전 규칙은 그대로 두고 의도만 이해한다.
async function judgeMake(lastUser, ctx) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: (ctx && ctx.folder ? '[상황] 게임·앱 프로젝트 폴더가 연결된 대화다. 코드·스크립트·프로그램을 짜거나 고치거나 설명해 달라는 말, 오류 질문은 모두 OTHER. 그래도 음악·효과음·로고·문서·도표·그림을 직접 만들어 달라는 말이면 해당 종류로 답해라.\n' : '[상황] 코드·스크립트·프로그램을 짜거나 고치거나 설명해 달라는 말, 질문·설명 요청, 만들 수 있는지만 묻는 말("~할 수 있어?")은 OTHER 다. 정중한 부탁("~만들어줄래?", "~해줄 수 있어?")이 실제로 만들어 달라는 뜻이면 그 종류로 답해라.\n') + (ctx && ctx.prev ? '[바로 앞 답변] ' + ctx.prev + '\n' : '') + '사용자의 메시지가 아래 중 무엇을 지금 바로 만들어 달라는 뜻인지 한 단어로만 답해라. 메시지에 질문(앞 그림이 어떤지 묻는 말 등)과 만들어 달라는 말이 함께 있으면 만들어 달라는 쪽을 따른다. 바로 앞 답변이 그림을 그린 것이었고 새로 만들 대상이 캐릭터·인물·물건인데 3D·입체·모델 말이 없으면 IMAGE 다. IMAGE = 사진 같은 그림·일러스트·이미지를 새로 그려 만들어 달라(웹 화면 시안, 도표, 도형 로고는 IMAGE 가 아니다). MODEL3D = 입체(3D) 물체/모델/캐릭터를 만들어 달라(블렌더·glb 등). DESIGN = 웹/앱 화면 디자인 시안·목업·랜딩 페이지를 만들어 달라. DIAGRAM = 순서도·마인드맵·조직도·타임라인(연표)·구조도·관계도·시퀀스 다이어그램·간트 차트처럼 네모와 선으로 이루어진 도표를 그려 달라. 사진 같은 그림이나 로고는 DIAGRAM 이 아니다. DOC = (PDF 를 합치거나 나누거나 다른 형식으로 바꿔 달라는 말은 DOC 가 아니라 OTHER) 발표 자료(PPT·슬라이드)·워드 문서(보고서·이력서·기획서·안내문·편지)·엑셀 표(가계부·일정표·명단·계산표)를 파일로 만들어 달라. 문서 내용을 설명해 달라거나 글만 써 달라는 말, 이미 있는 파일을 읽어 달라는 말은 OTHER. SFX = 문 닫는 소리·칼 휘두르는 소리·폭발음·버튼 클릭음·발걸음처럼 음악이 아닌 짧은 효과음(소리 하나)을 만들어 달라. MUSIC = 음악·배경음악(BGM)·곡·노래·분위기 있는 소리를 직접 만들어 달라. 사람이 부르는 노래를 만들어 달라는 말(예: "노래 만들어줘", "가사 있는 노래 만들어줘")도 MUSIC 이다. 가사 글만 써 달라는 말, 음악 이야기, 재생 질문은 OTHER. LOGO = 로고·아이콘·심볼·엠블럼·앱 아이콘을 만들어 달라(사진 같은 그림이 아니라 깔끔한 도형 마크). CAD = 치수(mm)가 정해진 기계 부품·3D 프린트용 부품(볼트, 너트, 플랜지, 브래킷, 케이스, 거치대, 기어 등)을 정확한 크기로 설계해 달라. OTHER = 질문, 설명 요청, 코드 작성, 그림·사진, 그 밖의 모든 것.\n[메시지] ' + String(lastUser).slice(0, 300) }], max_tokens: 8, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return null; const t = String((await r.json()).choices?.[0]?.message?.content || '').toUpperCase(); const k = /DIAGRAM/.test(t) ? 'DIAGRAM' : /\bDOC\b/.test(t) ? 'DOC' : /SFX/.test(t) ? 'SFX' : /MUSIC/.test(t) ? 'MUSIC' : /LOGO/.test(t) ? 'LOGO' : /CAD/.test(t) ? 'CAD' : /MODEL3D/.test(t) ? 'MODEL3D' : /DESIGN/.test(t) ? 'DESIGN' : /IMAGE/.test(t) ? 'IMAGE' : 'OTHER'; if (k !== 'OTHER') log('make judge: ' + k); return k;
  } catch (e) { if (e && e.name === 'AbortError') throw e; return null; }
}
// 12-14 백과 자료(참고 자료)가 도움 될 '지식 질문'인지, 파일 작업·앱에 해 달라는 부탁·대화 이어가기인지 모델이 뜻으로 가른다.
async function judgeKnowledge(lastUser) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사용자 메시지가 백과사전 같은 참고 자료를 찾아 보면 도움이 될 지식·개념·원리·사실을 묻거나 설명해 달라는 말이면 KNOW, 파일(PDF·문서·사진 등)로 무언가 해 달라는 부탁, 이 앱에 무언가 만들거나 고쳐 달라는 부탁, 앞 대화에 이어 되묻거나 재촉하는 말, 잡담이면 TASK 라고만 답해라.\n[메시지] ' + String(lastUser).replace(/\n\n\[첨부 파일[\s\S]*$/, '').slice(0, 300) }], max_tokens: 4, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return true; const t = String((await r.json()).choices?.[0]?.message?.content || ''); return !/TASK/i.test(t);
  } catch (e) { if (e && e.name === 'AbortError') throw e; return true; }
}
// 12-14 첨부한 그림·사진에 대해 "그림을 고쳐/바꿔 새 그림을 만들어 달라"인지, 그림 내용·화면·오류를 묻거나 코드를 고치라는 말인지 모델이 뜻으로 가른다.
async function judgeImageEdit(lastUser, hasFolder) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사용자가 이미지를 첨부하고 아래 메시지를 보냈다. 이 이미지를 스타일·색·배경·요소를 바꾸거나 추가·삭제해서 새 이미지로 만들어 달라는 뜻이면 EDIT, 이미지에 무엇이 있는지 묻거나 설명·분석·해석을 청하거나, 화면·오류 사진을 보고 코드나 설정을 고치라는 말이면 OTHER 라고만 답해라.' + (hasFolder ? ' (프로젝트 폴더가 연결된 대화라서 스크린샷을 보고 고치라는 말은 대개 코드 수정이니 OTHER)' : '') + '\n[메시지] ' + String(lastUser).replace(/\n\[첨부 파일[\s\S]*$/, '').slice(0, 400) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return false; const t = String((await r.json()).choices?.[0]?.message?.content || ''); const ok = /EDIT/i.test(t); log('image edit judge: ' + t.trim().slice(0, 10)); return ok;
  } catch (e) { if (e && e.name === 'AbortError') throw e; return false; }
}
// 12-14 "화면 좀 봐줘" 같은 말을 문장 틀이 아니라 뜻으로: 화면 낱말이 있는 짧은 말만 모델이 \"지금 이 컴퓨터 화면을 보고 답해 달라\"인지 가른다.
// 12-15 화면 녹화·캡처를 해 달라는 말인지 모델이 뜻으로 가른다(낱말이 나와도 "녹화하는 법 알려줘" 같은 질문은 OTHER).
async function screenModel(instruction, data, opt = {}, model = HEADS.violet) {
  const signal = aborter.signal;
  await ensureModel(model, optsFor(model));
  const messages = [{role:'system',content:instruction},{role:'user',content:JSON.stringify(data)}];
  const r = await fetch(BASE + '/v1/chat/completions', {method:'POST',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({messages,max_tokens:opt.max_tokens||300,temperature:opt.temperature??0,response_format:opt.format || {type:'json_object'},chat_template_kwargs:{enable_thinking:false,reasoning_effort:'off'}})});
  if(!r.ok) throw Error('화면 작업 계획을 불러오지 못했어요.');
  const raw = (await r.json()).choices?.[0]?.message?.content;
  try { return JSON.parse(raw) || {}; } catch { return {}; }
}

async function judgeScreenLook(lastUser) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사용자의 메시지가 \"지금 내 컴퓨터 화면을 직접 보고 답해 달라\"는 뜻이면 LOOK, 화면이라는 낱말이 나와도 일반 질문·설명·코딩 이야기면 OTHER 라고만 답해라.\n[메시지] ' + String(lastUser).slice(0, 200) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return false; const t = String((await r.json()).choices?.[0]?.message?.content || ''); log('screen look judge: ' + t.trim().slice(0, 8)); return /LOOK/i.test(t);
  } catch (e) { if (e && e.name === 'AbortError') throw e; return false; }
}
// 12-14 Unity 프로젝트에서 "파일을 고쳐 달라"인지 "설명만"인지 낱말 규칙이 못 정한 말을 모델이 뜻으로 가른다(되묻지 않는다). 수정이어도 파일을 쓸 때는 승인 카드를 거친다.
async function judgeEditIntent(lastUser, messages) {
  try {
    const pa = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const pu = [...messages].slice(0, -1).reverse().find((x) => x.role === 'user');
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '게임 프로젝트 대화다. 사용자의 새 메시지가 프로젝트의 파일(코드·설정·씬)을 지금 고치거나 새로 만들어 달라는 뜻이면 EDIT, 설명·원인 질문·방법 문의·잡담이면 QUESTION 이라고만 답해라. 애매하면 QUESTION.\n' + (pu ? '[앞 사용자 말] ' + String(pu.content || '').slice(0, 200) + '\n' : '') + (pa ? '[앞 답변] ' + String(pa.content || '').replace(/\s+/g, ' ').slice(0, 200) + '\n' : '') + '[새 메시지] ' + String(lastUser).slice(0, 400) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return 'question'; const t = String((await r.json()).choices?.[0]?.message?.content || ''); log('edit intent judge: ' + t.trim().slice(0, 10)); return /EDIT/i.test(t) ? 'edit' : 'question';
  } catch (e) { if (e && e.name === 'AbortError') throw e; return 'question'; }
}
// 첨부한 영상에 대해 "편집해 달라"는 뜻인지(자르기·합치기·자막 넣기 등) 모델이 뜻으로 가른다. 낱말 패턴에 안 걸린 말만 여기로 온다.
async function splitScenes(file) { // 첨부한 영상의 장면이 바뀌는 때를 찾아 구간으로 나눈다(너무 긴 구간은 5초 안팎으로 더 나눔)
  const ve = require('./videoedit'); const total = (await ve.probe(file)).duration || 0; if (!total) return [];
  const err = await new Promise((res) => require('child_process').execFile(ve.findFfmpeg(), ['-hide_banner', '-i', file, '-an', '-vf', "scale=320:-2,select='gt(scene,0.22)',showinfo", '-f', 'null', '-'], { windowsHide: true, timeout: 180000, maxBuffer: 3e7 }, (_e, _o, se) => res(String(se || ''))));
  const cut = [0]; for (const m of err.matchAll(/pts_time:([\d.]+)/g)) { const t = Number(m[1]); if (t - cut[cut.length - 1] > 1.2 && total - t > 1) cut.push(t); } cut.push(total);
  const out = []; for (let i = 0; i + 1 < cut.length; i++) { const n = Math.max(1, Math.round((cut[i + 1] - cut[i]) / 5)), d = (cut[i + 1] - cut[i]) / n; for (let k = 0; k < n; k++) out.push({ title: '', t0: cut[i] + k * d, t1: cut[i] + (k + 1) * d }); }
  return out.length > 40 ? out.filter((_x, i) => i % Math.ceil(out.length / 40) === 0) : out;
}
async function judgeVideoEdit(lastUser) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사용자가 영상을 첨부하고 아래 메시지를 보냈다. 뜻에 맞는 것 하나만 답해라.\nREEL: 결과물의 느낌만 말하고 편집은 맡기는 요청. 릴스·쇼츠·틱톡·숏폼·홍보 영상·예고편처럼 만들어 달라거나, 멋지게·재밌게 알아서 편집해 달라는 말. 세로로, 자막 넣어서 같은 조건이 함께 있어도 REEL 이다.\nEDIT: 할 작업만 콕 집어 시킨 요청. 자르기·이어 붙이기·배속·자막 넣기·소리 빼기·비율 바꾸기·색 보정 등.\nOTHER: 영상 내용에 대한 질문·설명·요약·분석.\n[메시지] ' + String(lastUser).replace(/\n\(첨부 영상[\s\S]*$/, '').slice(0, 400) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return false; const t = String((await r.json()).choices?.[0]?.message?.content || ''); const ok = /REEL/i.test(t) ? 'REEL' : /EDIT/i.test(t) ? 'EDIT' : false; log('video edit judge: ' + t.trim().slice(0, 10)); return ok;
  } catch (e) { if (e && e.name === 'AbortError') throw e; return false; }
}
// 12-15 영상 여러 개를 이어 붙일 때 장면 전환 방식(Clipchamp 의 전환 목록처럼)을 요청 뜻에 맞게 모델이 고른다. 말이 없으면 부드러운 페이드.
async function pickJoinStyle(lastUser) {
  const ve = require('./videoedit'), dflt = { mode: 'join', style: 'fade', sec: 0.5 };
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'system', content: '영상 여러 개를 첨부한 요청이다. 먼저 mode: 영상들을 앞뒤로 이어 붙이면 "join", 두 번째 영상 이후를 첫 영상 위에 작은 화면으로 겹쳐 넣거나(화면 속 화면·PIP·리액션 영상) 자료로만 쓰면 "layer". 이어 붙이는 경우 요청의 뜻과 분위기에 맞는 장면 전환을 {"mode":"join","style":"...","sec":0.3~2}로 고른다. style 은 ' + ve.XFADES.join('·') + ' 중 하나(fade=부드럽게 겹침, fadeblack=검정으로 잠깐 어두워짐, wipe*=닦아내기, slide*=밀기, circleopen/circleclose=원, radial=회전, pixelize=픽셀, zoomin=확대, hblur=흐림). 전환을 따로 말하지 않았으면 {"mode":"join","style":"fade","sec":0.5}. JSON 하나만.' }, { role: 'user', content: String(lastUser).slice(0, 600) }], max_tokens: 60, temperature: 0, response_format: { type: 'json_object' }, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return dflt; const o = JSON.parse(String((await r.json()).choices?.[0]?.message?.content || '{}'));
    return { mode: o.mode === 'layer' ? 'layer' : 'join', style: ve.XFADES.includes(o.style) ? o.style : 'fade', sec: Math.max(0.3, Math.min(2, Number(o.sec) || 0.5)) };
  } catch (e) { if (e && e.name === 'AbortError') throw e; return dflt; }
}
async function judgeFollowUp(lastUser, messages, kindLabel) {
  try {
    const prevA = [...messages].slice(0, -1).reverse().findIndex((x) => x.role === 'assistant'); const idx = prevA < 0 ? -1 : messages.length - 2 - prevA;
    const prevU = idx > 0 ? [...messages].slice(0, idx).reverse().find((x) => x.role === 'user') : null; const was = prevU ? String(prevU.content || '').slice(0, 300) : '';
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '직전에 사용자의 요청 "' + was + '" 으로 ' + kindLabel + '을(를) 만들어 보여 줬다. 사용자의 새 메시지가 그 ' + kindLabel + '을(를) 고치거나 바꿔 달라는 뜻이면 EDIT, 새로 만들어 달라거나 질문이거나 전혀 다른 이야기면 OTHER 라고만 답해라.\n[새 메시지] ' + String(lastUser).slice(0, 400) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return false; const t = String((await r.json()).choices?.[0]?.message?.content || ''); const ok = /EDIT/i.test(t); log('follow-up judge(' + kindLabel + '): ' + t.trim().slice(0, 12)); return ok;
  } catch (e) { if (e && e.name === 'AbortError') throw e; return false; }
}
// 12-14 결과물 저장 위치: 문서\Polychrome\<종류> (시크릿 대화는 임시 폴더, 앱을 닫으면 지움). 옛 위치(다운로드\PolyChrome)의 파일은 읽기·열기만 계속 허용한다.
let curIncognito = false;
const outBase = () => path.join(app.getPath('documents'), 'Polychrome');
const tmpOutBase = () => path.join(require('os').tmpdir(), 'Polychrome-incognito');
const legacyOutBase = () => path.join(app.getPath('downloads'), 'PolyChrome');
const jadeRecDir = () => path.join(app.getPath('documents'), 'Jade', '회의녹음'); // 12-15 회의·소리 녹음 폴더도 결과물 폴더로 본다(스페이스·미리보기·삭제)
const outRoots = () => [outBase(), tmpOutBase(), legacyOutBase(), jadeRecDir()];
const isOutPath = (p) => { try { const f = path.resolve(String(p || '')); return outRoots().some((r) => f.startsWith(r + path.sep)); } catch { return false; } };
let curChatLabel = '';
const chatLabelOf = (messages) => { const u = (Array.isArray(messages) ? messages : []).find((x) => x && x.role === 'user'); let t = String((u && u.content) || '').replace(/\n\n?\[첨부 파일:[\s\S]*$/, '').replace(/\n\(첨부[\s\S]*$/, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24).replace(/[. ]+$/, '').trim(); return t || '기타'; }; // 12-15 자른 뒤 끝에 남은 마침표·공백도 뺀다(Windows 폴더 이름 끝의 점은 ffmpeg 가 못 연다)
const outDir = (kind) => { const d = path.join(curIncognito ? tmpOutBase() : outBase(), kind || '', curChatLabel || '기타'); fs.mkdirSync(d, { recursive: true }); return d; };
const genRoots = () => [path.join(outBase(), '그림'), path.join(tmpOutBase(), '그림'), path.resolve(ROOT, 'generated')];
const genIs = (p) => { try { const f = path.resolve(String(p || '').trim()); return genRoots().some((x) => f.startsWith(x + path.sep)); } catch { return false; } };
const genDir = () => outDir('그림');
const cleanIncognitoOut = () => { try { fs.rmSync(tmpOutBase(), { recursive: true, force: true }); } catch { /* 쓰는 중이면 다음에 */ } };
app.whenReady().then(() => cleanIncognitoOut());
async function makeDesign({ lastUser, messages, started, prevFile }) {
  const who = 'amber';
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '화면 시안', to: who, seconds: 0, via: 'rule' });
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [16, 10], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  prog(2, '화면 시안 그리는 중');
  const req = String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 800); let prevHtml = '';
  try { if (prevFile && fs.existsSync(prevFile)) prevHtml = fs.readFileSync(prevFile, 'utf8').slice(0, 30000); } catch { /* 없음 */ }
  const user = prevHtml ? '[지금 시안(HTML)]\n' + prevHtml + '\n\n[고쳐 달라는 요청] ' + req + '\n요청에 나온 항목을 하나도 빠뜨리지 말고 모두 반영하되(예: 배경색·글자색·버튼 크기), 요청하지 않은 부분은 그대로 둔 전체 HTML 을 다시 써라. 배경을 어둡게 하면 글자색도 밝게 바꿔 읽히게 한다.' : '[요청] ' + req;
  let acc = '', n = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    acc = ''; n = 0; let looped = false; const lc = new AbortController(); const link = () => lc.abort(); if (aborter) aborter.signal.addEventListener('abort', link, { once: true });
    try {
      const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: lc.signal,
        body: JSON.stringify({ messages: [{ role: 'system', content: DESIGN_SYS }, { role: 'user', content: user }], max_tokens: 5500, temperature: attempt ? 0.8 : 0.6, ...(attempt ? { repeat_penalty: 1.1 } : { repeat_penalty: 1.03 }), stream: true, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
      if (!r.ok) return done('시안을 만들지 못했어요(모델 응답 ' + r.status + ').');
      const dec = new TextDecoder(); let buf = '';
      for await (const ch of r.body) { buf += dec.decode(ch, { stream: true }); let k; while ((k = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1); if (!line.startsWith('data:') || line.includes('[DONE]')) continue; try { const d = JSON.parse(line.slice(5)).choices?.[0]?.delta?.content; if (d) { acc += d; n++; if (n % 8 === 0) { prog(Math.min(95, 2 + n / 22), '화면 시안 그리는 중'); const tl = acc.slice(-300).split('\n').map((x) => x.trim()).filter(Boolean); if (tl.length >= 6 && tl.slice(-6).every((x) => x === tl[tl.length - 1])) { looped = true; lc.abort(); } } } } catch { /* 조각 */ } } }
    } catch (e) { if (aborter && aborter.signal.aborted) throw e; if (!looped) { log('design failed: ' + e.message); return done('시안을 만들지 못했어요: ' + String(e.message || e).slice(0, 100)); } }
    finally { if (aborter) aborter.signal.removeEventListener('abort', link); }
    if (!looped) break; log('design loop detected, retry ' + (attempt + 1));
  }
  const html = cleanDesignHtml(acc); if (!html || html.length < 200) return done('시안을 제대로 만들지 못했어요. 한 번만 다시 말씀해 주세요.');
  const dir = outDir('화면 시안'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'design-' + new Date().toISOString().replace(/[:.]/g, '-') + '.html'); fs.writeFileSync(file, html, 'utf8');
  log('design saved ' + path.basename(file) + ' ' + html.length + ' chars ' + Math.round((Date.now() - t0) / 1000) + 's' + (prevHtml ? ' (edit)' : ''));
  return done((prevHtml ? '요청대로 시안을 고쳤어요.' : '화면 시안을 만들었어요.') + '\n파일: ' + file, { design: { file } });
}
// 12-13 3D 모델 만들기: 35B 가 Blender 파이썬(bpy)으로 물체만 만드는 코드를 쓰면, 앱이 장면 준비(카메라·조명)와 내보내기(.glb + 미리보기 그림)를 붙여 Blender 를 창 없이 실행한다.
const MODEL3D_ASK = /((3\s*[dD]|삼디|3차원)\s*(모델|오브젝트|물체|캐릭터|에셋|asset)?[\s\S]{0,16}(만들|모델링|뽑|그려|제작)|블렌더(로|에서)?[\s\S]{0,16}(만들|모델링|그려)|(모델링)\s*(해|하)|glb\s*(로|파일))/i;
const MODEL3D_EDIT = /(바꿔|바꾸|고쳐|수정|키워|줄여|크게|작게|길게|짧게|넓게|좁게|높게|낮게|넣어|빼|추가|지워|색|돌려|뾰족|둥글|굵게|얇게|더 )/;
const BLENDER_RULES = '너는 Blender 파이썬(bpy) 모델러다. 요청한 물체를 만드는 파이썬 코드만 답한다(설명 없이 ```python 코드블록 하나). 장면은 비어 있고 카메라·조명·내보내기는 앱이 하므로 쓰지 않는다. 아래 도우미 함수만 써서 만든다(이미 정의되어 있음, 단위는 미터, 바닥은 z=0, 전체 크기는 약 1~2m): ' +
  'mat(name,r,g,b) 재질 만들기 / box(name,(가로x,세로y,높이z),(중심x,y,z),재질) 상자(크기는 전체 길이) / cyl(name,반지름,높이,(중심x,y,z),재질,rot=(rx,ry,rz)) 원기둥 / sph(name,반지름,(중심x,y,z),재질,scale=(1,1,1)) 구 / cone(name,아래반지름,위반지름,높이,(중심x,y,z),재질) 원뿔·깔때기. ' +
  '규칙: ① 각 부분의 중심 좌표와 크기를 계산해서, 부분들이 서로 맞닿거나 살짝 겹치게 붙인다(다리는 앉는 판 아래에 닿고, 등받이는 앉는 판 뒤쪽 끝에 서고, 손잡이는 몸통에 박힌다. 떠 있는 부품 금지). ② 좌우·앞뒤는 대칭으로 놓는다. ③ 요청하지 않은 부품은 넣지 않는다(의자라고만 하면 팔걸이·장식 없이 기본 의자). ④ 파일·네트워크·os·import 는 쓰지 않는다. 전체 30~80줄. ' +
  '예시(요청: 나무 의자): wood=mat("wood",0.55,0.38,0.2); dark=mat("dark",0.35,0.22,0.1)\nfor sx in (-0.19,0.19):\n    for sy in (-0.19,0.19):\n        box("leg",(0.05,0.05,0.44),(sx,sy,0.22),wood)\nbox("seat",(0.46,0.46,0.04),(0,0,0.46),wood)\nfor sx in (-0.19,0.19):\n    box("post",(0.05,0.05,0.45),(sx,0.19,0.725),wood)\nfor z in (0.62,0.78,0.94):\n    box("slat",(0.38,0.03,0.09),(0,0.19,z),dark)\nbox("rail_f",(0.33,0.03,0.03),(0,-0.19,0.15),dark)\nbox("rail_b",(0.33,0.03,0.03),(0,0.19,0.15),dark)';
const BLENDER_BAD = /(\bos\b|subprocess|\bexec\b|\beval\b|\bopen\s*\(|__import__|importlib|socket|urllib|requests|shutil|sys\.|ctypes|bpy\.ops\.wm\.|bpy\.ops\.render|bpy\.ops\.export|bpy\.ops\.import|bpy\.data\.libraries|bpy\.app\.)/;
function blenderExe() {
  const c = []; if (process.env.POLY_BLENDER) c.push(process.env.POLY_BLENDER);
  if (process.env.LOCALAPPDATA) c.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'blender-launcher.exe'));
  for (const base of ['C:\\Program Files\\Blender Foundation']) { try { for (const d of fs.readdirSync(base).sort().reverse()) c.push(path.join(base, d, 'blender.exe')); } catch { /* 없음 */ } }
  for (const f of c) { try { if (fs.existsSync(f)) return f; if (/WindowsApps/i.test(f) && fs.readdirSync(path.dirname(f)).includes(path.basename(f))) return f; } catch { /* 다음 */ } } return null; // 스토어판 실행 별칭은 existsSync 가 false 라 폴더 목록으로 확인
}
function runBlender(exe, pyFile, signal, ms = 180000) {
  return new Promise((resolve) => {
    const p = require('child_process').spawn(exe, ['--background', '--factory-startup', '--python', pyFile], { windowsHide: true }); let out = '';
    const tm = setTimeout(() => { try { p.kill(); } catch { /* 끝남 */ } }, ms);
    p.stdout && p.stdout.on('data', (d) => { out = (out + d).slice(-4000); }); p.stderr && p.stderr.on('data', (d) => { out = (out + d).slice(-4000); });
    const ab = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (signal) { if (signal.aborted) ab(); else signal.addEventListener('abort', ab, { once: true }); }
    p.on('error', (e) => { clearTimeout(tm); resolve({ code: -1, out: String(e.message) }); }); p.on('close', (code) => { clearTimeout(tm); resolve({ code, out, aborted: !!(signal && signal.aborted) }); });
  });
}
// 12-13 정밀 부품(CAD): 모델이 CadQuery 코드를 쓰고, 앱이 좁은 환경(cad_run.py)에서 실행해 STEP/STL/GLB 와 4방향 확인 그림을 만든다. 그림을 모델이 직접 보고 요청 치수와 맞는지 검사한 뒤 틀리면 한 번 고친다.
const CAD_PY = () => path.join(ROOT, 'runtime_cad', 'Scripts', 'python.exe');
function cadReady() { try { return fs.existsSync(CAD_PY()) && fs.existsSync(path.join(__dirname, 'cad_run.py')); } catch { return false; } }
const CAD_SYS = '너는 기계 부품 설계 도우미다. 사용자가 말한 부품을 CadQuery(파이썬) 코드로 쓴다. 코드만 ```python 블록 하나로 답해라. 설명 금지. 규칙: ① 이미 import 되어 있는 cq 와 math 만 쓴다(import·파일·네트워크 금지). 단위는 mm. ② 최종 결과를 변수 result 에 cq.Workplane 으로 담는다(한 덩어리 solid). ③ 사용자가 말한 치수(지름, 길이, 두께, 구멍 수와 크기)는 숫자 그대로 쓰고, 말하지 않은 치수만 일반적인 값으로 정한다. ④ 원점을 부품 바닥 중심에 두고 위쪽이 +Z. ⑤ 요청하지 않은 장식은 넣지 않는다. 필요한 곳에만 모깎기(fillet)·모따기(chamfer)를 쓰고, 실패할 만한 곳(너무 큰 반지름)은 피한다. 사용법 예: 플랜지 = cq.Workplane("XY").circle(30).extrude(6).faces(">Z").workplane().circle(10).cutThruAll() / 원형 구멍 4개 = .faces(">Z").workplane().polarArray(22,0,360,4).hole(5) / 사각 블록 = cq.Workplane("XY").box(40,20,10,centered=(True,True,False)) / 안이 빈 상자 = .box(...).faces(">Z").shell(-2) / 원기둥 = cq.Workplane("XY").cylinder(높이, 반지름, centered=(True,True,False)) / 합치기 = a.union(b), 빼기 = a.cut(b). 나사 기둥, 모서리 둥글게는 .edges("|Z").fillet(3) 처럼. 꺾인 부품(L자·ㄷ자 브래킷, 앵글)은 평평한 판이 아니라 세워진 단면을 만든다: 단면을 XZ 평면에 폴리라인으로 그리고 폭(y)만큼 extrude 한다. 예: L 브래킷(가로 40, 높이 30, 폭 20, 두께 3) = cq.Workplane("XZ").polyline([(0,0),(40,0),(40,3),(3,3),(3,30),(0,30)]).close().extrude(-20) (XZ 평면은 extrude 방향이 -y 라 음수로 폭을 준다). 이 경우 크기는 x=40, y=20, z=30 이 된다. 구멍은 도우미 drill(몸체, 축, 위치목록, 지름)으로 뚫는다(이미 정의되어 있음): 축은 "z"(위아래로 관통, 위치는 (x,y)), "x"(좌우로 관통, 위치는 (y,z)), "y"(앞뒤로 관통, 위치는 (x,z)). 예: 가로로 누운 판(두께가 z)에 지름 5 구멍 2개 = result = drill(result, "z", [(35,5),(35,15)], 5). 세워진 판(두께가 x)이면 축 "x". 구멍 위치는 판이 실제로 있는 좌표 안이어야 하고 구멍끼리 겹치면 안 된다(간격 > 지름). 구멍은 모깎기 다음에 뚫는다.';
async function makeCad({ lastUser, messages, started, prevCode }) {
  const who = 'amber'; const fsx = require('fs');
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '정밀 부품(CAD)', to: who, seconds: 0, via: 'rule' });
  if (!cadReady()) return done('CAD 도구(runtime_cad)가 설치되어 있지 않아요.');
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  const req = String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 600); let prev = ''; try { if (prevCode && fsx.existsSync(prevCode)) prev = fsx.readFileSync(prevCode, 'utf8').slice(0, 8000); } catch { /* 없음 */ }
  const dir = outDir('부품'); fsx.mkdirSync(dir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const stem = path.join(dir, 'model-cad-' + stamp), codeF = stem + '.cad.py';
  const ask = async (content, imgUrl, max) => { const parts = imgUrl ? [{ type: 'image_url', image_url: { url: imgUrl } }, { type: 'text', text: content }] : content; const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: imgUrl ? [{ role: 'user', content: parts }] : [{ role: 'system', content: CAD_SYS }, { role: 'user', content }], max_tokens: max || 1800, temperature: 0.2, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); return r.ok ? String((await r.json()).choices?.[0]?.message?.content || '') : ''; };
  const run = () => new Promise((resolve) => { const p = require('child_process').spawn(CAD_PY(), ['-I', '-X', 'utf8', path.join(__dirname, 'cad_run.py'), '--code', codeF, '--stem', stem], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }); let out = ''; const tm = setTimeout(() => { try { p.kill(); } catch { /* 끝남 */ } }, 120000); p.stdout.on('data', (d) => { out = (out + d).slice(-6000); }); p.stderr.on('data', (d) => { out = (out + d).slice(-6000); }); const ab = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (aborter) { if (aborter.signal.aborted) ab(); else aborter.signal.addEventListener('abort', ab, { once: true }); } p.on('error', (e) => { clearTimeout(tm); resolve({ out: String(e.message) }); }); p.on('close', () => { clearTimeout(tm); resolve({ out }); }); });
  let code = '', err = '', info = null, fixNote = '', unresolved = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    prog(10 + attempt * 18, attempt ? '코드 고쳐 쓰는 중' : '부품 설계 코드 쓰는 중');
    let txt = '';
    try { txt = await ask((prev ? '[지금 코드]\n' + prev + '\n\n[고쳐 달라는 요청] ' + req + '\n요청을 반영한 전체 코드를 다시 써라.' : '[요청] ' + req) + (code && (err || fixNote) ? '\n\n[앞에 쓴 코드]\n' + code + '\n' : '') + (err ? '\n[실행했더니 난 오류]\n' + err.slice(-600) + '\n오류를 고친 전체 코드를 다시 써라.' + (/StdFail|BRep_API|Standard_|fillet|chamfer/i.test(err) ? (attempt >= 2 ? ' 이번에는 fillet/chamfer 를 코드에서 모두 빼라(둥글게 하는 것은 포기하고 나머지 치수를 정확히 맞춰라).' : ' 모깎기(fillet)·모따기가 실패한 것이다: 고른 모서리가 틀렸거나 반지름이 그 모서리 옆 벽 두께의 절반보다 크다. 안쪽 모서리는 단면 폴리라인의 안쪽 꼭짓점 위치(예: 두께 3 이면 (3,3))에 있는 |Y 모서리이고, 바깥 모서리와 헷갈리지 마라. 반지름을 줄이거나 모서리 선택을 고쳐라.') : '') : '') + (fixNote ? '\n[그림을 검사했더니 틀린 점]\n' + fixNote + '\n고친 전체 코드를 다시 써라.' : ''), null, 1800); }
    catch (e) { if (e && e.name === 'AbortError') throw e; return done('코드를 쓰지 못했어요: ' + String(e.message || e).slice(0, 100)); }
    const fm = /```(?:python|py)?\s*([\s\S]*?)```/i.exec(txt); code = (fm ? fm[1] : txt).trim(); err = ''; fixNote = '';
    if (!/result\s*=/.test(code) || /\b(import|open\s*\(|__\w+__|exec|eval|os\.|sys\.|subprocess)\b/.test(code.replace(/^\s*(import math|import cadquery as cq|from math import[^\n]*)\s*$/gm, ''))) { err = 'result 변수가 없거나 허용되지 않는 호출이 있음(import·파일·exec 금지)'; continue; }
    code = code.replace(/^\s*(import math|import cadquery as cq|from math import[^\n]*)\s*$/gm, ''); fsx.writeFileSync(codeF, code, 'utf8'); prog(30 + attempt * 15, '부품을 계산하는 중');
    const rr = await run(); const m = /RESULT (\{.*\})/.exec(rr.out || ''); if (!m) { err = (String(rr.out || '').split('\n').filter((l) => /ERROR|Error/.test(l)).slice(-2).join(' | ') || '실행 결과가 없음').slice(0, 300); log('cad attempt ' + (attempt + 1) + ' failed: ' + err.slice(0, 200)); continue; }
    info = JSON.parse(m[1]); log('cad attempt ' + (attempt + 1) + ' ok dims=' + info.dims.join('x') + ' solids=' + info.solids);
    // 눈으로 검사: 그림과 계산된 크기가 요청과 맞는지
    try { prog(60 + attempt * 10, '결과를 확인하는 중'); const png = 'data:image/png;base64,' + fsx.readFileSync(info.png).toString('base64'); const v = await ask('사용자 요청: "' + req + '"\n그림은 이 코드로 만든 부품의 4방향 모습이고, 계산된 크기는 가로x 세로y 높이z = ' + info.dims.join(' x ') + ' mm, 덩어리 수 ' + info.solids + ', 원통면(구멍·모깎기·기둥) 반지름별 개수 ' + JSON.stringify(info.cyl || {}) + ' 이다(지름 5mm 구멍 2개라면 반지름 2.5 가 2개 이상, 구멍은 그림에서 둥글게 뚫려 보인다). 먼저 첫 줄에 "예상: x=? y=? z=? mm"로, 요청 그대로라면 부품의 바깥 크기가 얼마여야 하는지 계산해 적어라(꺾인 부품은 접힌 높이까지 포함, 판이 납작하면 z 는 두께). 둘째 줄에 계산된 크기와 예상이 다르거나 모양(구멍 수, 꺾임, 모깎기)이 요청과 다르면 "NO: 무엇이 틀렸는지 한 문장", 모두 맞으면 "OK" 로 답해라. 요청하지 않은 치수는 따지지 마라.', png, 220); log('cad verify(' + attempt + '): ' + v.replace(/\s+/g, ' ').trim().slice(0, 200)); const vNo = /NO\s*[:：]\s*([^\n]+)/.exec(v); if (!vNo && /\bOK\b/i.test(v) && info.solids <= 1) { unresolved = ''; break; } if (vNo) { unresolved = vNo[1].trim().slice(0, 160); if (attempt >= 3) break; fixNote = ('요청 그대로라면 ' + ((/예상[^\n]*/.exec(v) || [''])[0]) + '. 틀린 점: ' + vNo[1]).slice(0, 360); continue; } if (info.solids > 1) { fixNote = '결과가 여러 덩어리로 나뉘어 있음. 한 덩어리로 붙게 고쳐라'; continue; } break; }
    catch (e) { if (e && e.name === 'AbortError') throw e; break; }
  }
  if (info && info.solids > 1 && !unresolved) unresolved = '결과가 ' + info.solids + '덩어리로 나뉘어 있어요(구멍 위치가 잘못되어 판이 잘렸을 수 있어요)';
  if (!info) return done('부품을 만들지 못했어요(' + (err || '알 수 없는 오류').slice(0, 140) + '). 치수를 더 구체적으로 말씀해 주세요.');
  const kb = Math.round(fsx.statSync(info.glb).size / 1024); log('cad saved ' + path.basename(info.glb) + ' dims=' + info.dims.join('x'));
  return done((prev ? '부품을 고쳤어요. ' : '부품을 만들었어요. ') + (unresolved ? '확인에서 이 점이 해결되지 않았어요: ' + unresolved + ' ' : '') + '크기 ' + info.dims.map((d) => Math.round(d * 10) / 10).join(' x ') + ' mm. STEP·STL 파일도 같은 이름으로 저장했어요. (' + Math.round((Date.now() - t0) / 1000) + '초)\n파일: ' + info.glb, { model3d: { glb: info.glb, png: info.png, gif: null, code: codeF, step: info.step, stl: info.stl, cad: true } });
}
// 12-13 로고/아이콘(SVG): 모델이 SVG 코드를 쓰고, 앱이 위험한 요소를 걷어낸 뒤 보이지 않는 창에서 그림(PNG)으로 만들어 모델이 직접 보고 검사한다. 확대해도 깨지지 않는 .svg 파일도 같이 저장한다.
const LOGO_SYS = '너는 브랜드 디자이너다. 요청한 로고/아이콘을 SVG 코드 하나로만 답한다(```svg 블록 하나, 설명 금지). 규칙: viewBox="0 0 512 512" 정사각형, 중앙 정렬, 가장자리에 여백 40 이상. 색은 최대 3가지(배경 포함)로 평평하게(flat) 쓰고 그라데이션·그림자·빛 번짐·반짝이·테두리 장식은 쓰지 않는다. 도형은 원·사각형·삼각형·직선·단순한 path 로 기하학적으로 구성하고, 이름의 첫 글자나 구체적인 물건 하나를 단순하게 추상화한 하나의 마크로 만든다(뇌·전구·톱니·로켓·별 반짝이·소용돌이 같은 흔한 상징은 요청이 없으면 쓰지 않는다). 글자가 필요하면 <text> 를 쓰고 font-family="Malgun Gothic, system-ui, sans-serif" font-weight="700" 로 하되 글자 수는 적게(회사 이름만) 한다. 앱 아이콘이면 둥근 사각형 배경 위에 마크 하나만 둔다. 스크립트·외부 주소·<image>·<foreignObject> 금지. 요소는 모두 합쳐 30개 이내로 짧게 쓴다.';
function cleanSvg(t) {
  let h = String(t || ''); const f = /```(?:svg|xml)?\s*([\s\S]*?)```/i.exec(h); if (f) h = f[1]; const i = h.search(/<svg/i); if (i < 0) return ''; h = h.slice(i); const j = h.lastIndexOf('</svg>'); if (j < 0) return ''; h = h.slice(0, j + 6);
  h = h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<(foreignObject|image|iframe|object|embed|use|animate|set)[\s\S]*?(<\/\1>|\/>)/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/(xlink:)?href\s*=\s*("|')\s*(?!#)[^"']*\2/gi, '').replace(/@import[^;]*;/gi, '').replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none');
  const tag = /^<svg[^>]*>/i.exec(h)[0]; const vb = /viewBox\s*=\s*"([^"]*)"/i.exec(tag); h = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (vb && /^[\d.\s-]+$/.test(vb[1]) ? vb[1] : '0 0 512 512') + '">' + h.slice(tag.length); return h; // 여는 태그는 앱이 깨끗하게 다시 쓴다(모델이 xmlns 를 깨뜨려도 단독 .svg 가 열리게)
}
async function svgToPng(svg, out, size) {
  let w = null; try {
    w = new BrowserWindow({ show: false, useContentSize: true, width: size, height: size, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'poly-logo-shot' } }); w.setContentSize(size, size); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', (ev) => ev.preventDefault());
    const html = '<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><body style="margin:0;background:#fff;overflow:hidden"><div style="width:' + size + 'px;height:' + size + 'px">' + svg.replace(/<svg/i, '<svg width="' + size + '" height="' + size + '"') + '</div>';
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)); await new Promise((r) => setTimeout(r, 350)); const img = (await w.webContents.capturePage({ x: 0, y: 0, width: size, height: size })); const sz = img.getSize(); fs.writeFileSync(out, (sz.width === size && sz.height === size ? img : img.resize({ width: size, height: size, quality: 'best' })).toPNG()); return true;
  } catch (e) { log('svgToPng failed: ' + e.message); return false; } finally { try { if (w && !w.isDestroyed()) w.destroy(); } catch { /* 이미 닫힘 */ } }
}
async function makeLogo({ lastUser, messages, started, prevSvg }) {
  const who = 'amber';
  const done = (t, extra, images) => { send('imgprog', { done: true }); send('delta', { text: t.replace(/\n\n?파일:[\s\S]*$/, '') }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, ...(images ? { images } : {}), meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '로고·아이콘(SVG)', to: who, seconds: 0, via: 'rule' });
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  const req = String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 500); let prev = ''; try { if (prevSvg && fs.existsSync(prevSvg)) prev = fs.readFileSync(prevSvg, 'utf8').slice(0, 6000); } catch { /* 없음 */ }
  const dir = outDir('로고'); const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const svgF = path.join(dir, 'logo-' + stamp + '.svg'), pngF = path.join(dir, 'logo-' + stamp + '.png');
  const ask = async (content, imgUrl, max) => { const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: imgUrl ? [{ role: 'user', content: [{ type: 'image_url', image_url: { url: imgUrl } }, { type: 'text', text: content }] }] : [{ role: 'system', content: LOGO_SYS }, { role: 'user', content }], max_tokens: max || 2500, temperature: 0.5, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); return r.ok ? String((await r.json()).choices?.[0]?.message?.content || '') : ''; };
  let svg = '', note = ''; let best = null; const cand = path.join(dir, 'logo-' + stamp + '.cand.png');
  for (let attempt = 0; attempt < 3; attempt++) { // 후보를 여러 개 새로 그려 모델이 점수를 매기고 가장 좋은 것을 고른다(고치다가 더 나빠지는 일을 막는다)
    prog(15 + attempt * 25, attempt ? '다른 안을 그리는 중' : '로고를 그리는 중');
    let txt = ''; try { txt = await ask((prev ? '[지금 SVG]\n' + prev + '\n\n[고쳐 달라는 요청] ' + req + '\n요청을 반영한 전체 SVG 를 다시 써라.' : '[요청] ' + req) + (note ? '\n\n[앞 안의 결함 — 이번에는 피하고 더 단순하게 새로 그려라] ' + note : '')); } catch (e) { if (e && e.name === 'AbortError') throw e; return done('로고를 그리지 못했어요: ' + String(e.message || e).slice(0, 100)); }
    const c = cleanSvg(txt); if (!c || c.length < 80) { note = 'SVG 가 비어 있음'; continue; }
    if (!(await svgToPng(c, cand, 512))) { note = 'SVG 문법 오류'; continue; }
    let score = 5; try { const v = await ask('사용자 요청: "' + req + '"\n이 그림은 그 요청으로 만든 로고다. 엄격한 디자인 심사위원처럼 보고 첫 줄에 "점수: N"(1~10 정수, 8 이상은 결함이 거의 없는 경우만), 둘째 줄에 "NO: 가장 큰 결함 한 문장" 또는 "OK" 로 답해라. 결함의 예: 어디에도 속하지 않은 떠 있는 선이나 조각, 대상을 알아볼 수 없는 모양, 글자나 도형이 잘리거나 겹침, 가운데 정렬·균형이 안 맞음, 도형이 너무 복잡함, 요청한 이름·색·대상이 빠졌거나 틀림.', 'data:image/png;base64,' + fs.readFileSync(cand).toString('base64'), 140); const sm = /점수\s*[:：]?\s*(\d+)/.exec(v); score = sm ? Number(sm[1]) : 5; const nm = /NO\s*[:：]\s*(.+)/.exec(v); note = nm ? nm[1].trim().slice(0, 250) : ''; log('logo candidate ' + attempt + ' score=' + score + (note ? ' ' + note.slice(0, 100) : '')); }
    catch (e) { if (e && e.name === 'AbortError') throw e; }
    if (!best || score > best.score) { best = { svg: c, score }; fs.copyFileSync(cand, pngF); fs.writeFileSync(svgF, c, 'utf8'); }
    if (score >= 8) break;
  }
  try { fs.unlinkSync(cand); } catch { /* 없음 */ } if (best) svg = best.svg;
  if (!svg || !fs.existsSync(pngF)) return done('로고를 만들지 못했어요. 어떤 느낌인지 조금 더 말씀해 주세요.');
  const { nativeImage } = require('electron'); const url = 'data:image/jpeg;base64,' + nativeImage.createFromPath(pngF).toJPEG(92).toString('base64'); log('logo saved ' + path.basename(svgF));
  return done((prev ? '로고를 고쳤어요.' : '로고를 만들었어요.') + ' SVG 파일도 같이 저장했어요.\n파일: ' + pngF, { image: { prompt: req, file: pngF, dir, size: '512x512', ms: Date.now() - t0, svg: svgF } }, [{ name: path.basename(pngF), url }]);
}


// 12-14 다이어그램: 35B 가 Mermaid 코드를 쓰고, 숨은 창(diagram_render.html)에서 그려 PNG·SVG 로 저장한다. 문법 오류는 오류 문구를 돌려주고 다시 쓰게 한다.
const DIAGRAM_SYS = '너는 다이어그램 제작자다. 사용자의 요청(또는 사용자가 붙인 자료의 내용)을 Mermaid 코드 하나로만 답한다. 설명, 코드 블록 표시(```) 금지, 코드만 쓴다.\n' +
  '종류 고르기: 순서도·절차·의사결정·조직도·구조도·관계도 = flowchart TD(또는 LR). 마인드맵 = mindmap. 시간 순서·역사·연표 = timeline. 주고받는 흐름(사람/시스템 사이) = sequenceDiagram. 일정·간트 = gantt. 상태 변화 = stateDiagram-v2. 데이터 관계 = erDiagram. 클래스 구조 = classDiagram. 비율 = pie.\n' +
  '규칙: 글자는 사용자가 쓴 언어로. 노드 글자에 괄호, 따옴표, 콜론, 쉼표가 있으면 반드시 큰따옴표로 감싼다 예: A["로그인(인증)"]. flowchart 는 노드 이름을 영문 짧은 id(A, B, C1)로 쓰고 글자는 [ ] 안에. 한 그림에 노드는 25개 이하, 라벨은 한 줄 15자 안쪽으로 짧게. mindmap 은 들여쓰기로 계층을 쓰고 루트는 root((제목)) 형식. timeline 은 "title 제목" 다음 줄부터 "2020 : 사건". 색 지정(style, classDef)은 쓰지 않는다. 낱말은 한글로 온전하게 쓰고 한자나 영어 조각을 섞지 않는다(사용자가 영어로 요청한 경우만 영어). 앞 코드가 [지금 코드]로 주어지면 요청대로 고친 전체 코드를 다시 쓴다.';
let __dgWin = null;
async function renderDiagram(code, outPng, outSvg) {
  let w = null; try {
    w = new BrowserWindow({ show: false, useContentSize: true, width: 1200, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'poly-diagram' } });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', (ev) => ev.preventDefault());
    await w.loadFile(path.join(__dirname, 'diagram_render.html'));
    const r = await w.webContents.executeJavaScript('window.renderDiagram(' + JSON.stringify(String(code)) + ')');
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || '그리지 못함' };
    const W = Math.max(300, Math.min(4000, r.w)), H = Math.max(200, Math.min(4000, r.h)); const Z = Math.min(2, 4000 / Math.max(W, H)); w.webContents.setZoomFactor(Z); w.setContentSize(Math.round(W * Z), Math.round(H * Z)); await new Promise((res) => setTimeout(res, 500));
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: Math.round(W * Z), height: Math.round(H * Z) }); fs.writeFileSync(outPng, img.toPNG()); fs.writeFileSync(outSvg, r.svg, 'utf8'); return { ok: true, w: W, h: H };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; } finally { try { if (w && !w.isDestroyed()) w.destroy(); } catch { /* 이미 닫힘 */ } }
}
async function makeDiagram({ lastUser, messages, started, prevCode, source }) {
  const who = 'amber';
  const done = (t, extra, images) => { send('imgprog', { done: true }); send('delta', { text: t.replace(/\n\n?파일:[\s\S]*$/, '') }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, ...(images ? { images } : {}), meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '다이어그램', to: who, seconds: 0, via: 'rule' });
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  const req = String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 1500) + (source ? '\n\n[사용자가 붙인 자료 — 도표 내용은 이 자료에서 뽑는다]' + String(source).slice(0, 12000) : '');
  const dir = outDir('도표'); fs.mkdirSync(dir, { recursive: true }); const stamp = (() => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return z(d.getMonth() + 1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds()); })();
  const pngF = path.join(dir, 'diagram-' + stamp + '.png'), svgF = path.join(dir, 'diagram-' + stamp + '.svg'), mmdF = path.join(dir, 'diagram-' + stamp + '.mmd');
  let note = ''; let code = ''; let ok = false;
  for (let k = 0; k < 3 && !ok; k++) {
    prog(15 + k * 25, k ? '도표를 다시 쓰는 중' : '도표 구조를 쓰는 중');
    let txt = ''; try { const r2 = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: [{ role: 'system', content: DIAGRAM_SYS }, { role: 'user', content: (prevCode ? '[지금 코드]\n' + prevCode.slice(0, 6000) + '\n\n[고쳐 달라는 요청] ' : '[요청] ') + req + (note ? '\n\n[앞 시도의 문제 — 이번에는 피해라] ' + note : '') }], max_tokens: 3000, temperature: k ? 0.3 : 0.15, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); if (r2.ok) txt = String((await r2.json()).choices?.[0]?.message?.content || ''); } catch (e) { if (e && e.name === 'AbortError') throw e; note = '응답 실패'; continue; }
    const fm = /```(?:mermaid)?\s*([\s\S]*?)```/i.exec(txt); code = (fm ? fm[1] : txt).trim().replace(/\uFFFD/g, '');
    if (!code || code.length < 12) { note = '코드가 비어 있음'; continue; }
    { const ko = /[가-힣]/.test(req); const reqW = new Set((req.match(/[A-Za-z]{3,}/g) || []).map((x) => x.toLowerCase())); const bad = ko ? [...new Set((code.replace(/\b(flowchart|graph|mindmap|timeline|sequenceDiagram|gantt|stateDiagram|erDiagram|classDiagram|pie|root|title|section|participant|actor|TD|LR|TB|RL|dateFormat|axisFormat|end|subgraph|class|state|note|loop|alt|opt|else|as|of|over|left|right|autonumber|showData)\b/g, '').match(/[A-Za-z]{4,}/g) || []).filter((x) => !reqW.has(x.toLowerCase())))] : []; if (bad.length && k < 2) { note = '한글 도표에 영어 조각이 섞였음: ' + bad.slice(0, 5).join(', ') + ' — 모두 온전한 한글 낱말로 바꿔라'; log('diagram retry ' + k + ': ' + note); continue; } }
    prog(40 + k * 20, '그림으로 그리는 중'); const rr = await renderDiagram(code, pngF, svgF);
    if (rr.ok) { ok = true; fs.writeFileSync(mmdF, code, 'utf8'); } else { note = 'Mermaid 문법 오류: ' + rr.error; log('diagram retry ' + k + ': ' + rr.error.slice(0, 160)); }
  }
  if (!ok) { log('diagram failed final: ' + note.slice(0, 200)); return done('도표를 그리지 못했어요. 어떤 도표인지, 항목이 무엇인지 조금 더 구체적으로 말씀해 주세요.'); }
  const { nativeImage } = require('electron'); const ni = nativeImage.createFromPath(pngF); const sz = ni.getSize(); const shown = sz.width > 1400 ? ni.resize({ width: 1400 }) : ni; const url = 'data:image/jpeg;base64,' + shown.toJPEG(92).toString('base64'); log('diagram saved ' + path.basename(pngF) + ' ' + Math.round((Date.now() - t0) / 1000) + 's');
  return done((prevCode ? '도표를 고쳤어요.' : '도표를 만들었어요.') + ' PNG 와 SVG 파일을 같이 저장했어요. 고치고 싶은 곳은 말로 알려 주세요.\n파일: ' + pngF, { image: { prompt: req, file: pngF, dir, size: sz.width + 'x' + sz.height, ms: Date.now() - t0, svg: svgF, diagram: mmdF } }, [{ name: path.basename(pngF), url }]);
}
// 12-14 문서 만들기: 35B 가 발표 자료(pptx)·워드(docx)·엑셀(xlsx) 내용을 JSON 으로 쓰고, doc_run.py 가 파일로 만든다. 고쳐 달라는 말이면 앞 명세를 같이 준다.
const DOC_SYS = '너는 문서 제작자다. 사용자의 요청을 문서 파일의 내용으로 바꿔 JSON 한 덩어리로만 답한다(설명, 코드 블록 표시 금지). 문서 종류를 type 으로 고른다: "pptx"(발표 자료·슬라이드), "docx"(보고서·이력서·기획서·안내문·편지 등 글 문서), "xlsx"(표·가계부·일정표·명단·계산표). 사용자가 말한 언어로 쓴다. 내용은 실제로 쓸 수 있게 구체적으로 채운다(빈 칸, 예시 문구, "내용을 입력하세요" 금지). 모르는 사실(실제 이름, 숫자)은 지어내지 말고 [이름]처럼 대괄호로 비워 둔다. 역사·과학·통계 같은 사실은 확실히 아는 것만 쓰고, 확실하지 않은 연도·인물·수치는 쓰지 말고 일반적인 설명으로 대신한다.\n' +
  'pptx 형식: {"type":"pptx","title":"제목","subtitle":"부제","color":"2F5D8A","slides":[{"title":"슬라이드 제목","bullets":["짧은 문장 3~5개"],"right_bullets":["두 칸 비교일 때만"],"table":[["머리글","머리글"],["값","값"]],"notes":"발표자 메모"}]}. 슬라이드는 표지를 포함해 요청한 장수와 같게(말이 없으면 8장 안팎. 표지는 title 과 subtitle 로 자동 생성되니 slides 에는 표지를 빼고 요청 장수-1 개만 쓴다), 불릿은 한 줄 25자 안쪽, 한 슬라이드에 7개 이하. 표를 쓰는 슬라이드는 bullets 를 3개 이하로. 마지막 슬라이드는 정리나 질문 받기.\n' +
  'docx 형식: {"type":"docx","title":"제목","subtitle":"부제(선택)","blocks":[{"h1":"큰 제목"},{"h2":"작은 제목"},{"p":"문단"},{"bullets":["항목"]},{"numbered":["순서 항목"]},{"table":[["머리글","머리글"],["값","값"]]},{"pagebreak":true}]}.\n' +
  'xlsx 형식: {"type":"xlsx","sheets":[{"name":"시트 이름","rows":[["머리글","머리글"],["값",123],["합계","=SUM(B2:B5)"]],"total_row":true,"chart":{"type":"bar|line|pie","title":"차트 제목"}}]}. 첫 줄은 머리글, 숫자는 따옴표 없이 숫자로, 합계나 계산은 엑셀 수식 문자열("=SUM(B2:B5)")로 쓴다. 사용자가 직접 채울 양식을 달라고 하면 입력 칸은 빈 문자열(\"\")로 두고 합계 칸만 수식으로 채운다. 차트는 숫자 열이 있고 보여 줄 가치가 있을 때만 넣고, 합계 줄이 있으면 total_row 를 true 로.\n' +
  '[앞 명세]가 주어지면 그것을 사용자의 요청대로 고친 전체 JSON 을 다시 쓴다(요청과 상관없는 부분은 그대로).';
function docReady() { try { return fs.existsSync(path.join(ROOT, 'runtime_cad', 'Scripts', 'python.exe')) && fs.existsSync(path.join(__dirname, 'doc_run.py')); } catch { return false; } }
async function makeDoc({ lastUser, messages, started, prevSpec, source, images: docImgs }) {
  const who = 'amber';
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t.replace(/\n\n?파일:[\s\S]*$/, '') }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '문서 만들기', to: who, seconds: 0, via: 'rule' });
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  const req = String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 1500) + (source ? '\n\n[사용자가 첨부한 자료 — 문서 내용은 이 자료에 있는 사실만 쓰고 자료에 없는 숫자나 이름은 지어내지 마라. 자료가 길면 핵심만 추려라]' + String(source).slice(0, 14000) : '');
  const wantImg = /(그림|이미지|사진|일러스트|삽화|그래픽)/.test(String(lastUser)); const ig = wantImg ? (global.__imagegen || (global.__imagegen = require('./imagegen').create({ root: ROOT, log, getOutDir: genDir }))) : null; const imgOk = !!(ig && ig.ready());
  const dir = outDir('문서'); fs.mkdirSync(dir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let note = ''; let spec = null; let outFile = null; let res = null;
  for (let k = 0; k < 3 && !res; k++) {
    prog(10 + k * 25, k ? '내용을 다시 쓰는 중' : '문서 내용을 쓰는 중'); spec = null; if (note) log('doc retry ' + k + ': ' + note);
    try {
      const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: [{ role: 'system', content: DOC_SYS + (imgOk ? '\n사용자가 그림을 넣어 달라고 했다: pptx 슬라이드 중 그림이 어울리는 최대 4장에 "image":"그릴 내용을 영어로 짧게(12단어 이내, 글자 없는 그림)" 필드를 추가하고, 그 슬라이드는 bullets 를 4개 이하로 한다.' : '') }, { role: 'user', content: (() => { const tx = (prevSpec ? '[앞 명세]\n' + JSON.stringify(prevSpec).slice(0, 14000) + '\n\n[고쳐 달라는 요청] ' : '[요청] ') + req + (docImgs && docImgs.length ? '\n\n[붙인 사진] 사진에 보이는 글자와 숫자를 그대로 옮겨 표로 만든다. 읽기 어려운 칸은 빈 문자열로 두고 지어내지 않는다.' : '') + (note ? '\n\n[앞 시도의 문제 — 이번에는 피해라] ' + note : ''); return docImgs && docImgs.length ? [...docImgs.slice(0, 3).map((u) => ({ type: 'image_url', image_url: { url: typeof u === 'string' ? u : (u && u.url) || u } })), { type: 'text', text: tx }] : tx; })() }], max_tokens: 9000, temperature: k ? 0.3 : 0.2, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
      if (r.ok) { const t = String((await r.json()).choices?.[0]?.message?.content || ''); const mm = /\{[\s\S]*\}/.exec(t); if (mm) spec = JSON.parse(mm[0]); }
    } catch (e) { if (e && e.name === 'AbortError') throw e; note = 'JSON 문법 오류. 따옴표와 쉼표를 지켜서 다시 써라'; log('doc json error: ' + String(e.message || e).slice(0, 120)); continue; }
    const ty = spec && String(spec.type || '').toLowerCase();
    if (!spec || !['pptx', 'docx', 'xlsx'].includes(ty)) { note = 'type 이 pptx, docx, xlsx 중 하나여야 함'; continue; }
    const items = ty === 'pptx' ? (spec.slides || []).length : ty === 'docx' ? (spec.blocks || []).length : (spec.sheets || []).length;
    if (!items) { note = (ty === 'pptx' ? 'slides' : ty === 'docx' ? 'blocks' : 'sheets') + ' 가 비어 있음'; continue; }
    { const wm = /(\d{1,2})\s*(?:장|페이지|슬라이드)/.exec(String(lastUser)); if (ty === 'pptx' && wm && k < 1 && (spec.slides || []).length + 1 !== Number(wm[1]) && Number(wm[1]) >= 2) { note = '표지를 포함해 ' + wm[1] + '장이어야 하니 slides 는 정확히 ' + (Number(wm[1]) - 1) + '개'; continue; } }
    if (/\uFFFD/.test(JSON.stringify(spec))) {
      if (k < 2) { note = '깨진 글자(�)가 섞여 있음. 모든 낱말을 온전하게 다시 써라'; continue; }
      // 마지막 시도: 깨진 글자가 든 항목은 버린다(깨진 낱말을 파일에 남기지 않는다)
      const bad = (x) => typeof x === 'string' && /\uFFFD/.test(x); let dropped = 0;
      const clean = (o) => { if (Array.isArray(o)) return o.filter((x) => { if (bad(x)) { dropped++; return false; } return true; }).map(clean); if (o && typeof o === 'object') { for (const key of Object.keys(o)) { if (bad(o[key])) { dropped++; delete o[key]; } else o[key] = clean(o[key]); } } return o; };
      spec = clean(spec); log('doc: 깨진 글자 항목 ' + dropped + '개 버림'); if (ty === 'pptx') spec.slides = (spec.slides || []).filter((sd) => sd && sd.title);
    }
    spec.type = ty; const safe = String(spec.title || (spec.sheets && spec.sheets[0] && spec.sheets[0].name) || '문서').replace(/[\\/:*?"<>|\r\n]/g, ' ').trim().slice(0, 40) || '문서';
    outFile = path.join(dir, safe + '-' + (() => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return z(d.getMonth() + 1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()); })() + '.' + ty); const sf = outFile + '.spec.json'; fs.writeFileSync(sf, JSON.stringify(spec), 'utf8');
    if (imgOk && ty === 'pptx') {
      const todo = (spec.slides || []).filter((sd) => sd && typeof sd.image === 'string' && sd.image.trim() && !sd.image_file).slice(0, 4); let gi = 0;
      if (todo.length) { try { await killServer(); } catch { /* 없음 */ } const idir = path.join(dir, 'doc-img'); fs.mkdirSync(idir, { recursive: true });
        for (const sd of todo) { gi++; prog(30 + 15 * gi / todo.length, '슬라이드 그림 만드는 중 (' + gi + '/' + todo.length + ')');
          try { const gr = await ig.generate({ prompt: String(sd.image).slice(0, 200) + ', clean flat illustration, soft colors, no text, no letters', width: 768, height: 512, steps: Math.max(1, Math.min(12, QIMG_STEPS[CUR_QUALITY] || 6)), signal: aborter ? aborter.signal : undefined }); const dst = path.join(idir, stamp + '-' + gi + '.png'); fs.copyFileSync(gr.file, dst); sd.image_file = dst; }
          catch (e) { if (e && e.name === 'AbortError') throw e; log('doc image failed: ' + String(e.message || e).slice(0, 120)); } } }
      fs.writeFileSync(sf, JSON.stringify(spec), 'utf8');
    }
    prog(45 + k * 15, '파일로 만드는 중');
    const out = await new Promise((resolve) => { const p = require('child_process').spawn(path.join(ROOT, 'runtime_cad', 'Scripts', 'python.exe'), ['-I', '-X', 'utf8', path.join(__dirname, 'doc_run.py'), '--spec', sf, '--out', outFile], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { o += d; }); const tm = setTimeout(() => { try { p.kill(); } catch { /* 끝남 */ } }, 120000); p.on('error', (e) => { clearTimeout(tm); resolve(String(e.message)); }); p.on('close', () => { clearTimeout(tm); resolve(o); }); });
    const mr = /RESULT (\{.*\})/.exec(out); if (mr && fs.existsSync(outFile)) { try { res = JSON.parse(mr[1]); } catch { /* 아래 */ } }
    if (!res) { note = (/ERROR[^\n]*/.exec(out) || [String(out).slice(-200)])[0]; log('doc build failed: ' + note); }
  }
  if (!res) log('doc failed final: ' + note + ' | spec=' + JSON.stringify(spec || null).slice(0, 300));
  if (!res) return done('문서를 만들지 못했어요. 어떤 문서인지 조금 더 구체적으로 말씀해 주세요.');
  log('doc saved ' + path.basename(outFile) + ' ' + Math.round((Date.now() - t0) / 1000) + 's');
  const label = res.type === 'pptx' ? '발표 자료' : res.type === 'docx' ? '문서' : '엑셀 표';
  const cnt = res.type === 'pptx' ? ' 슬라이드 ' + res.slides + '장.' : res.type === 'xlsx' ? ' 시트 ' + (res.sheets || []).length + '개.' : '';
  return done((prevSpec ? label + '를 고쳤어요.' : label + '를 만들었어요.') + cnt + ' 고치고 싶은 곳은 말로 알려 주세요.\n파일: ' + outFile, { doc: { file: outFile, type: res.type, name: path.basename(outFile) } });
}
// 12-13 음악/배경음악: ACE-Step 1.5 turbo(MIT)가 이 컴퓨터 안에서 가사 없는 연주곡을 만든다. 35B 가 요청을 악기·빠르기·분위기를 구체적으로 적은 영어 설명으로 바꾼다. 그래픽 메모리를 쓰므로 35B 를 내리고 돌린다.
const MUSIC_PY = () => path.join(ROOT, 'runtime_music', 'Scripts', 'python.exe');
function musicFineReady() { try { return fs.existsSync(path.join(ROOT, 'runtime_music', 'models', 'ace', 'acestep-5Hz-lm-0.6B', 'config.json')); } catch { return false; } }
function musicReady() { try { return fs.existsSync(MUSIC_PY()) && fs.existsSync(path.join(ROOT, 'runtime_music', 'models', 'ace', 'acestep-v15-turbo')) && fs.existsSync(path.join(ROOT, 'runtime_music', 'src', 'ace', 'acestep')) && fs.existsSync(path.join(__dirname, 'music_run.py')); } catch { return false; } }
const MUSIC_LANGS = ['ar','az','bg','bn','ca','cs','da','de','el','en','es','fa','fi','fr','he','hi','hr','hu','id','is','it','ja','ko','la','lt','ms','nl','no','pl','pt','ro','ru','sk','sr','sv','sw','ta','te','th','tl','tr','uk','ur','vi','yue','zh'];
const SFX_SYS = '너는 효과음 제작자다. 사용자가 원하는 효과음을 효과음 생성 모델에 줄 영어 설명으로 바꿔라. 정확히 한 줄 JSON 으로만 답한다: {"caption":"영어 설명","seconds":숫자}. caption 은 오디오 자막처럼 짧고 평범한 영어 한 문장(6~12 단어)이다. 예: "A heavy wooden door slams shut", "A sword swishes through the air", "Footsteps on gravel". 사용자가 말한 재질(나무, 철, 돌)과 소리의 종류를 그대로 단어로 넣고, 분위기 수식어, 마이크 위치, 울림 설명, 음악 관련 말은 넣지 않는다. seconds 는 소리가 실제로 나는 길이(1~8초)다.';
const MUSIC_SYS = '노래 목소리는 사용자가 말한 대로 caption 에 그대로 쓴다(남자 목소리는 "male vocal", 여자는 "female vocal", 아이는 "child vocal", 남녀 듀엣은 "male and female duet", 합창은 "choir"). 말하지 않았으면 노래 분위기에 맞게 고르되 caption 에 한 가지만 쓴다. 가사는 그 나라 말로 뜻이 통하는 실제 문장이어야 한다. 지어낸 말, 소리 흉내, 같은 단어만 되풀이하는 가사는 금지이고 줄마다 서로 다른 단어와 이미지를 써라. 이어 늘리기이고 [앞 곡 가사]가 주어지면 vocals 는 true, language 는 앞 곡과 같게, lyrics 에는 앞 가사를 한 글자도 바꾸지 말고 그대로 먼저 쓰고 그 뒤에 새 구간(후렴이나 마지막 구간) 줄만 덧붙여라. 덧붙이는 줄 수는 extend_seconds ÷ 7 이하, seconds 는 앞 곡 길이 + extend_seconds. 너는 음악 프로듀서다. 사용자가 원하는 가사 없는 음악을 음악 생성 모델에 줄 영어 설명으로 바꿔라. 정확히 한 줄 JSON 으로만 답한다: {"caption":"영어 설명","seconds":숫자,"bpm":숫자}. caption 은 장르, 분위기, 쓰는 악기, 빠르기, 음색을 구체적으로 한 문장 안에 쓴다(120단어 이내). 악기는 사용자가 말한 것만 쓴다: 하나만 말했으면 그 악기만, 여러 개 말했으면 말한 악기를 모두 쓰고 caption 에 "played only by 악기들, no other instruments" 를 넣는다. 사용자가 악기를 말하지 않았을 때만 어울리는 악기 1~3개를 직접 고르고(예: felt piano, nylon guitar), 말하지 않은 악기를 덧붙이지 않는다. "epic", "cinematic masterpiece", "ethereal" 같은 흔한 꾸밈말은 쓰지 말고 요청에 없는 장면을 덧붙이지 않는다. 사용자가 가사 있는 노래("노래 불러줘", "가사 있는", "보컬", "노래 만들어줘" 처럼 사람이 부르는 곡)를 원할 때만 JSON 에 "vocals":true, "language":언어 코드 하나(한국어 ko, 영어 en, 일본어 ja, 중국어 zh, 스페인어 es, 프랑스어 fr, 독일어 de, 포르투갈어 pt, 이탈리아어 it, 러시아어 ru, 힌디어 hi, 아랍어 ar, 태국어 th, 베트남어 vi, 인도네시아어 id, 튀르키예어 tr 등 요청한 언어, 말이 없으면 요청 문장의 언어), "lyrics":가사 문자열을 더하고 caption 에 보컬 종류를 영어로 쓴다(예: soft female vocal). 가사는 정해진 언어로 쓰고 [Verse], [Chorus], [Verse], [Chorus], [Outro] 같은 구간 표시를 넣고 전체 줄 수는 곡 길이에 맞춰 적게 쓴다(초 ÷ 7 줄 이하, 90초면 12줄 이하, 60초면 8줄 이하, 한 구간은 2~4줄, 한 줄은 짧게 한 호흡으로 부를 만큼만). 구간은 한 곡에 4~5개까지, 한 구간은 2~4줄로 쓰며 주제는 요청 그대로 따른다(없는 이야기를 지어내 길게 쓰지 마라). 사용자가 가사를 직접 주면 그대로 쓴다. 그 밖에는 vocals 를 쓰지 않고 가사나 목소리는 넣지 않는다. 요청에 쓴 분위기 낱말(잔잔한, 신나는, 포근한 등)을 그대로 따르고, 날씨나 장소 때문에 우울하거나 어두운 분위기로 바꾸지 않는다. seconds 는 요청에 길이가 있으면 그 초(10~180), 없으면 배경음악 30, "한 곡"·"제대로 된 곡"·"노래처럼"이거나 가사 있는 노래면 90, 짧은 소리·효과음이면 10. seconds 가 60 이상이면 caption 끝에 구성을 영어로 덧붙인다(예: "clear structure: quiet intro, main theme, a variation of the main theme with fuller playing, then a calm ending"). bpm 은 요청한 분위기에 맞는 값(40~200). JSON 에 "variants":[영어 짧은 구 2개]도 더한다: 후보 곡들이 서로 조금씩 다른 느낌이 되도록 caption 에 덧붙일 구이다(예: "slightly slower and more intimate, softer dynamics", "a little brighter with a steadier groove"). 악기는 바꾸거나 더하지 말고 속도, 세기, 분위기, 리듬감만 바꾼다. 앞 곡 정보가 주어지면 JSON 에 "mode" 를 더한다: "extend"("더 길게", "이어서", "뒤에 더 붙여" 처럼 앞 곡을 그대로 두고 뒤로 늘리기, 이때 "extend_seconds" 10~90 도 적고 caption 은 앞 곡 설명 그대로), "variation"("다른 느낌으로", "악기 바꿔", "더 빠르게", "더 차분하게" 처럼 같은 곡 설명에서 요청만 바꿔 새로 만들기, caption 은 앞 곡 설명에서 바뀐 부분만 고쳐 다시 쓴다), 새로 만드는 요청이면 "new".';
// 12-14 부른 노래가 가사와 얼마나 맞는지: 완성된 곡을 whisper 로 받아쓰고 가사와 순서대로 비교(최장 공통 부분열 비율). 가사 빠짐이 적은 후보를 고르는 데 쓴다.
async function lyricCoverage(wavFile, lyrics, lang) {
  try {
    const exeC = path.join(ROOT, 'runtime_whisper_cuda', 'Release', 'whisper-cli.exe'), exeP = path.join(ROOT, 'runtime_whisper', 'Release', 'whisper-cli.exe'); const mdl = path.join(ROOT, 'models', 'whisper', 'ggml-large-v3-turbo-q5_0.bin');
    const exe = fs.existsSync(exeC) ? exeC : exeP; if (!fs.existsSync(exe) || !fs.existsSync(mdl)) return null;
    const ff = require('./videoedit').findFfmpeg(); if (!ff) return null; const w16 = wavFile.replace(/\.wav$/, '.w16.wav');
    await new Promise((res) => require('child_process').execFile(ff, ['-y', '-i', wavFile, '-ar', '16000', '-ac', '1', w16], { windowsHide: true, timeout: 60000 }, () => res()));
    const txt = await new Promise((res) => { const c = require('child_process').execFile(exe, ['-m', mdl, '-f', w16, '-l', lang === 'yue' ? 'zh' : lang, '-nt', '-t', '6'], { windowsHide: true, timeout: 240000, maxBuffer: 1 << 24, cwd: path.dirname(exe) }, (e, so) => res(e ? '' : String(so))); if (aborter) aborter.signal.addEventListener('abort', () => { try { c.kill(); } catch { /* 끝남 */ } }, { once: true }); });
    try { fs.unlinkSync(w16); } catch { /* 없음 */ }
    const norm = (t) => String(t).replace(/\[[^\]]*\]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); const a = [...norm(lyrics)], b = [...norm(txt)]; if (!a.length || !b.length) return 0;
    let prev = new Array(b.length + 1).fill(0); for (let i = 1; i <= a.length; i++) { const cur = [0]; for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]); prev = cur; }
    return Math.round(prev[b.length] / a.length * 100) / 100;
  } catch (e) { log('lyric coverage failed: ' + e.message); return null; }
}
async function makeMusic({ lastUser, messages, started, prev, sfx }) {
  const who = 'amber'; const os = require('os');
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t.replace(/\n\n?파일:[\s\S]*$/, '') }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: sfx ? '효과음 만들기' : '음악 만들기', to: who, seconds: 0, via: 'rule' });
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  if (!sfx) await askQuality('음악', '길이와 후보 수가 달라져요.');
  prog(5, sfx ? '소리 설명을 쓰는 중' : '곡 설명을 쓰는 중'); let plan = null;
  for (let k = 0; k < 3 && !plan; k++) { // 낱말이 깨지거나 되풀이되는 설명은 버리고 다시 쓴다
    try { const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: [{ role: 'system', content: sfx ? SFX_SYS : MUSIC_SYS }, { role: 'user', content: (prev ? '[앞 곡 설명] ' + String(prev.caption).slice(0, 500) + '\n[앞 곡 길이] ' + prev.secs + '초\n' + (prev.lyrics ? '[앞 곡 가사]\n' + String(prev.lyrics).slice(0, 900) + '\n' : '') + '[요청] ' : '') + String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 500) }], max_tokens: 1200, temperature: k ? 0.3 : 0.1, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); if (r.ok) { const t = String((await r.json()).choices?.[0]?.message?.content || ''); const m = /\{[\s\S]*\}/.exec(t); if (m) { const p = JSON.parse(m[0]); if (p.vocals === true && typeof p.lyrics === 'string' && String(p.language) === 'ko') { const ls = p.lyrics.split(/\n/); const keep = ls.filter((l) => !/[\u4e00-\u9fff\uFFFD]|[ㄱ-ㅎㅏ-ㅣ]{2,}/.test(l)); if (keep.length < ls.length && keep.filter((l) => l.trim() && !/^\s*\[/.test(l)).length >= 4) { log('music lyrics: 한국어 가사에서 한자·깨진 글자 줄 ' + (ls.length - keep.length) + '개 제거'); p.lyrics = keep.join('\n'); } } if (p.vocals === true && typeof p.lyrics === 'string') { const mx = Math.max(4, Math.round(Number(p.seconds || (prev ? prev.secs : 90)) / 6.5)); const ls = p.lyrics.split(/\n/); let n = ls.filter((l) => l.trim() && !/^\s*\[/.test(l)).length; if (n > mx && n <= mx + 6) { const out = ls.slice(); for (let i = out.length - 1; i >= 0 && n > mx; i--) { if (out[i].trim() && !/^\s*\[/.test(out[i])) { out.splice(i, 1); n--; } } p.lyrics = out.filter((l, i, a2) => !( /^\s*\[/.test(l) && (i === a2.length - 1 || /^\s*\[/.test(a2[i + 1] || '')))).join('\n'); log('music lyrics: 줄 수를 ' + mx + '줄로 줄임'); } } const ws = String(p.caption || '').toLowerCase().match(/[a-z0-9-]+/g) || []; const cnt = {}; ws.forEach((w) => { if (w.length > 3) cnt[w] = (cnt[w] || 0) + 1; }); const lyNs = String(p.lyrics || '').split(/\n/).filter((l) => l.trim() && !/^\s*\[/.test(l)).length; const lyUniq = new Set((String(p.lyrics || '').toLowerCase().match(/[\p{L}]+/gu) || [])).size; const lyBad = p.vocals === true && (lyNs >= 4 && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(String(p.lyrics)) && lyUniq < lyNs * 2.2 || !String(p.lyrics || '').trim() || String(p.lyrics).split(/\n/).filter((l) => l.trim() && !/^\s*\[/.test(l)).length > Math.max(4, Math.round(Number(p.seconds || (prev ? prev.secs : 90)) / 6.5)) || /[\uFFFD\u0000-\u0008]/.test(String(p.lyrics)) || /[ㄱ-ㅎㅏ-ㅣ]{2,}/.test(String(p.lyrics)) || /[\u4e00-\u9fff]/.test(String(p.lyrics)) && String(p.language) === 'ko'); if (p.caption && ws.length >= 5 && !Object.values(cnt).some((n) => n >= 3) && !/[^\x00-\x7f]/.test(p.caption) && !lyBad) plan = p; else log('music plan rejected: ' + String(p.caption).slice(0, 80) + (lyBad ? ' (가사 문제: 줄 ' + String(p.lyrics || '').split(/\n/).filter((l) => l.trim() && !/^\s*\[/.test(l)).length + ', 한자 ' + /[\u4e00-\u9fff]/.test(String(p.lyrics)) + ', 자모 ' + /[ㄱ-ㅎㅏ-ㅣ]{2,}/.test(String(p.lyrics)) + ', 깨짐 ' + /[\uFFFD]/.test(String(p.lyrics)) + ') ' + JSON.stringify(String(p.lyrics || '').slice(0, 160)) : '')); } } }
    catch (e) { if (e && e.name === 'AbortError') throw e; log('music plan failed: ' + e.message); } }
  if (plan && plan.caption && plan.vocals) plan.caption = String(plan.caption).replace(/,?\s*no other instruments\.?/i, '') + ', clear prominent lead vocal in the front of the mix, every lyric line is sung clearly and in order';
  if (!plan || !plan.caption) return done(sfx ? '소리 설명을 만들지 못했어요. 어떤 소리인지 조금 더 말씀해 주세요.' : '곡 설명을 만들지 못했어요. 어떤 분위기인지 조금 더 말씀해 주세요.');
  const sfxSecs = sfx ? Math.max(1, Math.min(8, Math.round(Number(plan.seconds) || 3))) : 0; if (sfx) plan.caption = 'sound effect: ' + String(plan.caption).replace(/\.$/, '') + ', one isolated sound effect recording, no music, no melody, no vocals, no beat';
  const mode0 = prev && /extend|variation/.test(String(plan.mode)) ? String(plan.mode) : 'new'; const lyricExtend = mode0 === 'extend' && !!(prev && prev.lyrics); const mode = lyricExtend ? 'new' : mode0; const extSecs = Math.max(10, Math.min(90, Math.round(Number(plan.extend_seconds) || 30))); const secs = sfx ? 10 : mode === 'variation' && prev && prev.secs ? Math.max(10, Math.min(180, Math.round(prev.secs))) : lyricExtend ? Math.min(180, prev.secs + extSecs) : mode === 'extend' ? Math.min(180, prev.secs + extSecs) : Math.max(10, Math.min(180, Math.round(Number(plan.seconds) || (prev ? prev.secs : 30)))); const bpm = Math.max(40, Math.min(200, Math.round(Number(plan.bpm) || 0))); const lyr = (() => { if (mode === 'variation' && prev && prev.lyrics) return String(prev.lyrics).trim(); if (lyricExtend) { const pl = String(plan.lyrics || '').trim(); const old = String(prev.lyrics).trim(); const first = old.split(/\n/).find((l) => l.trim() && !/^\s*\[/.test(l)); if (plan.vocals === true && pl && first && pl.includes(first.trim())) return pl; const tail = old.split(/\n/).filter((l) => l.trim() && !/^\s*\[/.test(l)).slice(-Math.max(2, Math.round(extSecs / 7))); return old + '\n[Outro]\n' + tail.join('\n'); } if (mode === 'extend' && prev && prev.lyrics) { const all = String(prev.lyrics).split(/\n/).filter((l) => l.trim()); const need = Math.max(2, Math.round(extSecs / 6.5)); const out = []; let n = 0; for (let i = all.length - 1; i >= 0 && n < need; i--) { out.unshift(all[i]); if (!/^\s*\[/.test(all[i])) n++; } if (out.length && !/^\s*\[/.test(out[0])) out.unshift('[Chorus]'); return out.join('\n'); } return plan.vocals === true && String(plan.lyrics || '').trim() ? String(plan.lyrics).trim() : ''; })(); const lang = (mode === 'extend' || mode === 'variation' || lyricExtend) && prev && prev.lang ? prev.lang : (MUSIC_LANGS.includes(String(plan.language)) ? String(plan.language) : (prev && prev.lang) || 'ko'); log((lyr ? 'music lyrics(' + lang + '): ' + lyr.replace(/\s+/g, ' ').slice(0, 120) + '\n' : '') + 'music plan: ' + String(plan.caption).slice(0, 160) + ' | ' + secs + 's bpm=' + bpm + ' mode=' + mode);
  if (mode0 === 'extend' && prev && prev.secs >= 178) return done('이 곡은 이미 가장 긴 길이(약 3분)예요. 더 늘릴 수는 없어요. 다른 느낌으로 다시 만들거나, 새 곡을 따로 만들어 드릴 수 있어요.');
  const dir = outDir('음악'); fs.mkdirSync(dir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const wav = path.join(dir, 'music-' + stamp + '.wav'), mp3 = path.join(dir, 'music-' + stamp + '.mp3');
  try { killServer(); } catch { /* 없음 */ }
  prog(10, '음악 모델 불러오는 중');
  const inst = !sfx && !lyr && mode !== 'extend'; // 12-16 연주곡: 무거운 모델·구성 계획 모델은 느리기만 하고 점수가 안 올라서(8곡씩 비교), 빠른 모델(shift 3)로 후보를 많이 만들어 평가 점수로 고른다
  const fineOn = !sfx && !inst && CUR_QUALITY === 'fine' && musicFineReady() && mode !== 'extend'; const nCand = sfx ? 3 : inst ? { fast: 2, normal: 4, fine: 8 }[CUR_QUALITY] || 4 : fineOn ? 3 : (lyr && mode !== 'extend' ? 2 : 1);
  const rr = await new Promise((resolve) => { const sfxOk = sfx && fs.existsSync(path.join(ROOT, 'models', 'tangoflux', 'tangoflux.safetensors')) && fs.existsSync(path.join(ROOT, 'models', 'flan-t5-large', 'model.safetensors')); const sfxPrompt = String(plan.caption).replace(/^sound effect:\s*/i, '').replace(/,?\s*one isolated sound effect recording.*$/i, '').slice(0, 300); const args = sfxOk ? ['-I', '-X', 'utf8', path.join(__dirname, 'sfx_run.py'), '--prompt', sfxPrompt, '--seconds', String(sfxSecs), '--out', wav, '--count', '3', '--model', path.join(ROOT, 'models', 'tangoflux'), '--t5', path.join(ROOT, 'models', 'flan-t5-large')] : ['-I', '-X', 'utf8', path.join(__dirname, 'music_run.py'), '--caption', String(plan.caption).slice(0, 500), '--duration', String(secs), '--out', wav, '--count', String(nCand)]; const baseLen = sfxOk ? args.length : -1; if (fineOn) args.push('--fine'); if (inst) args.push('--shift', '3'); if (sfx) args.push('--sfx', String(sfxSecs)); { const vs = (Array.isArray(plan.variants) ? plan.variants : []).map((x) => String(x || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 120)).filter((x) => x.length > 8).slice(0, 2); const caps = [String(plan.caption).slice(0, 500), ...vs.map((v) => (String(plan.caption).slice(0, 380) + ', ' + v).slice(0, 500))]; const cf = wav.replace(/\.wav$/, '.captions.json'); fs.writeFileSync(cf, JSON.stringify(caps), 'utf8'); args.push('--captions', cf); }
    if (lyr) { const lf = wav.replace(/\.wav$/, '.lyrics.txt'); fs.writeFileSync(lf, lyr, 'utf8'); args.push('--lyrics', lf, '--lang', lang); const wc = path.join(ROOT, 'runtime_whisper_cuda', 'Release', 'whisper-cli.exe'), wp = path.join(ROOT, 'runtime_whisper', 'Release', 'whisper-cli.exe'); let ffw = null; try { ffw = require('./videoedit').findFfmpeg(); } catch { /* 없음 */ } if (ffw) if (fs.existsSync(path.join(ROOT, 'runtime_music', 'models', 'ace', 'acestep-v15-sft', 'model.safetensors'))) args.push('--model', 'acestep-v15-sft', '--steps', '40', '--guidance', '7');
    args.push('--whisper', wp, '--wmodel', path.join(ROOT, 'models', 'whisper', 'ggml-large-v3-turbo-q5_0.bin'), '--ffmpeg', ffw, '--retries', '5', '--target', '0.97'); } if (mode === 'extend') args.push('--src', prev.wav, '--extend', String(extSecs)); if (bpm) args.push('--bpm', String(bpm)); if (sfxOk) args.length = baseLen; log('music args: ' + args.filter((x, i) => !/^(--caption|--lyrics)$/.test(String(args[i - 1] || ''))).join(' ').slice(0, 600)); const p = require('child_process').spawn(MUSIC_PY(), args, { windowsHide: true, cwd: path.join(ROOT, 'runtime_music'), env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }); let out = '', buf = ''; const tm = setTimeout(() => { try { p.kill(); } catch { /* 끝남 */ } }, (lyr ? 100 : 20) * 60 * 1000);
    const onD = (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); out = (out + l + '\n').slice(-30000); const m = /^PROGRESS (\d+) (.*)$/.exec(l); if (m) prog(10 + Number(m[1]) * 0.8, m[2]); else if (/^(LYRIC|HEARD|WARN) /.test(l)) log('music ' + l); } };
    p.stdout.on('data', onD); p.stderr.on('data', (d) => { out = (out + String(d)).slice(-30000); }); const ab = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (aborter) { if (aborter.signal.aborted) ab(); else aborter.signal.addEventListener('abort', ab, { once: true }); }
    p.on('error', (e) => { clearTimeout(tm); resolve({ out: String(e.message) }); }); p.on('close', (code) => { clearTimeout(tm); resolve({ out, code }); }); });
  if (aborter && aborter.signal.aborted) throw Object.assign(new Error('abort'), { name: 'AbortError' });
  let mres = null; try { const mms = [...String(rr.out || '').matchAll(/RESULT (\{.*\})/g)]; const mm = mms.length ? mms[mms.length - 1] : null; if (mm) mres = JSON.parse(mm[1]); } catch { /* 아래에서 실패 처리 */ }
  if (mres && mres.partial) log('music partial result only (python exit ' + rr.code + '): ' + String(rr.out || '').replace(/RESULT \{.*\}/g, '').slice(-500));
  if (!mres || !mres.files || !mres.files.length || !fs.existsSync(mres.files[mres.best].file)) { const er = (/ERROR[^\n]*/.exec(rr.out || '') || [''])[0]; log('music failed (exit ' + rr.code + '): ' + String(rr.out || '').replace(/\r/g, '\n').split('\n').filter((x) => x.trim() && !/it\/s\]|s\/it\]/.test(x)).join(' | ').slice(-900)); return done('음악을 만들지 못했어요' + (er ? '(' + er.slice(0, 120) + ')' : '') + '.'); }
  const ffp = (() => { try { return require('./videoedit').findFfmpeg(); } catch { return null; } })();
  const toMp3 = async (w) => { const o = w.replace(/\.wav$/, '.mp3'); try { if (ffp) { await new Promise((res) => require('child_process').execFile(ffp, ['-y', '-i', w, '-codec:a', 'libmp3lame', '-b:a', '192k', o], { windowsHide: true, timeout: 90000 }, () => res())); if (fs.existsSync(o) && fs.statSync(o).size > 1000) return o; } } catch (e2) { log('music mp3 failed: ' + e2.message); } return w; };
  let lyrCov = (lyr && mode !== 'extend' && typeof mres.files[mres.best].cov === 'number') ? mres.files[mres.best].cov : null; if (lyr) log('music lyric coverage: ' + JSON.stringify(mres.files.map((x) => ({ cov: x.cov, tries: x.tries }))) + ' best=' + mres.best);
  log('music candidates: ' + JSON.stringify(mres.files.map((x) => ({ s: x.score, rms: x.rms, v: x.var, sil: x.silent }))) + ' best=' + mres.best);
  const wavBest = mres.files[mres.best].file; const outFile = await toMp3(wavBest); const alts = []; const rank = mres.files.map((x, q) => q).filter((q) => q !== mres.best).sort((x, y) => mres.files[y].score - mres.files[x].score); for (const q of rank.slice(0, 2)) alts.push(await toMp3(mres.files[q].file)); for (const q of rank.slice(2)) { try { fs.unlinkSync(mres.files[q].file); } catch { /* 남아도 괜찮음 */ } }
  const totalSecs = Math.round(Number(mres.total) || secs); try { fs.writeFileSync(outFile.replace(/\.(mp3|wav)$/, '.json'), JSON.stringify({ caption: String(plan.caption), secs: totalSecs, wav: wavBest, lyrics: (mode === 'extend' && prev && prev.lyrics) ? prev.lyrics : lyr, lang }), 'utf8'); for (const al of alts) { const aw = al.replace(/\.mp3$/, '.wav'); fs.writeFileSync(al.replace(/\.(mp3|wav)$/, '.json'), JSON.stringify({ caption: String(plan.caption), secs: totalSecs, wav: fs.existsSync(aw) ? aw : al, lyrics: lyr, lang }), 'utf8'); } } catch { /* 이어 만들기 정보 저장 실패는 무시 */ }
  const kb = Math.round(fs.statSync(outFile).size / 1024); log('music saved ' + path.basename(outFile) + ' ' + kb + 'KB ' + Math.round((Date.now() - t0) / 1000) + 's');
  if (sfx) return done('효과음을 만들었어요. 길이 ' + totalSecs + '초\n파일: ' + outFile, { video: { file: outFile, kind: 'audio' }, music: { file: outFile, wav: wavBest, alts, caption: String(plan.caption) } });
  return done((mode === 'extend' ? '곡을 이어서 늘렸어요. 길이 ' + totalSecs + '초' : mode === 'variation' ? '다른 느낌으로 다시 만들었어요. 길이 ' + totalSecs + '초' : '음악을 만들었어요. 길이 ' + totalSecs + '초' + (lyr ? (lyrCov !== null ? ', 가사 일치도 ' + Math.round(lyrCov * 100) + '%' + (lyrCov < 0.9 ? '(받아쓰기로 확인한 결과 일부 줄이 빠진 것 같아요. 노래를 직접 들어 보고 다시 만들어 보세요)' : '') + '.' : '') : ', 가사 없는 연주곡이에요.')) + (fineOn ? ' 정교한 모드(구성 계획 모델)로 만들었어요.' : '') + (lyr && mode !== 'extend' ? '\n\n가사\n' + lyr : '') + '\n파일: ' + outFile, { video: { file: outFile, kind: 'audio' }, music: { file: outFile, wav: wavBest, alts, caption: String(plan.caption) } });
}
// 12-16 글 → 3D: 생김새가 중요한 것은 그림을 한 장 그린 뒤 새 3D 엔진으로 만들고, 도형을 맞춰 짓는 단순 구조물은 Blender 코드로 만든다. 어느 쪽인지는 모델이 요청을 읽고 정한다.
const TEXT3D_SYS = '사용자가 3D 모델을 만들어 달라고 했다. 만드는 방법은 둘이다. SCULPT: 그림을 한 장 그린 뒤 AI 가 통째로 입체로 만든다(생김새·질감·색이 좋다. 캐릭터, 동물, 인형, 음식, 식물, 탈것, 게임 소품, 가구, 건물 등 대부분). BUILD: 네모·원기둥 같은 기본 도형을 코드로 조립한다(사용자가 치수·개수·부품별 분리·블렌더 코드·아주 단순한 도형을 콕 집어 요구할 때만). JSON 한 줄로만 답해라: {"mode":"SCULPT 또는 BUILD","prompt":"영어 그림 설명"}. prompt 는 사용자가 말한 물체 하나의 모양·재질·색·특징을 영어 한두 문장으로 구체적으로 쓴다. 사용자가 말한 것은 빠뜨리지 말고, 배경·장면·글자·다른 물체는 넣지 않는다.';
async function text3dPlan(req) {
  try { const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: [{ role: 'system', content: TEXT3D_SYS }, { role: 'user', content: req }], max_tokens: 300, temperature: 0.2, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); if (!r.ok) return null; const m = /\{[\s\S]*\}/.exec(String((await r.json()).choices?.[0]?.message?.content || '')); const o = m ? JSON.parse(m[0]) : null; return o && /SCULPT/i.test(o.mode) && String(o.prompt || '').length > 8 ? { prompt: String(o.prompt).replace(/\s+/g, ' ').slice(0, 600) } : null; }
  catch (e) { if (e && e.name === 'AbortError') throw e; log('text3d plan failed: ' + e.message); return null; }
}
async function makeModel3D({ lastUser, started, prevPy }) {
  const who = 'amber'; const fsx = require('fs');
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '3D 모델', to: who, seconds: 0, via: 'rule' });
  const exe = blenderExe(); if (!exe && !gen3dReady()) return done('Blender 를 찾지 못했어요. Blender 를 설치하면 3D 모델을 만들 수 있어요.');
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  const req = String(lastUser).replace(/\n\(되물음[\s\S]*$/, '').slice(0, 600); let prev = ''; try { if (prevPy && fsx.existsSync(prevPy)) prev = fsx.readFileSync(prevPy, 'utf8').slice(0, 12000); } catch { /* 없음 */ }
  if (!prev && gen3dReady()) { const ig = global.__imagegen || (global.__imagegen = require('./imagegen').create({ root: ROOT, log, getOutDir: genDir })); const plan = ig.ready() ? await text3dPlan(req) : null;
    if (plan) { try { log('text3d sculpt: ' + plan.prompt.slice(0, 200)); await askQuality('3D', '품질이 높을수록 세밀하지만 오래 걸려요. 만화 그림이나 글로 만들 때는 2~4분 더 걸려요.'); prog(4, '본뜰 그림을 그리는 중'); await killServer();
      const im = await ig.generate({ prompt: plan.prompt + ', full object visible, slight three-quarter front view, centered, large in frame, even soft studio lighting, plain solid pure white background, no ground, no cast shadow, no text, detailed 3D game asset render', width: 768, height: 768, steps: QIMG_STEPS[CUR_QUALITY] || 6, signal: aborter ? aborter.signal : undefined, onProgress: (p) => prog(4 + p.pct * 0.1, '본뜰 그림을 그리는 중') });
      return await makeModelFromImage({ lastUser, image: { file: im.file }, started, rendered: true }); } catch (e) { if (e && e.name === 'AbortError') throw e; log('text3d sculpt failed, Blender instead: ' + e.message); await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } } }
  if (!exe) return done('Blender 를 찾지 못했어요. Blender 를 설치하면 3D 모델을 만들 수 있어요.');
  const dir = outDir('3D'); fsx.mkdirSync(dir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fdir = path.join(require('os').tmpdir(), 'poly-turn-' + stamp); const gif = path.join(dir, 'model-' + stamp + '.gif');
  const glb = path.join(dir, 'model-' + stamp + '.glb'), png = path.join(dir, 'model-' + stamp + '.png'), py = path.join(dir, 'model-' + stamp + '.py');
  let code = '', err = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    prog(8 + attempt * 12, attempt ? '코드 고쳐 쓰는 중' : '3D 모델 코드 쓰는 중');
    const user = (prev ? '[지금 코드]\n' + prev + '\n\n[고쳐 달라는 요청] ' + req + '\n요청한 부분을 반영한 전체 코드를 다시 써라.' : '[요청] ' + req) + (err ? '\n\n[앞 코드를 실행했더니 난 오류]\n' + err.slice(-700) + '\n오류를 고친 전체 코드를 다시 써라.' : '');
    let txt = '';
    try { const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: [{ role: 'system', content: BLENDER_RULES }, { role: 'user', content: user }], max_tokens: 3500, temperature: attempt ? 0.3 : 0.4, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) }); if (r.ok) txt = String((await r.json()).choices?.[0]?.message?.content || ''); }
    catch (e) { if (e && e.name === 'AbortError') throw e; return done('코드를 쓰지 못했어요: ' + String(e.message || e).slice(0, 100)); }
    const fm = /```(?:python|py)?\s*([\s\S]*?)```/i.exec(txt); code = (fm ? fm[1] : txt).trim(); if (!/(bpy\.|\b(box|cyl|sph|cone)\s*\()/.test(code)) { err = '코드가 bpy 를 쓰지 않음'; continue; }
    if (BLENDER_BAD.test(code)) { err = '허용되지 않는 호출이 들어 있음(os, 파일, 네트워크, 내보내기/렌더 호출 금지)'; continue; }
    const pre = 'import bpy, math, bmesh\nfrom mathutils import Vector\nbpy.ops.wm.read_factory_settings(use_empty=True)\ndef mat(name, r, g, b):\n    m = bpy.data.materials.new(name); m.use_nodes = True; m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (r, g, b, 1); m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.6; return m\ndef _fin(o, name, m):\n    o.name = name\n    if m: o.data.materials.append(m)\n    return o\ndef box(name, size, loc, m=None):\n    bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o = bpy.context.active_object; o.scale = size; bv = o.modifiers.new("bv", "BEVEL"); bv.width = min(0.3, 0.01 / max(min(size), 0.02)); bv.segments = 2; bv.limit_method = "ANGLE"; return _fin(o, name, m)\ndef cyl(name, r, h, loc, m=None, rot=(0, 0, 0)):\n    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=r, depth=h, location=loc, rotation=rot); o = bpy.context.active_object; bpy.ops.object.shade_smooth(); return _fin(o, name, m)\ndef sph(name, r, loc, m=None, scale=(1, 1, 1)):\n    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=32, ring_count=16); o = bpy.context.active_object; o.scale = scale; bpy.ops.object.shade_smooth(); return _fin(o, name, m)\ndef cone(name, r1, r2, h, loc, m=None):\n    bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=r1, radius2=r2, depth=h, location=loc); o = bpy.context.active_object; bpy.ops.object.shade_smooth(); return _fin(o, name, m)\n';
    const post = '\nimport mathutils\nsc = bpy.context.scene\nobjs = [o for o in sc.objects if o.type in ("MESH","CURVE","SURFACE","FONT")]\nif not objs: raise RuntimeError("만들어진 물체가 없음")\nmn = Vector((1e9,1e9,1e9)); mx = Vector((-1e9,-1e9,-1e9))\nfor o in objs:\n    for c in o.bound_box:\n        w = o.matrix_world @ Vector(c)\n        mn = Vector((min(mn[i], w[i]) for i in range(3))); mx = Vector((max(mx[i], w[i]) for i in range(3)))\nctr = (mn + mx) / 2; size = max((mx - mn).length, 0.1)\ncam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera = cam\nd = size * 0.95; cam.location = ctr + Vector((d*0.75, -d*0.9, d*0.55)); cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()\nsun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.5; sun.rotation_euler = (0.9, 0.3, 0.6); sc.collection.objects.link(sun)\nfill = bpy.data.objects.new("fill", bpy.data.lights.new("fill", "SUN")); fill.data.energy = 1.2; fill.rotation_euler = (1.2, 0, -2.4); sc.collection.objects.link(fill)\nsc.world = bpy.data.worlds.new("w"); sc.world.use_nodes = True; sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.96, 0.97, 0.99, 1); sc.world.node_tree.nodes["Background"].inputs[1].default_value = 1.6\nsc.render.engine = "BLENDER_EEVEE"; sc.render.resolution_x = 768; sc.render.resolution_y = 768; sc.render.filepath = r"' + png.replace(/\\/g, '/') + '"\nbpy.ops.render.render(write_still=True)\nbpy.ops.export_scene.gltf(filepath=r"' + glb.replace(/\\/g, '/') + '")\nimport os\nfd = r"' + fdir.replace(/\\/g, '/') + '"\nos.makedirs(fd, exist_ok=True)\nsc.render.resolution_x = 384; sc.render.resolution_y = 384\noff = cam.location - ctr\nfor i in range(12):\n    cam.location = ctr + mathutils.Matrix.Rotation(i * math.pi / 6, 3, "Z") @ off\n    cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()\n    sc.render.filepath = fd + "/f%02d.png" % i\n    bpy.ops.render.render(write_still=True)\nprint("POLY_OK")\n';
    fsx.writeFileSync(py, pre + code + '\n' + post, 'utf8'); prog(30 + attempt * 10, 'Blender 로 만드는 중');
    try { killServer(); } catch { /* 없음 */ }
    const rb = await runBlender(exe, py, aborter ? aborter.signal : undefined); if (rb.aborted) throw Object.assign(new Error('abort'), { name: 'AbortError' });
    if (fsx.existsSync(png) && fsx.existsSync(glb)) { fsx.writeFileSync(path.join(dir, 'model-' + stamp + '.code.py'), code, 'utf8'); err = ''; try { const ffp = require('./videoedit').findFfmpeg(); if (ffp && fsx.existsSync(path.join(fdir, 'f11.png'))) { prog(88, '돌려 보는 그림 만드는 중'); await new Promise((res) => require('child_process').execFile(ffp, ['-y', '-framerate', '8', '-i', path.join(fdir, 'f%02d.png'), '-vf', 'split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', gif], { windowsHide: true, timeout: 60000 }, () => res())); } } catch (e2) { log('turntable gif failed: ' + e2.message); } try { fsx.rmSync(fdir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } break; }
    const tb = String(rb.out || '').split('\n').filter((l) => /Error|error|Traceback|line \d+/.test(l)).slice(-5).join(' | '); err = tb || '실행 결과 파일이 없음'; log('model3d attempt ' + (attempt + 1) + ' failed: ' + err.slice(0, 200));
    try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch { /* 다음 시도에서 실패 처리 */ }
  }
  if (err) return done('3D 모델을 만들지 못했어요(' + err.slice(0, 140) + '). 다른 말로 다시 요청해 주세요.');
  const kb = Math.round(fsx.statSync(glb).size / 1024); log('model3d saved ' + path.basename(glb) + ' ' + kb + 'KB ' + Math.round((Date.now() - t0) / 1000) + 's' + (prev ? ' (edit)' : ''));
  return done((prev ? '요청대로 3D 모델을 고쳤어요.' : '3D 모델을 만들었어요.') + ' (' + kb + 'KB, ' + Math.round((Date.now() - t0) / 1000) + '초)\n파일: ' + glb, { model3d: { glb, png, gif: fsx.existsSync(gif) ? gif : null, code: path.join(dir, 'model-' + stamp + '.code.py') } });
}
// 12-13 사진 한 장 -> 3D 모델. 모양은 TripoSG(MIT)가 이 컴퓨터 안에서 만든다(뒤쪽은 모델이 추측). 색은 원본 사진을 앞면에 입힌다. 그래픽 메모리를 쓰므로 35B 를 내리고 돌린다.
const TRIPO_PY = () => path.join(ROOT, 'runtime_3d', 'venv', 'Scripts', 'python.exe');
function tripoReady() { try { return fs.existsSync(TRIPO_PY()) && fs.existsSync(path.join(ROOT, 'runtime_3d', 'models', 'TripoSG', 'transformer', 'diffusion_pytorch_model.safetensors')) && fs.existsSync(path.join(ROOT, 'runtime_3d', 'src', 'TripoSG-main', 'triposg')) && fs.existsSync(path.join(__dirname, 'tripo_run.py')); } catch { return false; } }
// 12-16 모양·텍스처를 나눠 만드는 새 엔진(TRELLIS.2, MIT). 뒷면까지 색·금속·거칠기를 칠한다. 없거나 실패하면 TripoSG 로 만든다.
const GEN3D_PY = () => path.join(ROOT, 'runtime_3dgen', '.venv', 'Scripts', 'python.exe');
function gen3dReady() { try { return fs.existsSync(GEN3D_PY()) && fs.existsSync(path.join(ROOT, 'runtime_3dgen', 'weights', 'dinov3-vitl16', 'model.safetensors')) && fs.existsSync(path.join(ROOT, 'runtime_3dgen', 'hf', 'hub', 'models--microsoft--TRELLIS.2-4B')) && fs.existsSync(path.join(__dirname, 'gen3d_run.py')); } catch { return false; } }
const image3dReady = () => gen3dReady() || tripoReady();
function run3D({ py, args, cwd, glb, prog, minutes }) {
  return new Promise((resolve) => {
    const p = spawn(py, ['-u', ...args], { cwd, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' } });
    let buf = '', errTail = '', result = null, errMsg = '';
    const line = (l) => { l = l.trim(); let m; if ((m = /^PROGRESS (\d+) (.*)$/.exec(l))) prog(Number(m[1]), m[2]); else if ((m = /^RESULT (.*)$/.exec(l))) { try { result = JSON.parse(m[1]); } catch { /* 무시 */ } } else if ((m = /^ERROR (.*)$/.exec(l))) errMsg = m[1]; else if (/^WARN /.test(l)) log('image3d ' + l); };
    p.stdout.on('data', (d) => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); ls.forEach(line); });
    p.stderr.on('data', (d) => { errTail = (errTail + d).slice(-1500); });
    const kill = () => { try { p.kill(); } catch { /* 끝남 */ } }; const to = setTimeout(kill, minutes * 60 * 1000);
    if (aborter) { if (aborter.signal.aborted) kill(); else aborter.signal.addEventListener('abort', kill, { once: true }); }
    p.on('error', (e) => { clearTimeout(to); resolve({ error: e.message }); });
    p.on('close', (code) => { clearTimeout(to); if (buf) line(buf); if (aborter && aborter.signal.aborted) return resolve({ aborted: true }); if (result && fs.existsSync(glb)) resolve({ result }); else resolve({ error: errMsg || ('종료코드 ' + code + (errTail ? ' / ' + errTail.split('\n').slice(-2).join(' ') : '')).slice(0, 240) }); });
  });
}
async function judgeImage3D(lastUser, attached) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사용자가 ' + (attached ? '그림/사진을 첨부하고' : '방금 만든 그림이 있는 대화에서') + ' 아래 메시지를 보냈다. 그 그림/사진을 3D 모델(입체, glb)로 만들어 달라는 뜻이면 IMAGE3D, 그림을 고치거나 새로 그려 달라거나 질문·설명 요청이거나 그 밖이면 OTHER 라고만 답해라.\n[메시지] ' + String(lastUser).slice(0, 300) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return false; const t = String((await r.json()).choices?.[0]?.message?.content || ''); const ok = /IMAGE3D/i.test(t); log('image3d judge: ' + t.trim().slice(0, 12)); return ok;
  } catch (e) { if (e && e.name === 'AbortError') throw e; return false; }
}
// 12-16 납작한 그림(만화·스티커·로고)은 깊이 단서가 없어 3D 가 각지고 얼굴이 무너진다. 모델이 그림을 보고 납작한 그림이면, 같은 캐릭터의 입체 피규어 그림으로 먼저 바꾼다(그림 편집 모델).
const FIG_SYS = '이 그림으로 3D 모델을 만들려고 한다. 그림이 만화·일러스트·스티커·아이콘처럼 평면적으로 그려져서 명암으로 입체감을 알기 어려우면 flat 은 true, 실제 사진이거나 3D 렌더링처럼 명암으로 입체감이 잘 드러나면 false 다. desc 에는 그림 속 주인공을 영어 한 문장으로 적되, 몸·얼굴·무늬·옷의 색을 부위마다 정확히 적어라(예: pure white fur, pink inner ears). JSON 한 줄로만 답해라: {"flat":true,"desc":"..."}';
async function figurePlan(file) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet)); const ext = /\.jpe?g$/i.test(file) ? 'jpeg' : /\.webp$/i.test(file) ? 'webp' : 'png';
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/' + ext + ';base64,' + fs.readFileSync(file).toString('base64') } }, { type: 'text', text: FIG_SYS }] }], max_tokens: 250, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) { log('figure plan http ' + r.status); return null; } const m = /\{[\s\S]*\}/.exec(String((await r.json()).choices?.[0]?.message?.content || '')); const o = m ? JSON.parse(m[0]) : null; log('figure plan: ' + JSON.stringify(o).slice(0, 400)); return o && typeof o.flat === 'boolean' ? o : null;
  } catch (e) { if (e && e.name === 'AbortError') throw e; log('figure plan failed: ' + e.message); return null; }
}
async function makeModelFromImage({ lastUser, image, started, rendered }) {
  const who = 'amber'; const os = require('os');
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '사진 → 3D 모델', to: who, seconds: 0, via: 'rule' });
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  await askQuality('3D', '품질이 높을수록 세밀하지만 오래 걸려요. 만화 그림이나 글로 만들 때는 2~4분 더 걸려요.');
  prog(1, '사진을 준비하는 중');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const dir = outDir('3D'); fs.mkdirSync(dir, { recursive: true });
  let inFile = null, tmpIn = null;
  try {
    if (image && image.file) { const f = path.resolve(String(image.file)); if (!genIs(f) || !fs.existsSync(f)) return done('방금 만든 그림 파일을 찾지 못했어요. 사진을 다시 올려 주세요.'); inFile = f; }
    else { const m = /^data:image\/[a-z+]+;base64,(.+)$/i.exec(String(image && image.url || '')); if (!m) return done('사진을 읽지 못했어요.'); tmpIn = path.join(os.tmpdir(), 'poly-3din-' + stamp + '.png'); fs.writeFileSync(tmpIn, Buffer.from(m[1], 'base64')); inFile = tmpIn; }
  } catch (e) { return done('사진을 준비하지 못했어요: ' + String(e.message || e).slice(0, 100)); }
  const glb = path.join(dir, 'model-' + stamp + '.glb'), png = path.join(dir, 'model-' + stamp + '.png'), srcImage = path.join(dir, 'model-' + stamp + '.src.png');
  try { fs.copyFileSync(inFile, srcImage); } catch { /* 보관 실패는 무시 */ }
  let figFile = null; const igF = global.__imagegen || (global.__imagegen = require('./imagegen').create({ root: ROOT, log, getOutDir: genDir }));
  if (!rendered && gen3dReady() && igF.ready() && igF.hasKontext()) { prog(2, '그림을 살펴보는 중'); const fp = await figurePlan(inFile);
    if (fp && fp.flat) { try { await killServer(); const im = await igF.generate({ prompt: 'Turn this drawing into a photo of a high quality 3D rendered collectible vinyl figure of the exact same character: ' + String(fp.desc || '').replace(/[^\x20-\x7e]/g, '').slice(0, 400) + '. Keep the same pose, same proportions, same face expression and exactly the same colors. Smooth rounded sculpted volumes, clear soft studio shading that shows depth, round glossy eyes, no outlines, no line art, no floor shadow, plain pure white background, full body visible.', ref: inFile, width: 768, height: 768, steps: CUR_QUALITY === 'fast' ? 10 : 16, signal: aborter ? aborter.signal : undefined, onProgress: (p) => prog(3 + p.pct * 0.22, '입체 피규어 그림으로 바꾸는 중') }); figFile = im.file; } catch (e) { if (e && e.name === 'AbortError') throw e; log('figure image failed, use original: ' + e.message); } } }
  const base = figFile ? 25 : 3, prog3 = (p, l) => prog(base + p * (100 - base) / 100, l);
  try { killServer(); } catch { /* 없음 */ } prog(base, '그래픽 메모리를 비우는 중');
  await new Promise((r2) => setTimeout(r2, 2500));
  let res = null; const G = G3D[CUR_QUALITY];
  if (gen3dReady()) { res = await run3D({ py: GEN3D_PY(), cwd: path.join(ROOT, 'runtime_3dgen'), glb, prog: prog3, minutes: 25, args: [path.join(__dirname, 'gen3d_run.py'), '--image', figFile || inFile, '--out', glb, '--png', png, '--shape', G.shape, '--steps', String(G.steps), '--faces', String(G.faces), '--tex', String(G.tex), '--gif-dir', glb.replace(/\.glb$/, '.turn')] }); if (res.error) { log('gen3d failed, fallback TripoSG: ' + res.error); prog(3, '다른 방법으로 다시 만드는 중'); } }
  if (!res || (res.error && tripoReady())) res = await run3D({ py: TRIPO_PY(), cwd: path.join(ROOT, 'runtime_3d'), glb, prog, minutes: 12, args: [path.join(__dirname, 'tripo_run.py'), '--image', inFile, '--out', glb, '--png', png, '--steps', String(Q3D[CUR_QUALITY].steps), '--faces', String(Q3D[CUR_QUALITY].faces), '--octree', Q3D[CUR_QUALITY].oct, '--tex', String(CUR_QUALITY === 'fast' ? 1024 : 2048), '--seeds', String(Q3D[CUR_QUALITY].seeds)] });
  const gif = glb.replace(/\.glb$/, '.gif'), fd = glb.replace(/\.glb$/, '.turn'); // 돌려 보는 그림
  if (fs.existsSync(path.join(fd, 'f00.png'))) { try { const ffp = require('./videoedit').findFfmpeg(); await new Promise((r3) => require('child_process').execFile(ffp, ['-y', '-framerate', '10', '-i', path.join(fd, 'f%02d.png'), '-vf', 'split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', gif], { windowsHide: true, timeout: 60000 }, () => r3())); } catch (e) { log('turntable failed: ' + e.message); } }
  fs.rmSync(fd, { recursive: true, force: true });
  if (tmpIn) fs.rm(tmpIn, { force: true }, () => {});
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch { /* 다음 요청에서 다시 불러옴 */ }
  if (res.aborted) throw Object.assign(new Error('abort'), { name: 'AbortError' });
  if (res.error) { log('image3d failed: ' + res.error); return done('사진을 3D 로 만들지 못했어요: ' + res.error); }
  const R = res.result; const kb = Math.round(fs.statSync(glb).size / 1024); log('image3d saved ' + path.basename(glb) + ' ' + kb + 'KB ' + Math.round((Date.now() - t0) / 1000) + 's engine=' + (R.shape || 'triposg-old') + ' faces=' + R.faces + ' iou=' + R.iou + ' seen=' + R.seen + ' phases=' + JSON.stringify(R.phases || {}));
  return done((rendered ? '3D 모델을 만들었어요. (' : '사진을 3D 모델로 만들었어요. (') + (kb > 1024 ? (kb / 1024).toFixed(1) + 'MB' : kb + 'KB') + ', ' + Math.round((Date.now() - t0) / 1000) + '초)\n파일: ' + glb, { model3d: { glb, png: fs.existsSync(png) ? png : null, gif: fs.existsSync(gif) ? gif : null, code: null, fromImage: true, srcImage: fs.existsSync(srcImage) ? srcImage : null } });
}

const EDIT3D_SYS = '너는 3D 모델 편집 도우미다. 사진에서 만든 3D 모델(점 색 포함)을 사용자의 요청대로 "작게" 고치는 파이썬 조각을 쓴다. 코드만 ```python 블록 하나로 답해라. 설명 금지.\n' +
  '좌표: x -0.5~0.5, y 0(바닥)~1(꼭대기), z -0.5(뒤)~0.5(앞). 상자 b = (xmin,xmax,ymin,ymax,zmin,zmax).\n' +
  '첨부 그림에는 네 방향(앞, x- 쪽 옆, 뒤, x+ 쪽 옆)이 눈금선과 함께 그려져 있다. 세로 눈금은 높이 y(0 바닥, 1 꼭대기), 가로 눈금은 그림 제목에 적힌 축(앞/뒤는 x, 옆은 z)의 좌표다. 고칠 부분을 눈금에서 읽어서 그 좌표로 상자를 정해라(눈짐작 금지: 앞 그림으로 x 범위와 y 범위, 옆 그림으로 z 범위와 y 범위를 읽어 서로 맞춰라). 옆 그림의 가로 눈금은 z 이며 숫자가 그림에 적힌 그대로의 좌표다.\n' +
  '쓸 수 있는 함수(이것만 쓸 수 있고 import·print 는 안 된다):\n' +
  '- delete(b): 상자에 걸친 면을 지우고 구멍을 메운다(튀어나온 부분 없애기). 모델의 70% 이상을 지우면 취소된다.\n' +
  '- scale(b, sx, sy, sz, soft=0.12, origin=None): 상자 안(과 상자 밖 soft 거리까지 서서히)을 상자 중심 기준으로 키우기/줄이기. 1 보다 크면 커진다. 상자는 고칠 부분 전체(예: 머리라면 귀 끝과 턱까지)를 넉넉히 감싸되 몸통은 넣지 마라. origin=(x,y,z) 는 커지는 기준점이다. 머리를 키울 때는 목 위치(예: origin=(0, 목 높이, 0))로 두면 머리가 위로 커진다. 기본은 상자 중심이다.\n' +
  '- move(b, dx, dy, dz, soft=0.12): 상자 안을 옮기기.\n' +
  '- smooth(b=None, iters=5): 매끄럽게.\n' +
  '- paint(b, r, g, b): 상자 안 색을 바꾸기(0~255).\n' +
  '- count(b): 상자 안 점 개수. bbox(): 모델 범위.\n' +
  'delete 는 상자를 좁게 잡고 몸통이 같이 들어가지 않게 해라. scale/move 는 고칠 부분 전체를 빠짐없이 감싸게 잡아라. 변수와 사칙연산, if, for 는 쓸 수 있다.';
function edit3dRun(args) {
  return new Promise((resolve) => {
    const p = spawn(TRIPO_PY(), ['-u', path.join(__dirname, 'edit3d.py'), ...args], { cwd: path.join(ROOT, 'runtime_3d'), windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err = (err + d).slice(-1200); });
    const to = setTimeout(() => { try { p.kill(); } catch { /* 끝남 */ } }, 4 * 60 * 1000);
    p.on('error', (e) => { clearTimeout(to); resolve({ error: e.message }); });
    p.on('close', () => { clearTimeout(to); const m = /^RESULT (.*)$/m.exec(out); const em = /^ERROR (.*)$/m.exec(out); if (m && !em) { try { return resolve({ result: JSON.parse(m[1]) }); } catch { /* 아래로 */ } } resolve({ error: em ? em[1] : (err.split('\n').slice(-2).join(' ') || '실패') }); });
  });
}
async function judgeEditKind(lastUser) {
  try {
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사진으로 만든 3D 모델(예: 곰 인형)을 사용자가 고쳐 달라고 했다. 튀어나온 부분을 지우거나 일부의 크기·위치만 바꾸는 작은 수정이면 LOCAL, 모양·종류·색·장식·포즈처럼 크게 바꾸거나 그림을 새로 그려야 하면 SHAPE 라고만 답해라.\n[요청] ' + String(lastUser).slice(0, 300) }], max_tokens: 6, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return 'LOCAL'; const t = String((await r.json()).choices?.[0]?.message?.content || ''); log('3d edit kind: ' + t.trim().slice(0, 12)); return /SHAPE/i.test(t) ? 'SHAPE' : 'LOCAL';
  } catch (e) { if (e && e.name === 'AbortError') throw e; return 'LOCAL'; }
}
async function makeModelEdit({ lastUser, messages, prev, started }) {
  const who = 'amber'; const kind = await judgeEditKind(lastUser);
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  if (kind === 'SHAPE') {
    send('route', { label: '3D 모델 고치기(그림을 고쳐 다시 만들기)', to: who, seconds: 0, via: 'rule' });
    if (!prev.srcImage || !fs.existsSync(prev.srcImage)) return done('원래 사진을 찾지 못해서 이 모델은 큰 수정을 할 수 없어요. 새 사진을 올려 주세요.');
    const ig = global.__imagegen || (global.__imagegen = require('./imagegen').create({ root: ROOT, log, getOutDir: genDir }));
    if (!ig.ready() || !ig.hasKontext()) return done('그림을 고치는 부품이 없어서 큰 수정은 할 수 없어요.');
    const initUrl = 'data:image/png;base64,' + fs.readFileSync(prev.srcImage).toString('base64');
    const ri = await makeImage({ lastUser, messages, web: false, started, folder: null, initUrl });
    const f = ri && ri.meta && ri.meta.image && ri.meta.image.file;
    if (!f || !fs.existsSync(f)) return ri;
    return await makeModelFromImage({ lastUser, image: { file: f }, started });
  }
  send('route', { label: '3D 모델 고치기', to: who, seconds: 0, via: 'rule' });
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: [1, 1], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const os = require('os'); const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const dir = outDir('3D'); fs.mkdirSync(dir, { recursive: true });
  const tmp = (n) => path.join(os.tmpdir(), 'poly-e3d-' + stamp + '-' + n); const clean = [];
  const b64 = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  try {
    prog(5, '모델을 여러 방향에서 살펴보는 중');
    const m0 = tmp('m0.png'); clean.push(m0); const r0 = await edit3dRun(['--glb', prev.glb, '--montage', m0]);
    if (r0.error) return done('모델을 열지 못했어요: ' + r0.error.slice(0, 120));
    let why = '', lastCode = '', outGlb = path.join(dir, 'model-' + stamp + '.glb'), outPng = path.join(dir, 'model-' + stamp + '.png'), ok = null;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      prog(15 + attempt * 40, attempt ? '다시 고치는 중' : '고칠 곳을 정하는 중');
      const ask = '[요청] ' + String(lastUser).slice(0, 400) + '\n[모델 범위] ' + JSON.stringify(r0.result.bbox) + (why ? '\n[이전 시도 결과] ' + why + '\n이전 코드:\n' + lastCode + '\n(원본 모델에서 다시 시작하는 코드를 새로 써라.)' : '');
      const rr = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
        body: JSON.stringify({ messages: [{ role: 'system', content: EDIT3D_SYS }, { role: 'user', content: [{ type: 'text', text: ask }, { type: 'image_url', image_url: { url: b64(m0) } }] }], max_tokens: 900, temperature: attempt ? 0.5 : 0.2, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
      if (!rr.ok) return done('고칠 곳을 정하지 못했어요(' + rr.status + ').');
      const txt = String((await rr.json()).choices?.[0]?.message?.content || ''); const cm = /```(?:python)?\s*([\s\S]*?)```/.exec(txt); lastCode = (cm ? cm[1] : txt).trim();
      if (!lastCode) { why = '코드가 비어 있음'; continue; }
      const cf = tmp('code' + attempt + '.py'), m1 = tmp('m1' + attempt + '.png'); clean.push(cf, m1); fs.writeFileSync(cf, lastCode, 'utf8'); log('3d edit code(' + attempt + '): ' + lastCode.replace(/\s+/g, ' ').slice(0, 400));
      prog(40 + attempt * 30, '고치는 중');
      const r1 = await edit3dRun(['--glb', prev.glb, '--out', outGlb, '--code', cf, '--png', outPng, '--montage', m1]);
      if (r1.error) { why = '실행 오류: ' + r1.error.slice(0, 200); log('3d edit run failed: ' + why); continue; }
      prog(60 + attempt * 20, '결과를 확인하는 중');
      const vr = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
        body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: '3D 모델을 네 방향(정면, 옆, 뒤, 반대 옆)에서 본 그림이다. 첫 번째 그림이 고치기 전, 두 번째 그림이 고친 뒤다. 사용자 요청 "' + String(lastUser).slice(0, 300) + '" 이 두 그림을 비교해서 눈에 띄게(분명히) 반영됐고 다른 부분이 망가지지 않았으면 OK 라고만, 아니면 "NO: 무엇이 부족하거나 잘못됐는지 한 문장(예: 변화가 거의 없음, 더 크게 필요)" 으로 답해라. 변화가 거의 안 보이거나 평평하게 잘린 면, 갈라진 이음선, 뚫린 구멍, 찌그러짐이 보이면 NO 다.' }, { type: 'image_url', image_url: { url: b64(m0) } }, { type: 'image_url', image_url: { url: b64(m1) } }] }], max_tokens: 80, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
      const vt = vr.ok ? String((await vr.json()).choices?.[0]?.message?.content || '') : 'OK'; log('3d edit verify(' + attempt + '): ' + vt.trim().slice(0, 100));
      if (/^\s*OK/i.test(vt) || attempt === 1) { ok = { r1, verified: /^\s*OK/i.test(vt) }; } else why = vt.trim().slice(0, 200);
    }
    if (!ok) return done('요청대로 고치지 못했어요: ' + (why || '알 수 없음') + '\n"..." 메뉴의 Blender 로 열기로 직접 고칠 수 있어요.');
    const kb = Math.round(fs.statSync(outGlb).size / 1024);
    try { fs.copyFileSync(prev.srcImage, outGlb.replace(/\.glb$/, '.src.png')); } catch { /* 없음 */ }
    log('3d edit saved ' + path.basename(outGlb) + ' verified=' + ok.verified);
    return done('3D 모델을 고쳤어요.' + (ok.verified ? '' : ' (결과를 확인하지 못해서 마음에 안 들면 다시 말해 주세요)') + ' (' + (kb > 1024 ? (kb / 1024).toFixed(1) + 'MB' : kb + 'KB') + ', ' + Math.round((Date.now() - t0) / 1000) + '초)\n파일: ' + outGlb, { model3d: { glb: outGlb, png: fs.existsSync(outPng) ? outPng : null, gif: null, code: null, fromImage: true, srcImage: prev.srcImage || null } });
  } finally { clean.forEach((f) => fs.rm(f, { force: true }, () => {})); }
}
// 12-15 영상에 얹을 수 있는 자료(사진·소리·다른 영상): 이번에 첨부한 사진, 대화 속에서 만든 사진·음악·영상 파일(최근 것부터)
function collectAssets(messages, images) {
  const ve = require('./videoedit'), out = [], seen = new Set(), tmps = [];
  const add = (p, label) => { try { p = path.resolve(String(p).trim()); if (seen.has(p) || out.length >= 8 || !fs.existsSync(p)) return; const k = ve.kindOf(p); if (!k) return; seen.add(p); out.push({ path: p, kind: k, label: label || path.basename(p) }); } catch { /* 건너뜀 */ } };
  for (const im of (Array.isArray(images) ? images : [])) {
    if (!im || im.videoPath || im.frame || typeof im.url !== 'string') continue; const mm = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/.exec(im.url); if (!mm) continue;
    try { const f = path.join(require('os').tmpdir(), 'poly-asset-' + Date.now() + '-' + out.length + '.' + (mm[1] === 'jpeg' ? 'jpg' : mm[1])); fs.writeFileSync(f, Buffer.from(mm[2], 'base64')); tmps.push(f); add(f, '첨부한 사진 ' + (im.name || '')); } catch { /* 건너뜀 */ }
  }
  for (const m of [...(Array.isArray(messages) ? messages : [])].reverse().slice(0, 40)) {
    if (m && m.meta && m.meta.video && m.meta.video.file) add(m.meta.video.file);
    for (const x of String(m && m.content || '').matchAll(/(?:파일|저장 위치|녹음 파일)\s*[:：]\s*([A-Za-z]:[\\/][^\r\n]+?\.(?:png|jpe?g|webp|gif|mp3|wav|m4a|aac|ogg|flac|mp4|mov|webm|mkv))/gi)) add(x[1]);
  }
  return { list: out, tmps };
}
// 12-15 "영상 만들고 배경음악도 만들어서 같이 편집해 줘": 음악만 만들고 끝내지 않고, 영상 길이에 맞춰 만든 음악을 그 영상에 깔아 완성한다.
// 요청이 그런 뜻인지는 낱말이 아니라 모델이 읽고 정한다.
async function judgeMusicMix(lastUser) {
  try {
    await ensureModel(HEADS.violet, optsFor(HEADS.violet));
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'user', content: '사용자 메시지를 읽고, 영상에 어울리는 배경음악을 직접 만들어서 그 영상에 넣어(함께 편집해서) 완성해 달라는 뜻이 들어 있으면 MIX, 음악만 원하거나 영상과 합치라는 뜻이 없으면 NO 라고만 답해라.\n메시지: ' + String(lastUser || '').slice(0, 500) + '\n답:' }], max_tokens: 8, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return false; const t = String((await r.json()).choices?.[0]?.message?.content || ''); log('music mix judge: ' + t.trim().slice(0, 8)); return /MIX/i.test(t);
  } catch (e) { if (e && e.name === 'AbortError') throw e; return false; }
}
function recentVideoFile(messages) {
  { const v = LAST_VIDEO; if (v && v.file && v.kind !== 'audio' && fs.existsSync(v.file) && require('./videoedit').kindOf(v.file) === 'video') return v.file; }
  for (const m of [...(Array.isArray(messages) ? messages : [])].reverse().slice(0, 12)) { const f = m && m.role === 'assistant' && m.meta && m.meta.video && m.meta.video.file; if (f && m.meta.video.kind !== 'audio' && fs.existsSync(f) && require('./videoedit').kindOf(f) === 'video') return f; }
  return null;
}
// 화면 녹화 원본(raw)과 장면 구간(scenes)을 가진 가장 최근 영상: 릴스식으로 다시 편집할 수 있는 것
async function recentReelSource(messages) {
  { const v = LAST_VIDEO; if (v && v.file && v.kind !== 'audio' && fs.existsSync(v.file)) { if (v.raw && Array.isArray(v.scenes) && v.scenes.length && fs.existsSync(v.raw)) return v; } }
  const list = [...(Array.isArray(messages) ? messages : [])].reverse().slice(0, 12);
  for (const m of list) { const v = m && m.role === 'assistant' && m.meta && m.meta.video; if (v && v.raw && Array.isArray(v.scenes) && v.scenes.length && fs.existsSync(v.raw)) return v; }
  // 장면 시각이 없는 영상(별도 창에서 찍은 것 등)도 다시 편집할 수 있게: 영상 전체를 같은 길이로 나눠 장면으로 삼는다(실제 내용은 모델이 화면 사진을 보고 파악한다)
  const f = recentVideoFile(messages); if (!f) return null;
  try { const d = (await require('./videoedit').probe(f)).duration || 0; if (d < 4) return null; const n = Math.max(3, Math.min(8, Math.round(d / 6))); const scenes = Array.from({ length: n }, (_, i) => ({ title: '장면 ' + (i + 1), t0: (d / n) * i, t1: (d / n) * (i + 1) })); return { file: f, kind: 'video', raw: f, scenes, duration: d, music: LAST_VIDEO && LAST_VIDEO.music }; } catch { return null; }
}
async function jsonModel(sys, data, opt) { // opt.images: [{t0,t1,url}] 이면 사진을 함께 보여 준다
  await ensureModel(HEADS.violet, optsFor(HEADS.violet));
  const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
    body: JSON.stringify({ messages: [{ role: 'system', content: sys }, { role: 'user', content: opt && Array.isArray(opt.images) && opt.images.length ? [{ type: 'text', text: JSON.stringify(data) }, ...opt.images.flatMap((f) => [{ type: 'text', text: '[frames ' + f.t0.toFixed(1) + '~' + f.t1.toFixed(1) + '초]' }, { type: 'image_url', image_url: { url: f.url } }])] : JSON.stringify(data) }], max_tokens: (opt && opt.max_tokens) || 800, temperature: opt && opt.temperature != null ? opt.temperature : 0.3, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
  const t = String((await r.json()).choices?.[0]?.message?.content || ''); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
}
// 모델이 정한 릴스식 계획으로 원본을 다시 편집하고, 음악 파일이 있으면 배경으로 깐다.
function reelTemplates() { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'reel_templates.json'), 'utf8')); } catch { return []; } }
async function reelsEdit({ src, lastUser, musicFile, started, planIn }) {
  const ve = require('./videoedit'), reels = require('./reels'); const who = 'amber';
  const total = (await ve.probe(src.raw)).duration || 0; if (!total) return { error: '원본 영상을 읽지 못했어요' };
  const sm = /(\d+)\s*초/.exec(String(lastUser || '')); const target = sm ? Math.max(8, Math.min(90, Number(sm[1]))) : Math.min(40, Math.max(15, Math.round(total * 0.5)));
  const t0 = Date.now(); const prog = (pct, label) => { send('imgprog', { pct: Math.round(pct), label, size: null, elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  // 원본의 실제 모습을 모델에게 보여 준다(문구·확대 위치가 화면과 맞게)
  prog(2, '화면 속 장면을 살펴보는 중'); let frames = null; try { const fr = await ve.sampleFrames(src.raw, total, Math.min(12, Math.max(8, src.scenes.length * 2)), 896); if (fr && fr.frames) frames = fr.frames; } catch { /* 사진 없이 진행 */ }
  // 음악의 박자를 찾아 컷이 박에 떨어지게 하고, 음악은 첫 박부터 시작하게 잘라 쓴다
  let beat = null, music = musicFile && fs.existsSync(musicFile) ? musicFile : null;
  if (music) { prog(4, '음악 박자를 찾는 중'); beat = await reels.analyzeBeats(music, { py: MUSIC_PY(), ffmpeg: ve.findFfmpeg() }); log('reels beat: ' + (beat ? beat.bpm + ' BPM first ' + beat.first : 'none'));
    if (beat && beat.first > 0.05) { try { const tm = path.join(require('os').tmpdir(), 'poly-bgm-' + Date.now() + '.mp3'); await new Promise((res) => require('child_process').execFile(ve.findFfmpeg(), ['-y', '-ss', String(beat.first), '-i', music, '-c:a', 'libmp3lame', '-b:a', '192k', tm], { windowsHide: true, timeout: 60000 }, () => res())); if (fs.existsSync(tm)) music = tm; } catch { /* 원래 음악 */ } } }
  let plan;
  if (planIn && Array.isArray(planIn.segs) && planIn.segs.length) { plan = { segs: reels.clean(planIn.segs.map((g) => ({ ...g, effect: g.effect })), total), aspect: planIn.aspect === '9:16' ? '9:16' : '16:9', hook: String(planIn.hook || ''), end: planIn.end || null, style: planIn.style || '기본' }; }
  else { prog(6, '릴스식 편집 계획을 짜는 중'); plan = await reels.makePlan({ model: jsonModel, scenes: src.scenes, total, target, request: lastUser, frames, templates: reelTemplates() });
    if (frames) { prog(7, '계획이 화면과 맞는지 확인하는 중'); plan.segs = await reels.verifyPlan({ model: jsonModel, segs: plan.segs, frames, total, plan }); log('reel plan: ' + JSON.stringify({ hook: plan.hook, end: plan.end, t: plan.segs.map((g) => g.text) }).slice(0, 400)); } }
  const tmp = path.join(require('os').tmpdir(), 'poly-reels-' + Date.now());
  const sig = aborter ? aborter.signal : undefined; let narrated = false;
  if (global.__tts && global.__tts.ready()) { prog(7, '내레이션 목소리를 만드는 중'); try { plan.segs = await reels.makeVoices({ tts: global.__tts, segs: plan.segs, tmpDir: path.join(tmp + '-voice'), signal: sig }); narrated = plan.segs.some((g) => g.voice); } catch (e) { if (e && e.name === 'AbortError') throw e; log('reels voice failed: ' + e.message); } }
  // 12-16 장면 엔진(motion.js)으로 만들고, 문제가 생기면 예전 방식(ffmpeg 필터)으로 만든다
  let out = null; try { prog(8, '장면을 그리는 중'); out = await require('./motion').render({ file: src.raw, segs: plan.segs, tmpDir: tmp, aspect: plan.aspect, hook: plan.hook, end: plan.end, style: plan.style, bpm: beat ? beat.bpm : 0, signal: sig, log, onProgress: (p) => prog(8 + p * 0.7, '장면을 그리는 중') }); log('motion ok: ' + out.segs + ' scenes ' + out.seconds.toFixed(1) + 's overflow=' + out.overflow); }
  catch (e) { if (sig && sig.aborted || e && e.name === 'AbortError') throw e; log('motion failed, fallback: ' + e.message); }
  if (!out) out = await reels.render({ file: src.raw, segs: plan.segs, tmpDir: tmp, aspect: plan.aspect, hook: plan.hook, end: plan.end, style: plan.style, templates: reelTemplates(), bpm: beat ? beat.bpm : 0, signal: aborter ? aborter.signal : undefined, log, onProgress: (p) => prog(8 + p * 0.7, '구간을 고쳐 이어 붙이는 중') });
  let mixed = null;
  const voices = (out.planned || []).map((g, i) => g && g.voice ? { file: g.voice.file, t: (out.starts[i] || 0) + 0.25 } : null).filter(Boolean);
  if (music || voices.length) {
    prog(82, '음악·효과음·내레이션을 섞는 중');
    const mixDir = path.join(require('os').tmpdir(), 'poly-reelmix-' + Date.now()); const mx = await reels.audioMix({ music, cuts: out.cuts, total: out.seconds, tmpDir: mixDir, ffmpeg: ve.findFfmpeg(), signal: sig, voices, sfxFiles: await require('./stock').sfxPack(path.join(app.getPath('userData'), 'stock')) });
    if (mx) { const r = await ve.run(out.file, [{ op: 'bgm', asset: 1, volume: 1, fade_in: 0.1, fade_out: 1.2, duck: false, loop: false }], { outDir: path.dirname(out.file), prefix: 'reel-mix', log, assets: [{ path: mx, kind: 'audio', label: '배경음악' }] });
      if (!r.error) mixed = r.file; else log('reels bgm failed: ' + r.error); }
    fs.rm(mixDir, { recursive: true, force: true }, () => {}); fs.rm(tmp + '-voice', { recursive: true, force: true }, () => {}); if (music && music !== musicFile) fs.rm(music, { force: true }, () => {});
  }
  const outD = outDir('영상'); fs.mkdirSync(outD, { recursive: true }); const fin = path.join(outD, 'reel-' + new Date().toISOString().replace(/[:.]/g, '-') + '.mp4'); fs.copyFileSync(mixed || out.file, fin);
  for (const f of [out.file, mixed]) if (f) fs.rm(f, { force: true }, () => {});
  // 완성본 검수: 검은 화면·멈춤·무음을 기록하고, 소리 크기가 숏폼 기준(-14 LUFS)에서 많이 벗어나면 맞춘다
  try { const q = await require('./motion').inspect(fin); log('reel inspect: ' + JSON.stringify(q)); if (mixed && q.lufs != null && q.lufs > -60 && Math.abs(q.lufs + 14) > 1.5) { const t2 = fin.replace(/\.mp4$/, '.tmp.mp4'); await new Promise((res) => require('child_process').execFile(ve.findFfmpeg(), ['-y', '-i', fin, '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', t2], { windowsHide: true, timeout: 120000 }, () => res())); if (fs.existsSync(t2) && fs.statSync(t2).size > 10000) fs.renameSync(t2, fin); else fs.rm(t2, { force: true }, () => {}); } } catch (e) { log('reel inspect failed: ' + e.message); }
  return { file: fin, seconds: Math.round(out.seconds), segs: out.segs, mixed: !!mixed, narrated, vertical: plan.aspect === '9:16', bpm: beat ? Math.round(beat.bpm) : 0, reel: { segs: plan.segs.map(({ voice, ...g }) => g), aspect: plan.aspect, hook: plan.hook, end: plan.end, style: plan.style } };
}
async function composeWithMusic({ lastUser, videoFile, messages, started, baseText, src0 }) {
  const ve = require('./videoedit'); let secs = 0; try { secs = Math.round((await ve.probe(videoFile)).duration || 0); } catch { /* 길이 모름 */ }
  const src = (src0 && src0.raw && Array.isArray(src0.scenes) && src0.scenes.length ? src0 : null) || (await recentReelSource(messages)) || null; const want = src ? Math.max(40, Math.min(75, Math.round(secs * 0.5) + 15)) : secs;
  const hint = String(lastUser || '') + '\n(이 음악은 방금 만든 영상의 배경음악이다' + (want ? ': 길이 ' + want + '초 안팎' : '') + ', 가사 없는 연주곡, 빠르고 경쾌하게 장면이 확확 바뀌는 릴스에 어울리게)';
  const m = await makeMusic({ lastUser: hint, messages, started });
  const mf = m && m.meta && m.meta.music && m.meta.music.file; if (!mf) return m;
  const mt = String(m.text || '').replace(/\n\n?파일:[\s\S]*$/, '');
  if (src) { // 원본이 있으면 릴스식으로 다시 편집해서 음악을 깐다
    const r = await reelsEdit({ src, lastUser, musicFile: mf, started }); if (r && !r.error) { const txt = (baseText ? baseText + '\n\n' : '') + mt + '\n\n빠른 구간 ' + r.segs + '개로 다시 편집하고 장면마다 다른 전환을 넣어 음악을 깔았어요' + (r.bpm ? '(' + r.bpm + ' BPM 박자에 컷을 맞춤)' : '') + (r.vertical ? ' · 세로 9:16' : '') + (r.narrated ? ' · 한국어 내레이션 + 자막' : '') + ' · ' + r.seconds + '초\n파일: ' + r.file; send('imgprog', { done: true }); send('delta', { text: '\n\n' + txt }); return { ok: true, text: txt, meta: { head: 'amber', tier: null, totalSeconds: (Date.now() - started) / 1000, video: { file: r.file, kind: 'video', raw: src.raw, scenes: src.scenes, music: mf, reel: r.reel }, music: m.meta.music } }; }
    log('reels edit failed: ' + (r && r.error));
  }
  const msgs = [...(Array.isArray(messages) ? messages : []), { role: 'assistant', content: '', meta: { video: { file: mf, kind: 'audio' } } }];
  const e = await makeVideoEdit({ lastUser: '이 영상에 방금 만든 음악을 배경음악으로 깔아 줘. 영상 원래 소리는 작게 낮추고, 끝에서 음악이 자연스럽게 사라지게 해 줘.', vid: { path: videoFile, audio: '' }, started, messages: msgs, images: [] });
  return { ...e, text: (baseText ? baseText + '\n\n' : '') + mt + '\n\n' + e.text };
}
// 영상이 있는 대화에서 새 말의 뜻: 그 영상을 다시 편집(REEDIT), 새 음악을 만들어 영상에 넣기(MIX), 그 밖(NO)
async function judgeVideoFollow(lastUser) {
  try {
    const j = await jsonModel('대화에 방금 만든 영상이 있다. 사용자의 새 말이 어느 뜻인지 고른다. REEDIT: 그 영상의 편집(속도·진행·장면 전환·효과·자막/문구·길이·릴스처럼)을 바꿔 다시 만들어 달라는 말. MIX: 새 음악을 만들어 영상에 넣어 달라는 말. NO: 영상 편집과 상관없는 말(음악만 따로·질문·다른 작업). 음악을 칭찬하거나 유지한다는 말이 있어도 영상을 다시 편집하라는 뜻이면 REEDIT. JSON: {"intent":"REEDIT|MIX|NO"}', { message: String(lastUser || '').slice(0, 600) }, { max_tokens: 30, temperature: 0 });
    log('video follow judge: ' + j.intent); return ['REEDIT', 'MIX'].includes(j.intent) ? j.intent : 'NO';
  } catch (e) { if (e && e.name === 'AbortError') throw e; return 'NO'; }
}
async function makeVideoEdit({ lastUser, vid, vids, started, messages, images }) {
  const list = (Array.isArray(vids) && vids.length ? vids : [vid]).filter(Boolean).slice(0, 6); vid = list[0];
  const who = 'amber'; const ve = require('./videoedit');
  const done = (t, extra) => { send('imgprog', { done: true }); send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Amber 준비됨' }); return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000, ...(extra || {}) } }; };
  send('route', { label: '영상 편집', to: who, seconds: 0, via: 'rule' });
  let vp = path.resolve(String(vid.path || '')); if (list.some((x) => !fs.existsSync(path.resolve(String(x.path || ''))))) return done('영상 파일을 찾지 못했어요. 영상을 다시 끌어다 놓아 주세요.');
  if (!ve.findFfmpeg()) return done('ffmpeg 가 이 컴퓨터에 없어서 영상을 편집할 수 없어요.');
  send('status', { state: 'busy', head: who, text: '영상 편집 계획을 짜는 중…' });
  try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); } catch (e) { return done('모델을 불러오지 못했어요: ' + String(e.message || e).slice(0, 120)); }
  const t0 = Date.now(); const prog0 = (pct, label, info2) => { send('imgprog', { pct: Math.round(pct), label, size: info2 ? [info2.width, info2.height] : null, elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  let sc = ''; let joinNote = ''; let joinedTmp = null;
  const jstyle = list.length > 1 ? await pickJoinStyle(lastUser) : null; const layered = jstyle && jstyle.mode === 'layer'; // layer: 두 번째 영상부터는 이어 붙이지 않고 화면 속 화면 같은 자료로 쓴다
  const ca = collectAssets(messages, images); const assets = ca.list.filter((a) => !list.some((x) => path.resolve(String(x.path)) === a.path)); if (layered) for (const x of list.slice(1)) assets.unshift({ path: path.resolve(String(x.path)), kind: 'video', label: path.basename(String(x.path)) }); if (layered) list.length = 1;
  if (list.length > 1) {
    prog0(1, '영상 ' + list.length + '개를 이어 붙이는 중');
    const js = jstyle; log('video join transition ' + js.style + ' ' + js.sec);
    const cj = await ve.concat(list.map((x) => path.resolve(String(x.path))), { signal: aborter ? aborter.signal : undefined, log, transition: js.sec, style: js.style, onProgress: (pct) => prog0(pct, '영상 ' + list.length + '개를 이어 붙이는 중') });
    if (cj.aborted) throw Object.assign(new Error('abort'), { name: 'AbortError' }); if (cj.error) return done('영상을 이어 붙이지 못했어요: ' + cj.error);
    vp = cj.file; joinedTmp = cj.file; joinNote = list.length + '개 영상을 앞에서부터 순서대로 이어 붙임(각 ' + cj.durations.map((x) => x.toFixed(1) + '초').join(', ') + ')';
    let off = 0; const fmt = (t) => '[' + Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') + ']';
    list.forEach((x, k) => { for (const l of String(x.audio || '').split('\n')) { const m = /^\[(?:(\d+):)?(\d+):(\d+)\]\s*(.+)$/.exec(l.trim()); if (m) sc += fmt(off + (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3])) + ' ' + m[4] + '\n'; } off += cj.durations[k] - (cj.transition || 0); });
    sc = sc.slice(0, 4000);
  } else sc = vid.audio ? String(vid.audio).slice(0, 4000) : '';
  const info = await ve.probe(vp); if (info.error) return done('영상을 읽지 못했어요: ' + info.error);
  let baseText2 = ''; const baseText = '[영상] 길이 ' + info.duration.toFixed(1) + '초, ' + info.width + 'x' + info.height + ', 소리 ' + (info.hasAudio ? '있음' : '없음') + (joinNote ? '\n[이어 붙임] ' + joinNote : '') + (assets.length ? '\n[얹을 수 있는 자료] ' + assets.map((a, i) => (i + 1) + ': ' + ({ image: '사진', audio: '소리·음악', video: '영상' })[a.kind] + ' ' + a.label).join(' / ') : '\n[얹을 수 있는 자료] 없음') + (sc ? '\n[받아쓰기]\n' + sc : '\n[받아쓰기] 없음') + '\n[요청] ' + String(lastUser).replace(/\n\(첨부 영상[\s\S]*$/, '').slice(0, 600);
  const callPlan = async (frames) => {
    const parts = [{ type: 'text', text: baseText + baseText2 + (frames ? '\n[장면 사진] 영상을 같은 간격으로 나눈 사진들이다. 각 사진 앞에 그 사진이 대표하는 구간(초)이 적혀 있다. 요청에 맞는 구간의 경계는 이 구간 경계에 맞춰라.' : '') }];
    if (frames) for (const f of frames) { parts.push({ type: 'text', text: '[' + f.t0.toFixed(1) + '~' + f.t1.toFixed(1) + '초]' }); parts.push({ type: 'image_url', image_url: { url: f.url } }); }
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter ? aborter.signal : undefined,
      body: JSON.stringify({ messages: [{ role: 'system', content: VIDEO_PLANNER }, { role: 'user', content: frames ? parts : parts[0].text }], max_tokens: 600, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    if (!r.ok) return null; const t = String((await r.json()).choices?.[0]?.message?.content || ''); const jm = /\{[\s\S]*\}/.exec(t); return jm ? JSON.parse(jm[0]) : null;
  };
  let o = null;
  try {
    o = await callPlan(null);
    if (o && o.look) {
      send('status', { state: 'busy', head: who, text: '영상 속 장면을 살펴보는 중…' }); prog0(3, '영상 속 장면을 살펴보는 중');
      const n = Math.max(8, Math.min(20, Math.round(info.duration / 3))); const fr = await ve.sampleFrames(vp, info.duration, n, 384);
      if (fr.error) return done('영상 속 장면을 뽑지 못했어요: ' + fr.error);
      log('video look: ' + fr.frames.length + ' frames, step ' + fr.step.toFixed(1) + 's'); o = await callPlan(fr.frames);
      // 2차: 정한 구간의 경계(시작·끝) 근처만 더 촘촘히 다시 보고 경계를 바로잡는다(3초 간격으로는 몇 초씩 어긋난다)
      try {
        const kp = o && Array.isArray(o.ops) ? o.ops.find((x) => x && x.op === 'keep' && Array.isArray(x.ranges)) : null;
        if (kp && kp.ranges.length && kp.ranges.length <= 3) {
          const W = fr.step; const bs = []; for (const rg of kp.ranges) for (const b of [ve.toSec(rg[0]), ve.toSec(rg[1])]) if (b != null && b > 0.2 && b < info.duration - 0.2) bs.push(b);
          if (bs.length && bs.length <= 6) {
            const wins = []; for (const b of bs) { const f0 = Math.max(0, b - W), len = Math.min(info.duration, b + W) - f0; const w = await ve.sampleFrames(vp, len, 6, 320, f0); if (w.frames) wins.push(...w.frames); }
            if (wins.length) { send('status', { state: 'busy', head: who, text: '자를 경계를 더 자세히 보는 중…' }); prog0(8, '자를 경계를 더 자세히 보는 중'); const baseSaved = baseText2; baseText2 = baseSaved + '\n[앞서 정한 계획] ' + JSON.stringify(o.ops) + '\n경계(구간의 시작과 끝) 근처를 더 촘촘히 본 사진들이다. 각 사진이 대표하는 구간(초) 안에서 장면이 실제로 바뀌는 지점을 찾아, 같은 형식의 JSON(ops)으로 경계만 바로잡아 다시 답해라. 사진 한 장이 두 장면에 걸쳐 있으면 경계는 그 구간 안쪽 어디쯤이다.'; const o2 = await callPlan(wins); baseText2 = baseSaved; if (o2 && Array.isArray(o2.ops) && o2.ops.length) { log('video refine: ' + JSON.stringify(o2.ops).slice(0, 200)); o = { ...o2, say: o2.say || o.say }; } }
          }
        }
      } catch (e) { if (e && e.name === 'AbortError') throw e; log('video refine failed: ' + e.message); }
      if (o && Array.isArray(o.ops) && fr.step > 8) o.say = ((o.say || '') + ' (영상이 길어서 장면을 ' + fr.step.toFixed(0) + '초 간격으로 보고 잘랐어요. 경계가 몇 초 어긋날 수 있어요.)').trim();
    }
  } catch (e) { if (e && e.name === 'AbortError') throw e; log('video plan failed: ' + e.message); }
  if (!o) { if (joinedTmp) fs.rm(joinedTmp, { force: true }, () => {}); return done('어떻게 편집할지 정리하지 못했어요. 한 번만 다시 말씀해 주세요. (예: "앞 5초만 남겨 줘", "2배속으로 해 줘")'); }
  if (o.look) { if (joinedTmp) fs.rm(joinedTmp, { force: true }, () => {}); return done('장면을 봐도 어느 구간인지 정하지 못했어요. 시각(예: 1분 20초~1분 40초)으로 알려 주시면 그대로 자를게요.'); }
  if (o.ask) { if (joinedTmp) fs.rm(joinedTmp, { force: true }, () => {}); return done(String(o.ask).slice(0, 300)); }
  if (joinedTmp && (!Array.isArray(o.ops) || !o.ops.length)) { // 이어 붙이기만 시킨 경우: 합친 영상을 그대로 저장
    try { const outD = outDir('영상'); fs.mkdirSync(outD, { recursive: true }); const fin = path.join(outD, 'edit-' + new Date().toISOString().replace(/[:.]/g, '-') + '.mp4'); fs.copyFileSync(joinedTmp, fin); fs.rm(joinedTmp, { force: true }, () => {});
      const kb0 = Math.round(fs.statSync(fin).size / 1024); log('video join saved ' + path.basename(fin)); return done((o.say ? String(o.say).slice(0, 200) + '\n' : '') + '영상을 이어 붙여 저장했어요(' + joinNote + ', ' + (kb0 > 1024 ? (kb0 / 1024).toFixed(1) + 'MB' : kb0 + 'KB') + ', ' + ((Date.now() - t0) / 1000).toFixed(1) + '초 걸림).\n파일: ' + fin, { video: { file: fin, ext: 'mp4' } }); } catch (e) { return done('합친 영상을 저장하지 못했어요: ' + String(e.message || e).slice(0, 100)); }
  }
  log('video edit plan ' + JSON.stringify(o.ops).slice(0, 300));
  send('status', { state: 'busy', head: who, text: '영상 편집하는 중…' });
  let srtText = ''; const segs = vid.segments;
  if (Array.isArray(o.ops) && o.ops.some((x) => x && x.op === 'subtitles')) {
    if (Array.isArray(segs) && segs.length) { const f = (s) => { const h = Math.floor(s / 3600), mi = Math.floor(s % 3600 / 60), se = s % 60; return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') + ':' + se.toFixed(3).replace('.', ',').padStart(6, '0'); }; srtText = segs.map((s, i) => (i + 1) + '\n' + f(s.t0) + ' --> ' + f(s.t1) + '\n' + s.text).join('\n\n') + '\n'; }
    else if (/\[(\d+:)?\d+:\d+\]/.test(sc)) { const f = (s) => '00:' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0') + ',000'; const L = sc.split('\n').map((l) => /^\[(?:(\d+):)?(\d+):(\d+)\]\s*(.+)$/.exec(l.trim())).filter(Boolean).map((x) => ({ t: (+(x[1] || 0)) * 3600 + (+x[2]) * 60 + (+x[3]), text: x[4] })); srtText = L.map((l, i) => (i + 1) + '\n' + f(l.t) + ' --> ' + f(Math.min(info.duration, (L[i + 1] ? L[i + 1].t : l.t + 4))) + '\n' + l.text).join('\n\n') + '\n'; }
    if (!srtText) { o.ops = o.ops.filter((x) => !(x && x.op === 'subtitles')); if (!o.ops.length) return done('영상에 말소리가 없어서 자막을 만들 수 없어요. 넣을 글을 알려 주시면 그 글로 넣을게요.'); o.say = '말소리가 없는 영상이라 자막은 빼고 나머지를 편집했어요.'; }
  }
  const out = outDir('영상');
  const prog = (pct, label, info2) => { send('imgprog', { pct: Math.round(pct), label, size: [info2 ? info2.width : info.width, info2 ? info2.height : info.height], elapsed: Date.now() - t0 }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  prog(1, '영상 편집하는 중');
  const res = await ve.run(vp, o.ops, { outDir: out, prefix: 'edit', signal: aborter ? aborter.signal : undefined, srtText, log, assets, onProgress: (pct, i2) => prog(pct, '영상 편집하는 중', i2) });
  if (joinedTmp) fs.rm(joinedTmp, { force: true }, () => {}); for (const t of ca.tmps) fs.rm(t, { force: true }, () => {});
  send('imgprog', { done: true });
  if (res.aborted) throw Object.assign(new Error('abort'), { name: 'AbortError' });
  if (res.error) return done('영상을 편집하지 못했어요: ' + res.error);
  const kb = Math.round(fs.statSync(res.file).size / 1024);
  const t = (o.say ? String(o.say).slice(0, 200) + '\n' : '') + (res.ext === 'png' ? '영상 속 장면을 사진으로 저장했어요(' : '편집한 영상을 저장했어요(') + (joinNote ? joinNote + ', ' : '') + res.notes.join(', ') + ', ' + (kb > 1024 ? (kb / 1024).toFixed(1) + 'MB' : kb + 'KB') + ', ' + res.seconds.toFixed(1) + '초 걸림).\n파일: ' + res.file;
  return done(t, { video: { file: res.file, ext: res.ext } });
}
function wantsTransparentBackground(request) {
  const text = String(request).split(/\n\n\[첨부 파일:/)[0];
  if (/(?:투명|누끼|배경\s*(?:을|은)?\s*(?:제거|삭제|지우|빼)).{0,12}(?:말고|말아|않|하지\s*마|지\s*마|필요\s*없)|배경\s*(?:을|은)?\s*(?:유지|살려|그대로)|(?:no|without)\s+transparen/i.test(text)) return false;
  return /배경\s*(?:을|은|이)?\s*(?:없이|없는|없애|제거|삭제|빼|지워|투명)|투명(?:한)?\s*(?:배경|png)|누끼|transparent\s+(?:background|png)|(?:remove|without|no)\s+(?:the\s+)?background/i.test(text);
}

function standalonePhoto(request) {
  return /사진|실사|photograph|\bphoto\b/i.test(request) &&
    !/아까|이전|방금|위의|앞의|같은|그대로|다시|비슷|처럼|이번엔|바꿔|수정|더\s*보여|same|previous/i.test(request);
}

function naturalPhotoPrompt(prompt, request) {
  if (/흰|하얀|하얗|화이트|백색|스튜디오|누끼|단색|무지\s*배경|white|studio/i.test(request.replace(/(?:흰색?|하얀|white)\s*(?:고양이|강아지|cat|dog)/gi, ''))) return prompt;
  const scene = prompt
    .replace(/\b(?:isolated single subject centered|no ground|no floor|no cast shadow|no drop shadow)\b,?\s*/gi, '')
    .replace(/\b(?:(?:floating|sitting|standing|resting|placed)\s+)?(?:(?:on|against|over|with)\s+)?(?:a\s+)?(?:(?:plain|solid|pure|clean|bright|seamless|studio)\s+)*white\s+(?:background|surface|floor|ground|platform|tabletop|table|backdrop|base|pedestal)\b,?\s*/gi, '')
    .replace(/[, ]+$/, '');
  const ground = /(?:고양이|강아지|반려견|반려묘)\s*사진/.test(request) && /\b(?:park|meadow|lawn|grass)\b/i.test(scene) && !/바닥|탁자|테이블|벤치|의자|길|도로|눈밭|눈이|안고|위에/.test(request)
    ? 'Textured grass fills the foreground and continues under the subject into the distance.'
    : 'The foreground surface continues naturally into the surrounding scene.';
  return scene + '. ' + ground + ' A single continuous photograph with realistic contact shadows.';
}

async function makeImage({ lastUser, messages, web, started, folder, initUrl, pointBox }) {
  const ig = global.__imagegen || (global.__imagegen = require('./imagegen').create({ root: ROOT, log, getOutDir: genDir }));
  const who = 'iris';
  if (!ig.ready()) {
    const t = '그림 만들기 부품이 아직 다 없어요(' + ig.missing().join(', ') + ').';
    send('delta', { text: t }); send('status', { state: 'ready', head: who, text: 'Magenta 준비됨' });
    return { ok: true, text: t, meta: { head: who, tier: null, totalSeconds: (Date.now() - started) / 1000 } };
  }
  send('route', { label: '이미지 만들기', to: who, seconds: 0, via: 'rule' });
  // 진행 표시(화면의 그림 카드): 0~15 요청문 쓰기, 15~18 그래픽 메모리 비우기, 18~100 그림 프로그램(imagegen.js 가 단계별로 알려 줌)
  let igSize = null, igLast = 0; const igT0 = Date.now();
  const igProg = (pct, label, extra = {}, force = true) => { const n = Date.now(); if (!force && n - igLast < 300) return; igLast = n; send('imgprog', { pct: Math.round(pct), label, size: igSize, elapsed: n - igT0, ...extra }); send('status', { state: 'busy', head: who, text: label + ' ' + Math.round(pct) + '%' }); };
  igProg(1, '그릴 내용을 정리하는 중');
  await ensureModel(HEADS.violet, optsFor(HEADS.violet));
  igProg(8, '그릴 내용을 정리하는 중');
  const freshPhoto = !initUrl && standalonePhoto(lastUser);
  const hist = freshPhoto ? '' : messages.slice(-5, -1).map((m) => (m.role === 'user' ? '사용자: ' : '비서: ') + String(m.content || '').split('\n\n요청문(영어):')[0].slice(0, 500)).join('\n');
  const ask = (hist ? '[앞 대화]\n' + hist + '\n\n' : '') + (initUrl ? '[사용자가 그림을 올렸고 이 그림을 바탕으로 고치려 합니다. 첨부된 그림을 직접 보고, 그 속 내용(물체·배치·색)을 영어로 정확히 묘사한 뒤 요청한 스타일로 그려진 그림이라고 서술하세요. 프롬프트는 반드시 요청한 스타일(예: a soft watercolor painting of ..., a pixel art image of ...)로 시작하고, 스타일의 재료·질감을 구체적으로 쓰세요. 원본에 없는 물체를 지어내지 마세요]\n' : '') + '[이번 요청] ' + String(lastUser).slice(0, 800);
  let text = '';
  const kontext = !!initUrl && ig.hasKontext();
  const subtleReq = /(은은하게|살짝|조금만|약하게|연하게|미세하게|아주 조금|슬쩍)/.test(String(lastUser));
  const NUMW = { '두': 2, '세': 3, '네': 4, '다섯': 5 }; const mn = !initUrl && /(\d+|두|세|네|다섯)\s*(장|개)(?!\s*(씩|이상))/.exec(String(lastUser)); const multiN = mn ? Math.max(1, Math.min(4, NUMW[mn[1]] || Number(mn[1]) || 1)) : 1;
  let region = null; let wImg = initUrl;
  // 12-12 편집 전 점검(별도 호출): 사용자가 "하나만"처럼 하나를 가리켰는데 그림에 같은 종류가 둘 이상이면 고치지 않고 되묻는다. 작가 모델의 판단에만 맡기면 놓치므로 개수를 세게 한다.
  if (kontext && pointBox && [pointBox.x1, pointBox.y1, pointBox.x2, pointBox.y2].every((v) => Number.isFinite(Number(v)))) {
    try { region = planRegion(initUrl, pointBox); if (region) { wImg = region.cropUrl; log('image edit pointed region ' + JSON.stringify(region.c) + ' tight ' + JSON.stringify(region.T)); } } catch (e) { log('plan pointed region failed: ' + e.message); region = null; }
  } else if (kontext) {
    try {
      igProg(9, '바꿀 대상을 확인하는 중');
      const rc = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter.signal,
        body: JSON.stringify({ messages: [{ role: 'system', content: '너는 그림 편집 요청의 대상이 분명한지 점검한다. 첨부된 그림을 보고 사용자의 요청이 가리키는 대상이 그림에 몇 개 있는지 센 뒤 JSON 한 줄로만 답해라: {"count":숫자,"pinpointed":true|false,"candidates":"각 후보를 위치로 구분해 쉼표로 나열한 한국어(예: 왼쪽 위 숟가락, 오른쪽 아래 숟가락)","add":true|false,"global":true|false,"bbox":{"x1":숫자,"y1":숫자,"x2":숫자,"y2":숫자}}. count 는 요청이 가리키는 종류의 물건이 그림에 실제로 보이는 수(0이면 그런 물건이 없음). add 는 그림에 없는 새 물건을 넣어 달라는 요청이면 true(이때 count 는 0 이어도 정상이고, bbox 는 새 물건이 들어갈 빈 자리를 감싸는 사각형). global 은 그림 전체의 스타일·분위기·시간대·전체 색감을 바꾸는 요청이면 true. 특정 물건·부분만 바꾸거나 지우는 요청이면 false 이고 bbox 에 바꿀 대상(모두 바꾸라면 그 대상 전부)을 감싸는 사각형을 0~1000 좌표(왼쪽 위가 0,0)로 적는다. pinpointed 는 요청 문장만으로 그중 어느 것인지 정해지면 true(모두/전부/전체를 바꾸라는 말, 위치·색·크기로 하나를 콕 집은 말, 대상이 1개뿐인 경우 모두 true), 하나만/한 개/하나 같이 하나만 고르라는데 어느 것인지 알 수 없으면 false.' }, { role: 'user', content: [{ type: 'text', text: '[요청] ' + String(lastUser).slice(0, 600) }, { type: 'image_url', image_url: { url: initUrl } }] }], temperature: 0, max_tokens: 300, chat_template_kwargs: thinkKw(HEADS.violet, false) }) });
      if (rc.ok) {
        const jt = String((await rc.json()).choices?.[0]?.message?.content || ''); const jm = /\{[\s\S]*\}/.exec(jt); const o = jm ? JSON.parse(jm[0]) : null;
        if (o && o.global !== true && !o.add && Number(o.count) >= 2 && o.pinpointed === false) { text = 'ASK: 비슷한 것이 ' + Number(o.count) + '개 보여요: ' + String(o.candidates || '여러 개').slice(0, 200) + '. 어느 것을 바꿀까요? (위치로 알려 주세요)'; log('image edit ambiguity: count=' + o.count); }
        else if (o && o.global === false && o.bbox && (o.add || Number(o.count) !== 0)) { try {
          // 대상 상자는 따로 한 번 더 정확히 묻는다(점검 답에 섞인 상자는 이웃 물건까지 크게 잡는 일이 있었음)
          let bb = o.bbox;
          if (Number(o.count) !== 1 || o.add) try {
            const rg = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter.signal,
              body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: '[요청] ' + String(lastUser).slice(0, 600) + '\n' + (o.add ? '위 요청이 새로 넣으려는 물건이 놓일 자리(빈 공간)를 알맞은 크기로 감싸는 사각형을' : '위 요청이 바꾸려는 대상 하나만("모두"라고 했으면 그 대상 전부) 꼭 맞게 감싸는 가장 작은 사각형을') + ' 0~1000 좌표(왼쪽 위가 0,0)로 JSON 한 줄로만 답해. 이웃한 다른 물건은 넣지 마: {"x1":..,"y1":..,"x2":..,"y2":..}' }, { type: 'image_url', image_url: { url: initUrl } }] }], temperature: 0, max_tokens: 300, chat_template_kwargs: thinkKw(HEADS.violet, false) }) });
            if (rg.ok) { const gt = String((await rg.json()).choices?.[0]?.message?.content || ''); const gm = /\{[\s\S]*\}/.exec(gt); const g2 = gm ? JSON.parse(gm[0]) : null; if (g2 && [g2.x1, g2.y1, g2.x2, g2.y2].every((v) => Number.isFinite(Number(v)))) bb = g2; }
          } catch (e2) { if (e2 && e2.name === 'AbortError') throw e2; }
          region = planRegion(initUrl, bb); if (region) { wImg = region.cropUrl; log('image edit region ' + JSON.stringify(region.c) + ' tight ' + JSON.stringify(region.T)); } } catch (e) { log('plan region failed: ' + e.message); region = null; } }
        else if (o && o.global !== true && !o.add && Number(o.count) === 0) { text = 'ASK: 그림에서 말씀하신 대상을 찾지 못했어요. 어떤 것을 바꾸려는지 위치나 모습을 알려 주시겠어요?'; log('image edit target not found'); }
      }
    } catch (e) { if (e && e.name === 'AbortError') throw e; log('edit precheck failed: ' + e.message); }
  }
  const webOk = !!web && netguard.mode() !== 'closed' && !kontext && multiN <= 1;
  if (webOk) {
    try {
      igProg(9, '대상의 모습을 웹에서 확인하는 중');
      const rs = await runAmber({ kw: (t) => thinkKw(HEADS.violet, t), base: BASE, system: IMG_WRITER + '\n실존하는 사람·제품·장소·작품·캐릭터처럼 정확한 생김새가 필요한 대상이면 먼저 웹 검색으로 외형 특징을 확인해서 프롬프트에 반영해라. 평범한 일반 대상이면 검색하지 마라.', messages: [{ role: 'user', content: initUrl ? [{ type: 'text', text: ask }, { type: 'image_url', image_url: { url: initUrl } }] : ask }], webEnabled: true, webOptions: { provider: 'auto' }, maxTokens: 700, thinking: false, signal: aborter.signal, onDelta: () => {}, onTool: () => send('status', { state: 'busy', head: who, text: '웹에서 찾는 중…' }) });
      text = String(rs.text || '');
    } catch (e) { if (e && e.name === 'AbortError') throw e; log('image web failed: ' + e.message); }
  }
  if (!/PROMPT:/i.test(text) && !/^ASK:/i.test(text)) {
    const res = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter.signal,
      body: JSON.stringify({ messages: [{ role: 'system', content: kontext ? KONTEXT_WRITER : (multiN > 1 ? multiWriter(multiN) : IMG_WRITER + imgtext.TEXT_RULE) }, { role: 'user', content: initUrl ? [{ type: 'text', text: ask + (pointBox && region ? '\n[사용자가 그림 위에서 직접 가리킨 부분의 확대 그림입니다. 가운데 그 부분 안의 것만 요청대로 고치고, 영어 지시문에는 "in the picture" 대신 이 그림에 보이는 대상의 모습으로 쓰세요]' : '') }, { type: 'image_url', image_url: { url: wImg } }] : ask }], temperature: 0.5, max_tokens: 500, chat_template_kwargs: thinkKw(HEADS.violet, false) }) });
    if (!res.ok) throw new Error('그릴 내용을 정리하지 못했습니다 (' + res.status + ')');
    const j = await res.json(); text = String(j.choices?.[0]?.message?.content || '');
  }
  if (kontext && !/PROMPT:/i.test(text)) {
    const am = /ASK:\s*([\s\S]+)/i.exec(text);
    if (am) {
      const q = stripEmoji(am[1].trim().replace(/\s+/g, ' ')).slice(0, 400);
      pendingEdit = { url: initUrl, req: String(lastUser).slice(0, 800), q, at: Date.now() };
      send('delta', { text: q }); send('imgprog', { done: true }); send('status', { state: 'ready', head: who, text: 'Magenta 준비됨' });
      return { ok: true, text: q, meta: { head: who, tier: 'FLUX.1 Kontext', totalSeconds: (Date.now() - started) / 1000 } };
    }
  }
  const tx = imgtext.extractTexts(text); text = tx.rest; const overlayTexts = (!kontext && !initUrl && multiN <= 1) ? tx.texts : []; // 12-15 그림 속 문구는 글꼴로 따로 얹는다(imgtext.js)
  const ONE = ', one single solo subject alone in the picture, centered, large in frame';
  const subjM = multiN > 1 ? /SUBJECT:\s*(.+)/i.exec(text) : null; const poses = multiN > 1 ? [...text.matchAll(/POSE\d*:\s*(.+)/gi)].map((x) => x[1].trim().replace(/\s+/g, ' ')) : [];
  const allP = multiN > 1 ? (subjM && poses.length ? Array.from({ length: multiN }, (_, k) => ((poses[k] || poses[poses.length - 1]) + ', ' + subjM[1].trim().replace(/\s+/g, ' ')).slice(0, 1100) + ONE) : [...text.matchAll(/PROMPT\d*:\s*(.+)/gi)].map((x) => x[1].trim().replace(/\s+/g, ' ').slice(0, 1100) + ONE)) : [];
  if (multiN > 1) log('image multi prompts: ' + JSON.stringify(allP).slice(0, 700) + ' | raw: ' + text.replace(/\s+/g, ' ').slice(0, 500));
  const wantAlpha = !kontext && !initUrl && multiN <= 1 && wantsTransparentBackground(lastUser);
  const pm = /PROMPT:\s*([\s\S]*?)(?:\n\s*SAY:|$)/i.exec(text); const prompt0 = (allP.length ? allP[0] : (pm ? pm[1] : String(lastUser)).trim().replace(/\s+/g, ' ').slice(0, 1100) + (multiN > 1 ? ONE : ''));
  let prompt = wantAlpha && !/pure white background/i.test(prompt0) ? prompt0 + ', isolated single subject centered, floating on plain solid pure white background, no ground, no floor, no cast shadow, no drop shadow, no text' : prompt0;
  if (freshPhoto && !wantAlpha && multiN === 1) prompt = naturalPhotoPrompt(prompt, lastUser);
  if (overlayTexts.length && !/no text/i.test(prompt)) prompt += ', no text, no letters, no words';
  if (kontext) log('kontext instruction: ' + prompt.slice(0, 300));
  const sm = /SAY:\s*(.+)/i.exec(text); let say = stripEmoji(sm ? sm[1].trim() : '요청하신 그림을 그렸어요.'); if (mn && (Number(mn[1]) > 4 || (NUMW[mn[1]] || 0) > 4)) say += ' (한 번에 최대 4장까지만 만들어요)';
  const sz = (/SIZE:\s*(square|wide|tall)/i.exec(text) || [])[1] || 'square'; let dim = (multiN > 1 && /(프레임|동작|스프라이트|캐릭터|아이콘|걷|뛰)/.test(String(lastUser)) ? { square: [768, 768], wide: [768, 768], tall: [768, 768] } : { square: [768, 768], wide: [1024, 576], tall: [576, 1024] })[sz.toLowerCase()];
  // 12-13 크기·비율 지정: "16:9", "4:3", "1:1", 가로/와이드/배너, 세로/폰 배경/포스터, 정사각. 쓴 말이 우선이고 면적은 약 768x768(64 배수)
  if (!initUrl) { const lu = String(lastUser); const rm = /(\d{1,2})\s*[:：]\s*(\d{1,2})/.exec(lu); let ratio = null; if (rm && Number(rm[1]) > 0 && Number(rm[2]) > 0) ratio = Number(rm[1]) / Number(rm[2]); else if (/(정사각|1\s*대\s*1)/.test(lu)) ratio = 1; else if (/(와이드|가로로\s*(긴|넓)|가로\s*(그림|이미지|사진|배너)|배너|파노라마)/.test(lu)) ratio = 16 / 9; else if (/(세로로\s*(긴|길)|세로\s*(그림|이미지|사진|포스터)|폰\s*(배경|화면)|포스터|스토리용)/.test(lu)) ratio = 9 / 16; if (ratio) { ratio = Math.max(0.4, Math.min(2.5, ratio)); const w = Math.max(384, Math.min(1152, Math.round(Math.sqrt(768 * 768 * ratio) / 64) * 64)), h = Math.max(384, Math.min(1152, Math.round(Math.sqrt(768 * 768 / ratio) / 64) * 64)); dim = [w, h]; log('image size by request ' + w + 'x' + h); } }
  // 12-12 그림 고치기(img2img): 올린 그림을 임시 파일로 두고 크기를 원본 비율에 맞춘다(면적 약 768x768, 64 배수)
  let initFile = null;
  if (region) { try { dim[0] = region.ow; dim[1] = region.oh; initFile = path.join(genDir(), '.init-' + Date.now() + '.png'); fs.mkdirSync(path.dirname(initFile), { recursive: true }); fs.writeFileSync(initFile, region.crop.toPNG()); } catch (e) { log('region init failed: ' + e.message); region = null; initFile = null; } }
  else if (initUrl) { try { const { nativeImage } = require('electron'); const m = /^data:image\/\w+;base64,(.+)$/.exec(initUrl); if (m) { const ni = nativeImage.createFromBuffer(Buffer.from(m[1], 'base64')); const s0 = ni.getSize(); if (s0.width && s0.height) { const k = Math.sqrt(768 * 768 / (s0.width * s0.height)); const w = Math.max(256, Math.min(1024, Math.round(s0.width * k / 64) * 64)), h = Math.max(256, Math.min(1024, Math.round(s0.height * k / 64) * 64)); dim[0] = w; dim[1] = h; initFile = path.join(genDir(), '.init-' + Date.now() + '.png'); fs.mkdirSync(path.dirname(initFile), { recursive: true }); fs.writeFileSync(initFile, ni.resize({ width: w, height: h }).toPNG()); } } } catch (e) { log('img2img init failed: ' + e.message); initFile = null; } }
  let prevFile = null; if (kontext && initUrl) { try { const mm = /^data:image\/\w+;base64,(.+)$/.exec(initUrl); if (mm) { prevFile = path.join(genDir(), 'src-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png'); const { nativeImage: nI } = require('electron'); fs.writeFileSync(prevFile, nI.createFromBuffer(Buffer.from(mm[1], 'base64')).toPNG()); } } catch (e) { log('prev save failed: ' + e.message); prevFile = null; } }
  igSize = dim; igProg(14, '그림 생성을 준비하는 중');
  await killServer();
  igProg(18, '그림 모델 읽는 중');
  const r = await ig.generate({ prompt, width: dim[0], height: dim[1], steps: kontext ? Math.max(8, Math.min(40, Number(process.env.POLY_KONTEXT_STEPS) || 14)) : Math.max(1, Math.min(12, Number(process.env.POLY_IMG_STEPS) || QIMG_STEPS[CUR_QUALITY] || 6)), ...(initFile && kontext ? { ref: initFile } : initFile ? { init: initFile, strength: Math.max(0.3, Math.min(1, Number(process.env.POLY_IMG_STRENGTH) || 0.92)) } : {}), signal: aborter.signal, onProgress: (p) => igProg(18 + p.pct * 0.82, p.label, { step: p.step, steps: p.steps, preview: p.preview || undefined }, p.phase === 'sample' || p.phase === 'save') });
  const extraR = [];
  for (let i = 1; i < multiN && !kontext; i++) { try { igProg(18, '그림 모델 읽는 중 (' + (i + 1) + '/' + multiN + '장)'); const ri = await ig.generate({ prompt: allP[i] || (prompt + ' (variation ' + (i + 1) + ')'), width: dim[0], height: dim[1], steps: Math.max(1, Math.min(12, Number(process.env.POLY_IMG_STEPS) || QIMG_STEPS[CUR_QUALITY] || 6)), seed: (allP[i] && allP[i] !== allP[0]) ? r.seed : r.seed + i * 7919, signal: aborter.signal, onProgress: (p) => igProg(18 + p.pct * 0.82, '(' + (i + 1) + '/' + multiN + '장) ' + p.label, { step: p.step, steps: p.steps, preview: p.preview || undefined }, p.phase === 'sample' || p.phase === 'save') }); extraR.push(ri); } catch (e) { if (e && e.name === 'AbortError') throw e; log('multi image failed: ' + e.message); break; } }
  let overlayNote = '';
  if (overlayTexts.length) {
    try {
      igProg(94, '글자 놓을 자리를 정하는 중');
      await ensureModel(HEADS.violet, optsFor(HEADS.violet));
      const { nativeImage: nIO } = require('electron'); const bare = nIO.createFromPath(r.file); let raw = '';
      try { const rl = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: aborter.signal, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + bare.toJPEG(85).toString('base64') } }, { type: 'text', text: imgtext.LAYOUT_ASK(overlayTexts) }] }], max_tokens: 600, temperature: 0.2 }) }); if (rl.ok) raw = String((await rl.json()).choices?.[0]?.message?.content || ''); } catch (e2) { if (e2 && e2.name === 'AbortError') throw e2; }
      const lay = imgtext.parseLayout(raw, overlayTexts);
      const buf = await imgtext.render({ BrowserWindow, nativeImage: nIO, file: r.file, items: lay.items });
      fs.copyFileSync(r.file, r.file.replace(/\.png$/i, '') + '-bare.png'); fs.writeFileSync(r.file, buf);
      log('image text overlay ' + lay.used + ' x' + overlayTexts.length); overlayNote = ' 글자는 그림 모델이 아니라 글꼴로 따로 얹었어요.';
    } catch (e) { if (e && e.name === 'AbortError') throw e; log('text overlay failed: ' + e.message); overlayNote = ' 글자는 얹지 못해서 글자 없는 그림만 남겼어요.'; }
    say += overlayNote;
  }
  send('imgprog', { done: true });
  // 12-13 "은은하게/살짝/조금만": 편집 모델은 세기를 잘 못 줄이므로 원본과 편집 결과를 반반 섞어 변화를 약하게 만든다(크기가 같은 init 이 있을 때)
  if (kontext && initFile && subtleReq) { try { const { nativeImage: nI2 } = require('electron'); const A = nI2.createFromPath(initFile), B = nI2.createFromPath(r.file); const sa = A.getSize(), sb = B.getSize(); if (sa.width === sb.width && sa.height === sb.height) { const ba = Buffer.from(A.toBitmap()), bb2 = Buffer.from(B.toBitmap()); for (let i = 0; i < bb2.length; i += 4) { for (let c = 0; c < 3; c++) bb2[i + c] = Math.round(ba[i + c] * 0.5 + bb2[i + c] * 0.5); } fs.writeFileSync(r.file, nI2.createFromBitmap(bb2, { width: sb.width, height: sb.height }).toPNG()); log('image edit blended 50% (subtle)'); } } catch (e) { log('subtle blend failed: ' + e.message); } }
  if (region) { try { fs.writeFileSync(r.file, compositeRegion(region, r.file)); dim[0] = region.src.w; dim[1] = region.src.h; log('image region composited'); } catch (e) { log('composite failed: ' + e.message); } }
  const { nativeImage } = require('electron'); let alphaOk = false;
  if (wantAlpha && global.__clearBackground) { try { const png = global.__clearBackground(r.file); if (png) { const tf = r.file.replace(/\.png$/i, '') + '-alpha.png'; fs.writeFileSync(tf, png); r.file = tf; alphaOk = true; } } catch (e) { log('alpha failed: ' + e.message); } }
  if (wantAlpha) say += alphaOk ? ' 배경은 투명하게 지웠어요.' : ' 배경 제거에 실패해 원본을 보여드려요.';
  const img = nativeImage.createFromPath(r.file); const jpg = alphaOk ? img.toPNG() : img.toJPEG(90);
  const url = (alphaOk ? 'data:image/png;base64,' : 'data:image/jpeg;base64,') + jpg.toString('base64');
  const extraImgs = extraR.map((x) => ({ name: path.basename(x.file), url: 'data:image/jpeg;base64,' + nativeImage.createFromPath(x.file).toJPEG(90).toString('base64') }));
  const out = say + '\n\n요청문(영어): ' + prompt + '\n파일: ' + r.file + (extraR.length ? '\n(같이 만든 그림: ' + extraR.map((x) => path.basename(x.file)).join(', ') + ')' : ''); // 뒤 두 줄은 화면에서는 접어 두고, 모델에게는 남겨 "더 밝게" 같은 이어 말하기에 쓴다
  send('delta', { text: say });
  send('status', { state: 'ready', head: who, text: 'Magenta 준비됨' });
  if (initFile) try { fs.unlinkSync(initFile); } catch { /* 임시 파일 */ }
  log('image done ' + r.ms + 'ms ' + dim.join('x') + (initFile ? ' img2img' : ''));
  return { ok: true, text: out, images: [{ name: path.basename(r.file), url }, ...extraImgs], meta: { head: who, tier: kontext ? 'FLUX.1 Kontext' : 'FLUX.1 schnell', ms: Date.now() - started, totalSeconds: (Date.now() - started) / 1000, image: { prompt, file: r.file, dir: path.dirname(r.file), size: dim[0] + 'x' + dim[1], ms: r.ms, ...(prevFile ? { prev: prevFile } : {}), ...(extraR.length ? { files: [r.file, ...extraR.map((x) => x.file)] } : {}) } } };
}

let CUR_QUALITY = 'normal'; let QUALITY_ASK = false; const qualityAsks = new Map(); let qualityAskId = 0;
// 12-13 품질은 만들기 직전에 카드로 묻는다. 건너뛰거나 시간이 지나면 보통. 한 번 답하면 이번 요청 동안 다시 묻지 않는다.
async function askQuality(kind, why) {
  if (!QUALITY_ASK) return CUR_QUALITY;
  QUALITY_ASK = false; const id = ++qualityAskId;
  const lv = await new Promise((resolve) => { const t = setTimeout(() => { qualityAsks.delete(id); resolve('normal'); }, 5 * 60 * 1000); qualityAsks.set(id, (v) => { clearTimeout(t); qualityAsks.delete(id); resolve(v); }); if (aborter) aborter.signal.addEventListener('abort', () => { clearTimeout(t); qualityAsks.delete(id); resolve('normal'); }, { once: true });
    send('quality:ask', { id, title: kind + ' 품질을 고를까요?', why, descs: { fast: kind === '음악' ? '가장 빠르게' : '약 4~5분', normal: kind === '음악' ? '후보를 여러 곡 만들어 고름' : '약 5~6분', fine: kind === '음악' ? '후보를 가장 많이 만들어 고름, 오래 걸려요' : '약 6~7분, 면과 색을 가장 세밀하게' } }); });
  CUR_QUALITY = ['fast', 'normal', 'fine'].includes(lv) ? lv : 'normal'; return CUR_QUALITY;
}
const G3D = { fast: { shape: 'triposg', steps: 25, faces: 50000, tex: 1024 }, normal: { shape: 'triposg', steps: 50, faces: 100000, tex: 2048 }, fine: { shape: 'triposg', steps: 50, faces: 250000, tex: 4096 } }; // 모양은 TripoSG, 색은 TRELLIS.2 (TRELLIS.2 모양은 털이 조각나고 만화 그림이 까맣게 나와서 안 씀)
const Q3D = { fast: { steps: 16, oct: '7,8', faces: 30000, seeds: 1 }, normal: { steps: 28, oct: '7,8', faces: 60000, seeds: 1 }, fine: { steps: 50, oct: '8,9', faces: 100000, seeds: 2 } };
const QIMG_STEPS = { fast: 3, normal: 6, fine: 10 };
// 12-15 한 말에 만들 것이 둘 이상이면("영상 만들고 음악도 만들어서 합쳐 줘", "사진 만들고 설명 문서도 써 줘") 순서대로 나눠서 하나씩 만든다.
// 나누는 일은 작은 모델이 요청을 읽고 정한다(낱말 규칙 없음). 앞 단계 결과는 대화에 이어 붙여서 다음 단계가 그 파일을 쓸 수 있게 한다. 작은 모델이 없으면 나누지 않고 그대로 처리한다.
async function planDeliverables(lastUser) {
  try {
    if (!router || router.proc.exitCode !== null) return null;
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 4000);
    try {
      const h = await fetch(`${ROUTER_BASE}/health`, { signal: ac.signal }); if (!h.ok) return null;
      const r = await fetch(`${ROUTER_BASE}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
        body: JSON.stringify({ messages: [{ role: 'user', content: '사용자 메시지가 서로 다른 종류의 결과물(영상, 음악, 사진·그림, 문서, 3D, 로고, 화면 시안 등)을 둘 이상 만들어 달라는 것이면, 만드는 순서대로 단계로 나눠라. 한 종류만 원하거나 질문·대화·코딩이면 steps 를 빈 배열로 한다. 각 단계 request 는 그 단계만 시키는 한국어 한 문장이고, 앞 단계 결과를 쓰면 "앞에서 만든 영상" 처럼 적는다. 음악을 영상에 넣어 달라는 뜻이면 마지막 단계에 "앞에서 만든 영상에 어울리는 배경음악을 만들어서 그 영상에 넣어 줘"를 쓴다. 최대 4단계. JSON 만: {"steps":[{"request":"..."}]}\n메시지: ' + String(lastUser || '').slice(0, 600) }], max_tokens: 300, temperature: 0, response_format: { type: 'json_object' }, chat_template_kwargs: { enable_thinking: false } }) });
      const t = String((await r.json()).choices?.[0]?.message?.content || ''); const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      const st = (Array.isArray(j.steps) ? j.steps : []).map((x) => String(x && x.request || '').trim()).filter(Boolean).slice(0, 4);
      log('compound plan: ' + st.length + ' steps'); return st.length >= 2 ? st : null;
    } finally { clearTimeout(to); }
  } catch { return null; }
}
const EDIT_CLASSIFY = /^\s*편집\s*분류\s*[:：]\s*/u;
async function handleCompound(payload) {
  const lastText = String(payload.messages?.at(-1)?.content || '');
  if (['prism','luma','chroma'].includes(payload.headId)) {
    if (EDIT_CLASSIFY.test(lastText)) {
      const text = lastText.replace(EDIT_CLASSIFY, '').trim();
      const g = require('./genesis');
      const local = text.length <= 512 && g.local(text);
      const verify = (local && local !== g.luma(text)) || (payload.headId === 'chroma' &&
        (text.length > 55 || /그대로|유지|말고|제외|빼고|건드리지|keep\b|leave\b|do not\b|except\b/i.test(text)));
      return handleChat({...payload, headId:verify ? 'chroma' : 'luma'});
    }
    const task=require('./taskRoute').route(payload.messages,payload.folder,payload.images?.length);
    const selection=payload.headId==='luma'?'luma':'chroma';
    const model=selection==='luma'?'luma':require('./taskRoute').selectModel(payload.effort);
    payload={...payload,selection,headId:model};
    if(task.local||task.video||STREAM_SCREEN_Q.test(lastText)||require('./taskRoute').fileEdit(lastText)||require('./chromeForm').request(lastText)||require('./projectCheck').request(lastText))return handleChat(payload);
    if(require('./genesis').quickRequest(lastText,{...payload,headId:'chroma'}))return handleChat({...payload,quick:true});
  }
  try {
    const msgs = Array.isArray(payload.messages) ? payload.messages : []; const last = msgs[msgs.length - 1];
    if (!last || last.role !== 'user' || payload.incognito || payload.pet || (Array.isArray(payload.images) && payload.images.length) || payload.compoundStep || payload.folder) return handleChat(payload);
    const text = String(last.content || ''); if (text.length < 12 || text.length > 800) return handleChat(payload);
    const steps = await planDeliverables(text); if (!steps) return handleChat(payload);
    const hist = msgs.slice(0, -1); const outs = []; const t0 = Date.now();
    for (let i = 0; i < steps.length; i++) {
      send('status', { state: 'busy', head: payload.headId, text: `${i + 1} / ${steps.length} 단계 · ${steps[i].slice(0, 30)}` });
      const r = await handleChat({ ...payload, compoundStep: true, messages: [...hist, { role: 'user', content: steps[i] }] });
      if (!r || r.error || r.aborted) { if (!outs.length) return r; outs.push({ text: (r && r.error) ? '\n(' + (i + 1) + '단계에서 멈췄어요: ' + r.error + ')' : '\n(' + (i + 1) + '단계에서 멈췄어요)', meta: {} }); break; }
      outs.push(r); hist.push({ role: 'user', content: steps[i] }, { role: 'assistant', content: r.text, meta: r.meta, ...(r.images && r.images.length ? { images: r.images } : {}) });
      if (i < steps.length - 1) send('delta', { text: '\n\n' });
    }
    const metas = outs.map((o) => o.meta || {}); const meta = Object.assign({}, ...metas, { totalSeconds: (Date.now() - t0) / 1000 });
    const images = outs.flatMap((o) => o.images || []);
    return { ok: true, text: outs.map((o) => String(o.text || '').trim()).filter(Boolean).join('\n\n'), meta, ...(images.length ? { images } : {}) };
  } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
}
let LAST_VIDEO = null; // 렌더러가 보내 주는 이 대화의 가장 최근 결과 영상(메시지에는 메타 정보가 실리지 않는다)
async function handleChat({ selection, previousMedia, lastVideo, compoundStep, pdfPaths = [], headId, messages, folder, effort, web, tierPref, agentMode, images, voice, incognito, pet, quality, qualityAsk, quick=false }) {
  if (!compoundStep) LAST_VIDEO = lastVideo && lastVideo.file ? lastVideo : null;
  CUR_QUALITY = ['fast', 'normal', 'fine'].includes(quality) ? quality : 'normal'; QUALITY_ASK = qualityAsk === true;
  // 12-07: 앞 요청이 막 끝나는 중(중단 처리 등)이면 잠깐 기다렸다가 받는다. 그래도 바쁘면 그때만 알린다.
  const askedAt = Date.now();
  for (let i = 0; i < 150 && busy; i++) await sleep(100);
  if (busy) return { error: '이전 요청을 처리 중입니다.' };
  if (abortRequestedAt >= askedAt) return { aborted: true };
  warmAborter?.abort();
  const jobT0 = Date.now(); busy = true; petRouting = !!pet; curIncognito = !!incognito; curChatLabel = chatLabelOf(messages);
  aborter = new AbortController();
  const started = Date.now();
  try {
    let head = HEADS[headId]; let lastUserEditFollow = false; let jadeTo; // jadeTo: 해석기가 정한 '누가 답할지'(undefined=해석 못 함 -> 낱말 규칙)
    if (!head) throw new Error('알 수 없는 모델');
    let lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    // 0.8B 는 계산·번역을 자주 틀려서(17+25=52, 사과=Apricot) 덧셈·뺄셈은 코드로 정확히 계산하고, 인사만 경량 모델에 맡긴다. 번역은 주 모델.
    const quickSum = quick && selection && String(lastUser).trim().match(/^(\d{1,3})\s*([+\-])\s*(\d{1,3})\s*[=?\s]*$/);
    if (quickSum) {
      const text = String(quickSum[2] === "+" ? +quickSum[1] + +quickSum[3] : +quickSum[1] - +quickSum[3]);
      send('delta', { text }); send('status', { state: 'ready', head: headId, text: '준비됨' });
      return { ok: true, text, meta: { head: headId, engine: 'Chroma 즉시 계산', totalSeconds: (Date.now() - started) / 1000 } };
    }
    if (['luma','chroma'].includes(headId) && EDIT_CLASSIFY.test(String(lastUser))) {
      if (images?.length || pdfPaths?.some(Boolean)) throw Error('편집 의도 분류는 텍스트만 지원합니다.');
      const signal = aborter.signal;
      const result = await require('./genesis').classify(headId, String(lastUser).replace(EDIT_CLASSIFY, ''), async prompt => {
        await ensureModel(HEADS.editClassifier, {ctx: 2048, ncmoe: 42});
        signal.throwIfAborted();
        const response = await fetch(BASE + '/v1/chat/completions', {
          method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
          body: JSON.stringify({messages: [{role:'user', content:prompt}], temperature:0,
            max_tokens:3, cache_prompt:!incognito})
        });
        if (!response.ok) throw Error('Chroma 분류 서버 오류 ' + response.status);
        return (await response.json()).choices[0].message.content.trim();
      }, incognito, headId === 'chroma');
      signal.throwIfAborted();
      send('delta', {text: result.text});
      send('status', {state:'ready', head:headId, text:'분류 완료'});
      return {ok:true, text:result.text, meta:{head:headId, source:result.source, totalSeconds:(Date.now()-started)/1000}};
    }
    if (selection && !images?.length && !folder &&
        /^(?:내\s*)?(?:할\s*일|일정|메모|알림|회의\s*녹음)\s*(?:목록|보여|조회|확인|추가|등록|시작|중지|저장)/u.test(String(lastUser).trim())) {
      head = HEADS.jade;
    }
    const merge = require('./pdfMerge');
    const question = String(lastUser).split('\n\n[첨부 파일:')[0];
    if (merge.requested(question, pdfPaths)) {
      const result = await merge.run(pdfPaths, () => outDir('문서'), aborter.signal);
      if (aborter.signal.aborted) return { aborted: true };
      send('delta', { text: result.text });
      send('status', { state: 'ready', head: head.id, text: '준비됨' });
      return { ok: true, text: result.text, meta: { head: head.id, doc: result.doc, totalSeconds: (Date.now() - started) / 1000 } };
    }
    // 12-08 Jade: 할 일·메모·요약·되돌리기·별명 같은 비서 명령은 모델에게 묻지 않고 앱이 저장소로 직접 처리한다(빠르고 틀리지 않음)
    // Shared screen tools run before domain routing, including heads without a project.
    const screenAgent = require('./screenAgent');
    const signal = aborter.signal;
    const status = text => send('status', {state:'busy',head:head.id,text});
    const approve = async (title,why,opt) => {
      signal.throwIfAborted();
      // 12-15 선택지가 있는 승인(예: 시연 영상을 별도 창으로 / 내 화면 녹화로): 고른 번호를 돌려주고, 거부는 false
      if (opt && opt.options) { if (agentMode === 'all') { log('approval screen.action auto (all) · ' + String(title).slice(0, 40)); return 0; } if (pet) return 0; return askUserApproval({op:'screen.action',title,why,options:opt.options,signal}); }
      // 12-15 권한 모드를 따른다: '나 대신 승인'은 위험한 것만 묻고, '모두 승인'은 묻지 않는다.
      // 시연 영상(별도 창·예시 데이터)과 화면 캡처·녹화는 위험하지 않아 승인 요청 모드에서만 묻고, 실제 PC 조작(창 읽기·클릭·입력)은 모두 승인에서만 건너뛴다.
      const safeScreen = ['폴리크롬 시연 영상 만들기', '화면 캡처', '화면 녹화'].includes(title);
      if (agentMode === 'all' || (agentMode === 'delegate' && safeScreen)) { log('approval screen.action auto (' + agentMode + ') · ' + String(title).slice(0, 40)); return true; }
      if (!pet) return askUserApproval({op:'screen.action',title,why,signal});
      const result = await dialog.showMessageBox({type:'question',buttons:['취소','허용'],defaultId:0,cancelId:0,message:title,detail:why,signal});
      return result.response===1 && !signal.aborted;
    };
    // A standalone still-image request supersedes earlier montage instructions.
    const newStill = /(?:사진|그림|이미지|일러스트)(?:을|를)?\s*(?:하나|한\s*장|1장)?\s*(?:좀\s*)?(?:만들어|그려|생성해)\s*(?:줘|주세요|줄래|줄래요|봐)?[.!?~\s]*$/u.test(question);
    if (newStill && !images?.length && !/영상|릴스|비디오|편집|합성|찾아|검색|코드|방법|3D/i.test(question)
        && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id)) {
      return await makeImage({ lastUser, messages, web, started, folder });
    }
    if(selection&&!pet&&!images?.length&&!pdfPaths.some(Boolean)&&require('./projectCheck').request(question)){
      let text='프로젝트 루트 폴더를 연결한 뒤 다시 요청해 주세요.';
      if(folder){
        if(!await approve('로컬 폴더 읽기',folder))return {aborted:true};
        signal.throwIfAborted();
        text=require('./projectCheck').inspect(folder);
      }
      send('delta',{text});send('status',{state:'ready',head:head.id,text:'준비됨'});
      return {ok:true,text,meta:{head:head.id,totalSeconds:(Date.now()-started)/1000}};
    }
    const chromeUrl=selection&&!pet&&!incognito&&!images?.length&&!pdfPaths.some(Boolean)&&require('./chromeForm').request(question);
    if(chromeUrl){
      const local=['localhost','127.0.0.1','[::1]'].includes(new URL(chromeUrl).hostname);
      const result=netguard.mode()==='closed'&&!local?{text:'폐쇄망 모드에서는 외부 웹페이지를 열 수 없습니다.'}:
        await require('./chromeForm').run({question,signal,approve,status,model:screenModel},chromeUrl,screenAgent.desktop);
      send('delta',{text:result.text});send('status',{state:'ready',head:head.id,text:'준비됨'});
      return {ok:true,text:result.text,meta:{head:head.id,totalSeconds:(Date.now()-started)/1000}};
    }
    const directFile = selection && !pet && !images?.length && !pdfPaths.some(Boolean) && require('./taskRoute').fileEdit(question);
    if (directFile && !folder) {
      const pick=await dialog.showOpenDialog({title:'파일을 작성하거나 수정할 작업 폴더 선택',properties:['openDirectory','createDirectory']});
      signal.throwIfAborted();
      if(pick.canceled || !pick.filePaths.length)return {aborted:true};
      folder=pick.filePaths[0];
    }
    const ownFolder = folder && [ROOT, __dirname, path.join(__dirname, 'renderer')]
      .some(dir => path.relative(dir, folder) === '');
    const designRequest = /디자인|스타일|테마|색상|글자색|배경색|버튼|입력창|간격|글꼴|폰트|여백|CSS|UI|HTML|레이아웃|배치|메뉴|단축키|도구\s*모음|툴바|(?:답변|응답)\s*(?:스타일|방식|형식|말투|길이)|말투|프롬프트|플레이스홀더/i.test(question);
    const ownDesign = ownFolder || /폴리크롬|polychrome|너의?\s*(?:앱|디자인|화면|UI|메뉴|단축키|말투|답변|응답|프롬프트)/i.test(question);
    const editDesign = classifyIntent(question) === 'edit' ||
      /(?:바꿔|수정해|추가해|옮겨|설정해|변경해|교체해|빼|없애)\s*(?:줘|주세요)[.!\s]*$/.test(question) || /(?:줄여|늘려|넓혀|좁혀|키워|옮겨|낮춰)\s*(?:줘|주세요)[.!\s]*$/.test(question);
    if (ownDesign && designRequest && editDesign && !images?.length && !pet) {
      const r = await agent.runProject({
        folder: path.join(__dirname, 'renderer'), request: question, design: true,
        permission: agentMode, signal, netClosed: true,
        rules: {name:'Polychrome UI', text:[
          '현재 폴더는 Polychrome renderer. 기존 파일에 SEARCH/REPLACE로 수정안을 만들고 적용은 사용자가 승인한다.',
          '먼저 interface.json을 read로 확인한다. menus는 메뉴 순서, composer는 입력창 버튼 순서, toolbar는 상단 버튼 동작과 순서(panel 필수).',
          'toolbar 허용 동작: '+uiConfig.actions.join(', ')+'. shortcuts는 기존 키의 기본 조합(Ctrl+K 형식), placeholder는 입력 안내, responseStyle은 일반 답변 말투와 형식만 설정한다.',
          'JSON 키를 유지한다. 색상과 배치는 styles.css와 voice-theme.css에서 선택자를 search한 뒤 수정한다. 권한·모델·작업 분류 변경은 지원하지 않는다.'
        ].join('\n')}
      });
      send('status', {state:'ready',head:head.id,text:'준비됨'});
      return {ok:true, text:r.text, agent:r.agent, steps:r.progress,
        meta:{head:head.id,agent:r.agent,...r.lastUsage,contextLimit:ctxFor(HEADS.violet),ms:Date.now()-started}};
    }
    const router=require('./taskRoute');
    const streamScreen = !incognito && !images?.length && STREAM_SCREEN_Q.test(lastUser);
    const task=directFile ? {action:'EDIT',local:true,request:lastUser} : streamScreen ? {action:'SCREEN',request:lastUser} : selection && !quick && !pet && !compoundStep && !pdfPaths.some(Boolean)
      ? await router.decide({messages,question,folder,images,previousMedia,signal,
          services:!incognito && !images?.length && !!global.__mcpM,
          model:(prompt,data,opt)=>screenModel(prompt,data,opt,HEADS.luma)})
      : router.route(messages,folder,images?.length||previousMedia?.length);
    const projectIntent=directFile?'edit':task.action==='EDIT'
      ? (classifyIntent(question)==='edit'?'edit':await judgeEditIntent(question,messages))
      : task.action?'question':classifyIntent(lastUser);
    signal.throwIfAborted();
    if(!task.follow)previousMedia=undefined;
    const respondLocal=(text,meta={})=>{
      send('delta',{text}); send('status',{state:'ready',head:head.id,text:'준비됨'});
      return {ok:true,text,meta:{head:head.id,totalSeconds:(Date.now()-started)/1000,...meta}};
    };
    let localRoot=folder;
    const sourceVideo=task.video && !task.remote && !/재편집|자막만|편집해|잘라|이어\s*붙/.test(task.request)
      && (images?.length || previousMedia?.length || task.target || (folder && /사진|이미지/.test(task.request)));
    if(task.target && (task.inspect||sourceVideo)){
      localRoot=path.resolve(task.target);
      if(!folder||path.resolve(folder).toLowerCase()!==localRoot.toLowerCase()){
        if(!await approve('로컬 폴더 읽기',localRoot))return respondLocal('폴더 읽기를 취소했어요.');
      }
      signal.throwIfAborted();
    }
    if((task.inspect||sourceVideo)&&localRoot){
      try{if(!fs.statSync(localRoot).isDirectory())throw Error();}
      catch{return respondLocal('폴더를 열 수 없어요. 경로와 접근 권한을 확인해 주세요.\n'+localRoot);}
    }
    const investigate=async()=>{
      send('route',{label:'로컬 프로젝트 조사',to:head.id,seconds:0,via:head.id});
      const r=await agent.runProject({folder:localRoot,readOnly:true,maxSteps:8,signal,permission:agentMode,
        request:'이전 질문(참고용)\n'+task.history+'\n현재 질문\n'+question});
      send('status',{state:'ready',head:head.id,text:'준비됨'});
      return {ok:true,text:r.text,meta:{head:head.id,tier:'프로젝트 조사',...r.lastUsage,contextLimit:ctxFor(HEADS.violet),ms:Date.now()-started},steps:r.progress};
    }
    if((task.inspect || (task.action==='EDIT' && projectIntent!=='edit')) && localRoot && !images?.length)return await investigate();
    if(sourceVideo){
      const selected=images?.length?images:previousMedia||[];
      const assets=collectAssets([],selected);
      try{
        const files=assets.list.map(a=>a.path);
        for(const im of selected)if(im.videoPath&&!files.includes(im.videoPath))files.push(im.videoPath);
        if(!selected.length && localRoot){
          const names=await fs.promises.readdir(localRoot,{withFileTypes:true});
          files.push(...names.filter(e=>e.isFile()&&/\.(png|jpe?g|webp)$/i.test(e.name))
            .map(e=>e.name).sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})).map(n=>path.join(localRoot,n)));
        }
        if(!files.length)return respondLocal('사용할 사진이나 원본 영상 파일을 찾지 못했어요.');
        const wantsMusic=/음악|브금|bgm/i.test(task.request)&&!/무음|음악\s*(없이|빼|넣지)/.test(task.request);
        let music;
        if(wantsMusic && musicReady()){
          const m=await makeMusic({lastUser:task.request+'\n영상 분위기에 맞는 가사 없는 배경음악을 생성해 주세요.',messages,started});
          music=m?.meta?.music;
        }
        signal.throwIfAborted();
        status('사진과 영상으로 소개 영상을 만드는 중');
        const result=await require('./montage').montage({files,request:task.request,dir:outDir('영상'),signal,music:music?.file});
        const text='자료 '+result.count+'개로 '+result.duration+'초 소개 영상을 만들었어요.'+
          (music?.file?' 생성한 배경음악을 넣었어요.':wantsMusic?' 음악을 생성하지 못해 무음으로 저장했어요.':' 무음 영상이에요.')+'\n파일: '+result.file;
        return respondLocal(text,{video:{...result,kind:'video',music:music?.file},music});
      }finally{for(const f of assets.tmps)fs.rmSync(f,{force:true});}
    }
    const localOnly=task.local&&!task.remote&&!task.video;
    const compareScreen = streamScreen || (!incognito && !images?.length && /^(?:지금\s*)?(?:내\s*)?화면\s*(?:변화|변경된?\s*부분|바뀐\s*부분)(?:를|을)?\s*(?:분석|확인|보여|알려|봐)/.test(lastUser));
    const screenCandidate=compareScreen || !task.action || ['SCREEN','VIDEO'].includes(task.action);
    if (!(screenCandidate && global.__screenrec && !localOnly && !images?.length && screenAgent.candidate(question))) screenAgent.clearPending(); // 보류된 시연 영상은 바로 다음 말에서만 이어 받는다
    if (!compareScreen && screenCandidate && !localOnly && global.__screenrec && !images?.length && screenAgent.candidate(question)) {
      status('화면 작업 요청을 확인하는 중');
      const classify = head === HEADS.quartz ? async (instruction, data) => {
        try {
          const format = { type:'json_schema', json_schema:{name:'screen_intent', schema:{
            type:'object', properties:{action:{type:'string',enum:['OTHER','CHECK']}}, required:['action'], additionalProperties:false
          }}};
          const plan = await screenModel('화면 캡처, 녹화, 어떤 주제든 새 영상 제작, PC 조작을 직접 요청하면 CHECK, 그 외 일반 질문은 OTHER. JSON으로 답하세요.', data, {format,max_tokens:32}, HEADS.quartz);
          if (plan.action === 'OTHER') return plan;
        } catch (err) { signal.throwIfAborted(); }
        return screenModel(instruction, data);
      } : screenModel;
      const projectContext = folder && !task.remote && !task.video && !pet;
      const result = await screenAgent.run({question:task.video?task.request:question,model:screenModel,classify,approve,signal,
        project:projectContext ? {name:path.basename(folder),previous:task.history} : null,rec:global.__screenrec,outDir,log,status,appWin:()=>win,
        review: HEADS.violet.vision ? jsonModel : null,
        lessonFile: incognito ? null : path.join(app.getPath('userData'),'story-layouts.json')});
      signal.throwIfAborted();
      if (result?.inspectProject && projectContext)return await investigate();
      if (result) {
        if (result.video && result.video.file && musicReady() && await judgeMusicMix(question)) { log('video + music in one request'); send('delta',{text:result.text+'\n\n'}); return await composeWithMusic({ lastUser: question, videoFile: result.video.file, messages, started, baseText: result.text, src0: result.video }); }
        send('delta',{text:result.text});
        send('status',{state:'ready',head:head.id,text:'준비됨'});
        return {ok:true,text:result.text,meta:{head:head.id,...(result.video?{video:result.video}:{}),totalSeconds:(Date.now()-started)/1000}};
      }
    }
    let serviceNote = '\n[현재 요청] 일반 채팅 MCP 도구 목록을 이번 요청에서 확인하지 않았습니다.';
    // 12-15 연결한 서비스(MCP: Notion·Linear·Figma 등)가 있으면 모델이 도구가 필요한지 판단해서 쓴다. 시크릿 대화·사진 첨부에서는 쓰지 않는다.
    if ((!task.action||task.remote) && !localOnly && !task.video && !incognito && !(Array.isArray(images) && images.length) && String(question || '').trim() && String(question).length <= 2000) {
      let mm = null; try { mm = global.__mcpM && global.__mcpM(); } catch { /* 없음 */ }
      if (mm && mm.list().servers.some((s) => s.enabled)) {
        const r = await require('./mcpChat').run({ question, model: screenModel, onCatalog: note => { serviceNote = note; }, mcp: { tools: () => mm.tools(), figmaBridge:mm.figmaBridge, call: (s, n, a) => mm.call(s, n, a) }, approve, mode: agentMode, status, signal, log });
        signal.throwIfAborted();
        if (r) { send('delta', { text: r.text }); send('status', { state: 'ready', head: head.id, text: '준비됨' }); return { ok: true, text: r.text, meta: { head: head.id, totalSeconds: (Date.now() - started) / 1000 } }; }
      }
    }
    if (compareScreen) {
      if (!await approve('화면 변화 분석',streamScreen?'기본 모니터를 약 3초간 연속 캡처하고 가장 큰 변화의 전후를 로컬 모델로 비교합니다.':'기본 모니터를 1초 간격으로 두 번 캡처하고 달라진 영역을 로컬 모델로 비교합니다.')) return {aborted:true};
      signal.throwIfAborted();
      status('화면 변화를 확인하는 중…');
      let diff;
      if (streamScreen) {
        const petWindow = global.__pet;
        try {
          if (petWindow?.hideForShot) { petWindow.hideForShot(true); await sleep(250); }
          let notified = false;
          diff = await require('./screenStream').observe({signal,capture:()=>captureScreenForJade(true,true),
            onChange:regions=>{
              if (!notified) status('변화 감지 · 위치 '+regions[0].x+', '+regions[0].y);
              notified = true;
            }});
        } finally { petWindow?.hideForShot?.(false); }
      } else {
        const before = await captureScreenForJade(true);
        await sleep(1000);
        signal.throwIfAborted();
        const after = await captureScreenForJade(true);
        diff = before && after && require('./perception').changes(before, after);
      }
      signal.throwIfAborted();
      if (!diff) throw Error('두 화면을 같은 크기로 캡처하지 못했습니다.');
      if (!diff.crops.length) {
        const text = streamScreen?'관찰 중 뚜렷한 변화를 감지하지 못했습니다.':'두 화면에서 뚜렷한 변화를 감지하지 못했습니다.';
        send('delta',{text}); send('status',{state:'ready',head:head.id,text:'준비됨'});
        return {ok:true,text,meta:{head:head.id,totalSeconds:(Date.now()-started)/1000}};
      }
      images = diff.crops.map(img=>({url:'data:image/jpeg;base64,'+img.toJPEG(85).toString('base64')}));
      messages = messages.slice();
      const last = messages.at(-1);
      const timing = streamScreen?'\n'+diff.stats.frames+'프레임 중 변화 감지 '+diff.stats.changes+'회. 첨부는 시작 후 '+diff.t+'ms의 대표 변화만 보여줍니다.':'';
      messages[messages.length-1] = {...last,content:last.content+timing+'\n영역별로 변경 전, 후 순서의 이미지 두 장씩입니다. 보이는 차이만 설명하세요. 좌상단 좌표 '+diff.regions.map(r=>'('+r.x+','+r.y+')').join(', ')};
    } else if (screenCandidate && !incognito && !(Array.isArray(images) && images.length) && (SCREEN_Q.test(lastUser) || (/(화면|스크린|모니터|screen)/i.test(lastUser) && lastUser.length < 100 && await judgeScreenLook(lastUser)))) {
      if(!await approve('화면 보기','기본 모니터의 현재 화면을 로컬 모델로 분석합니다.')) return {aborted:true};
      signal.throwIfAborted();
      status('화면을 보는 중…');
      const shot = await captureScreenForJade();
      if (shot) { images = [{ url: shot }]; log('screen capture ' + Math.round(shot.length / 1024) + 'KB'); }
      else { const t = '화면을 캡처하지 못했어요. 잠시 뒤 다시 말씀해 주세요.'; send('delta', { text: t }); send('status', { state: 'ready', head: head.id, text: '준비됨' }); return { ok: true, text: t, meta: { head: head.id, totalSeconds: (Date.now()-started)/1000 } }; }
    }
    if (head.id === 'jade' && !(Array.isArray(images) && images.length)) {
      let cmd = null; try { const jc = incognito ? jadeCtxTmp : jadeCtx; jc.google = googleAllowed(incognito) ? jadeGoogle() : null; jc.notify = jadeNotify; jc.draftReply = incognito ? null : draftReply; jc.meeting = incognito ? null : jadeMeeting; jc.draftDoc = incognito ? null : draftDoc; jc.makePack = incognito ? null : jadeMakePack; jc.docsDir = path.join(app.getPath('documents'), 'Jade'); jc.dirs = { '다운로드': app.getPath('downloads'), '바탕화면': app.getPath('desktop'), '문서': app.getPath('documents') }; jc.noMeeting = false; let recText = lastUser;
        let skipRules = false; jadeTo = undefined;
        if (!incognito && lastUser.length <= 200 && !/^(?:네|넵|응|예|그래|좋아|아니요?|아뇨|싫어|ㅇㅇ|취소|해\s*줘)[\s.!요]*$/.test(lastUser)) { const pa = [...messages].reverse().find((x) => x.role === 'assistant'), pu = [...messages].reverse().filter((x) => x.role === 'user')[1]; const paT = pa ? String(pa.content || '') : '';
          let rs = {}; try { rs = (await jadeMeeting.status()) || {}; } catch { /* 상태 모름 */ }
          const rr = await jadeRoute(lastUser, paT, pu ? String(pu.content || '') : '', { on: !!rs.on, paused: !!rs.paused, hasLast: !!(jadeMeeting.latest() && jadeMeeting.latest().file), todos: (() => { try { return jadeStoreFor(incognito).listTodos().slice(0, 10).map((x) => String(x.title).slice(0, 24)); } catch { return []; } })(), memos: (() => { try { return jadeStoreFor(incognito).listMemos().slice(0, 10).map((x) => String(x.text).slice(0, 24)); } catch { return []; } })() }); const rt = rr === undefined ? undefined : rr.cmd; jadeTo = rr ? rr.to : undefined; log('jade route -> ' + (rt === undefined ? '(실패: 규칙으로)' : (rt === null ? 'none' : rt) + ' / to ' + jadeTo));
          if (rt) recText = rt; else if (rt === null) skipRules = true; }
        if (!skipRules) cmd = await require('./jade/commands').handle(recText, { store: jadeStoreFor(incognito), ctx: jc }); } catch (e) { if (e.name === 'AbortError' || (aborter && aborter.signal.aborted)) throw Object.assign(new Error('중단'), { name: 'AbortError' }); log(`jade command failed: ${e.message}`); }
      if (cmd) {
        send('route', { label: '비서 기록', to: 'jade', seconds: 0, via: 'jade' });
        send('delta', { text: cmd.text });
        send('status', { state: 'ready', head: 'jade', text: 'Jade 준비됨' });
        log(`jade cmd ${cmd.intent}`);
        if (cmd.intent === 'events.view' && win && !win.isDestroyed()) { try { win.show(); } catch { /* 무시 */ } win.webContents.executeJavaScript('window.PolyApp && window.PolyApp.openCal && window.PolyApp.openCal()').catch(() => {}); }
        return { ok: true, text: cmd.text, meta: { head: 'jade', tier: null, jade: cmd.intent, ...(cmd.file && /\.(wav|mp3)$/i.test(cmd.file) ? { video: { file: cmd.file, kind: 'audio' } } : {}), totalSeconds: (Date.now() - started) / 1000 } };
      }
    }
    // 12-12 올린 그림을 스타일 등으로 고쳐 달라는 요청이면 그림 고치기(img2img). 화면·UI 사진에 "바꿔줘"만 있는 경우는 건드리지 않도록 스타일·다시 그려 같은 낱말이 있어야 한다.
    // 12-12 편집 되묻기에 대한 답: 앞서 되물은 그림과 원래 요청을 이어서 편집한다(30분 안, 바로 앞 답이 그 질문일 때만)
    if (!(Array.isArray(images) && images.length) && pendingEdit && Date.now() - pendingEdit.at < 30 * 60000) {
      const prevQ = [...messages].slice(0, -1).reverse().find((m) => m.role === 'assistant');
      if (prevQ && String(prevQ.content || '').startsWith(pendingEdit.q.slice(0, 24))) { images = [{ name: 'src.png', url: pendingEdit.url }]; lastUser = pendingEdit.req + '\n(되물음에 대한 사용자의 답: ' + lastUser + ')'; lastUserEditFollow = true; log('image edit clarification answered'); }
      pendingEdit = null;
    }
    { const pvg = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const gf = pvg && (/파일:\s*(.+?diagram-[^\s\\/]+\.png)\s*$/m.exec(String(pvg.content || '')) || [])[1]; const gp = gf ? path.resolve(String(gf).trim()) : null; const gm = gp ? gp.replace(/\.png$/, '.mmd') : null;
      if (gm && fs.existsSync(gm) && isOutPath(gp) && !(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && await judgeFollowUp(lastUser, messages, '도표')) { log('diagram edit request'); return await makeDiagram({ lastUser, messages, started, prevCode: fs.readFileSync(gm, 'utf8'), source: '' }); } }
    { const pvd = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const df = pvd && (/파일:\s*(.+?\.(?:pptx|docx|xlsx))\s*$/m.exec(String(pvd.content || '')) || [])[1]; const dp = df ? path.resolve(String(df).trim()) : null;
      if (dp && fs.existsSync(dp + '.spec.json') && docReady() && isOutPath(dp) && !(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && await judgeFollowUp(lastUser, messages, '문서')) { let ps = null; try { ps = JSON.parse(fs.readFileSync(dp + '.spec.json', 'utf8')); } catch { /* 없음 */ } if (ps) { log('doc edit request'); return await makeDoc({ lastUser, messages, started, prevSpec: ps }); } } }
    { const pvl = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const lf = pvl && (/파일:\s*(.+?logo-[^\s\\/]+\.png)\s*$/m.exec(String(pvl.content || '')) || [])[1]; const lp = lf ? path.resolve(String(lf).trim()) : null; const lsvg = lp ? lp.replace(/\.png$/, '.svg') : null;
      if (lsvg && fs.existsSync(lsvg) && genIs(lp) && !(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && await judgeFollowUp(lastUser, messages, '로고')) { log('logo edit request'); return await makeLogo({ lastUser, messages, started, prevSvg: lsvg }); } }
    // 12-12 이어서 편집: 첨부가 없어도 바로 앞 답이 이 앱이 만든 그림이고 짧은 수정 말(색·추가·삭제 등)이면 그 그림을 이어서 고친다
    if (!(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && String(lastUser || '').length < 160 && !IMAGE_ASK.test(lastUser || '') && /(바꿔|바꾸|바꿔줘|없애|지워|빼\s*줘|추가|넣어|칠해|변경|색으로|더\s*(밝게|어둡게|크게|작게)|말고|(오른쪽|왼쪽|위쪽|아래쪽|가운데|가장자리|맨\s*(위|아래)|그\s*(책|컵|숟가락|물건|부분)|거기|그쪽|그거|그걸)[^\n?]{0,40}(요|만|으로|이에요|입니다)?\.?$)/.test(lastUser || '')) {
      try {
        const prevA = [...messages].slice(0, -1).reverse().find((m) => m.role === 'assistant');
        const fm = prevA && /파일:\s*(.+?\.png)\s*$/m.exec(String(prevA.content || ''));
        const pf = fm && path.resolve(fm[1].trim());
        if (pf && genIs(pf) && fs.existsSync(pf)) { images = [{ name: path.basename(pf), url: 'data:image/png;base64,' + fs.readFileSync(pf).toString('base64') }]; log('image follow-up edit of ' + path.basename(pf)); lastUserEditFollow = true; }
      } catch (e) { log('follow-up edit lookup failed: ' + e.message); }
    }
    { const prevMC = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const gc = prevMC && ((prevMC.meta && prevMC.meta.model3d && prevMC.meta.model3d.glb) || (/파일:\s*(.+?model-cad-[^\s]+\.glb)\s*$/m.exec(String(prevMC.content || '')) || [])[1]); const gcp = gc ? path.resolve(String(gc).trim()) : null; const cc = gcp ? gcp.replace(/\.glb$/, '.cad.py') : null; const cadPrev = cc && /model-cad-/.test(path.basename(cc)) && fs.existsSync(cc) ? cc : null;
      if (cadPrev && !(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber'].includes(head.id) && cadReady() && await judgeFollowUp(lastUser, messages, '정밀 부품(CAD)')) { log('cad edit request'); return await makeCad({ lastUser, messages, started, prevCode: cadPrev }); } }
    { const prevMA = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const gp0 = prevMA && ((prevMA.meta && prevMA.meta.model3d && prevMA.meta.model3d.glb) || (/파일:\s*(.+?\.glb)\s*$/m.exec(String(prevMA.content || '')) || [])[1]); const gp = gp0 ? path.resolve(String(gp0).trim()) : null; const sp = gp ? gp.replace(/\.glb$/, '.src.png') : null; const pm3 = gp && fs.existsSync(gp) && fs.existsSync(sp) ? { glb: gp, srcImage: sp } : null; // 사진으로 만든 3D 는 옆에 원본 사진(.src.png)이 있다
      const noImgE = !(Array.isArray(images) && images.length);
      if (pm3 && noImgE && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && await judgeFollowUp(lastUser, messages, '3D 모델')) { log('model3d (from image) edit request'); return await makeModelEdit({ lastUser, messages, prev: pm3, started }); } }
    { const att = (Array.isArray(images) ? images : []).find((x) => x && !x.frame && !x.videoPath && /^data:image\//.test(x.url || '')); const imgOf = (x) => (x && x.role === 'assistant' && ((x.meta && x.meta.image && x.meta.image.file) || (/파일:\s*(.+?\.png)\s*$/m.exec(String(x.content || '')) || [])[1])) || null; const pFile0 = [...messages].slice(0, -1).reverse().slice(0, 8).map(imgOf).find(Boolean); const pFile = pFile0 && genIs(pFile0) && fs.existsSync(path.resolve(String(pFile0).trim())) ? path.resolve(String(pFile0).trim()) : null;
      if (/3\s*[dD]|입체|3차원/.test(lastUser || '')) log('image3d check: att=' + !!att + ' pFile=' + (pFile ? path.basename(pFile) : 'none') + ' head=' + head.id + ' ready=' + image3dReady());
      if ((att || pFile) && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && image3dReady() && (/(이|그|위|방금|저)\s*(그림|사진|이미지|인형|캐릭터|것|거).{0,12}(3\s*[dD]|입체|3차원)/.test(lastUser || '') || await judgeImage3D(lastUser, !!att))) { return await makeModelFromImage({ lastUser, image: att ? { url: att.url } : { file: pFile }, started }); } }
    { const pvm = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const mf = pvm && (/파일:\s*(.+?music-[^\s\\/]+\.(?:mp3|wav))\s*$/m.exec(String(pvm.content || '')) || [])[1]; const mp = mf ? path.resolve(String(mf).trim()) : null; const mj = mp ? mp.replace(/\.(mp3|wav)$/, '.json') : null;
      if (mj && fs.existsSync(mj) && !(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber'].includes(head.id) && musicReady()) { let pj = null; try { pj = JSON.parse(fs.readFileSync(mj, 'utf8')); } catch { /* 정보 없음 */ } if (pj && pj.wav && fs.existsSync(pj.wav) && await judgeFollowUp(lastUser, messages, '음악')) { log('music follow-up request'); return await makeMusic({ lastUser, messages, started, prev: pj }); } } }
    let makeKind = null; const _attIdx = String(lastUser || '').search(/\n\n\[첨부 파일: /); const _ua = _attIdx >= 0 ? String(lastUser).slice(0, _attIdx) : String(lastUser || ''); const _att = _attIdx >= 0 ? String(lastUser).slice(_attIdx) : '';
    { // 영상이 있는 대화에서 "다시 편집해 줘 / 음악 만들어 넣어 줘"는 만든 영상을 다시 편집한다(낱말이 아니라 모델이 뜻을 읽는다)
      const rs = !(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber'].includes(head.id) ? await recentReelSource(messages) : null;
      if (rs && _ua.trim().length > 3) { let intent = await judgeVideoFollow(_ua); let prevMusic = rs.music && fs.existsSync(rs.music) ? rs.music : null;
        if (!prevMusic && intent === 'REEDIT' && rs.file && rs.file !== rs.raw && fs.existsSync(rs.file)) { // 앞서 만든 영상에 깔린 음악을 그대로 뽑아 다시 쓴다("노래는 괜찮은데")
          const tm = path.join(require('os').tmpdir(), 'poly-prevbgm-' + Date.now() + '.mp3'); await new Promise((res) => require('child_process').execFile(require('./videoedit').findFfmpeg(), ['-y', '-i', rs.file, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', tm], { windowsHide: true, timeout: 60000 }, () => res())); if (fs.existsSync(tm) && fs.statSync(tm).size > 20000) prevMusic = tm; }
        if (intent === 'MIX') { log('reel: new music + reedit'); return await composeWithMusic({ lastUser: _ua, videoFile: rs.file, messages, started }); }
        if (intent === 'REEDIT' && !prevMusic && musicReady()) { log('reel: reedit without music -> make music too'); intent = 'MIX'; }
        if (intent === 'MIX') { log('reel: new music + reedit'); return await composeWithMusic({ lastUser: _ua, videoFile: rs.file, messages, started }); }
        if (intent === 'REEDIT') { log('reel: reedit'); const r = await reelsEdit({ src: rs, lastUser: _ua, musicFile: prevMusic, started }); const txt = r && !r.error ? '릴스처럼 빠르게 다시 편집했어요. 구간 ' + r.segs + '개 · ' + r.seconds + '초' + (r.vertical ? ' · 세로 9:16' : '') + (r.mixed ? ' · 앞서 만든 음악을 깔고 ' + (r.bpm ? r.bpm + ' BPM 박자에 컷을 맞췄어요' : '') : '') + '\n파일: ' + r.file : '다시 편집하지 못했어요: ' + String(r && r.error || '').slice(0, 120); send('imgprog', { done: true }); send('delta', { text: txt }); send('status', { state: 'ready', head: 'amber', text: 'Amber 준비됨' }); return { ok: true, text: txt, meta: { head: 'amber', tier: null, totalSeconds: (Date.now() - started) / 1000, ...(r && !r.error ? { video: { file: r.file, kind: 'video', raw: rs.raw, scenes: rs.scenes, music: prevMusic || undefined, reel: r.reel } } : {}) } }; } } }
    if (!(Array.isArray(images) && images.length) && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && (!MODEL3D_ASK.test(_ua || '') || /(mm|밀리|지름|반지름|구멍|플랜지|브래킷|볼트|너트|기어|STL|STEP|CAD|캐드|부품|프린트|프린터)/i.test(_ua || '')) && !DESIGN_ASK.test(_ua || '') && _ua.trim().length >= 3 && _ua.length <= 600) { const _pa = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); makeKind = localOnly || task.action==='CHAT' ? null : await judgeMake(_ua, { folder: !!folder, prev: _pa ? String(_pa.content || '').replace(/\s+/g, ' ').slice(0, 120) : '' }); if (head.id === 'iris' && makeKind !== 'DIAGRAM') makeKind = null; } // 12-15 Magenta 로 고른 대화도 구조도·흐름도 요청은 그림 모델(글자 깨짐)이 아니라 다이어그램으로 // 12-14 600자는 비용 한도일 뿐 뜻은 모델이 정한다 // 프로젝트 폴더가 연결된 대화에서도 노래·효과음 만들기는 알아듣는다(그 밖의 만들기는 폴더 대화에서 건너뜀)
    if (makeKind === 'DIAGRAM' && !(Array.isArray(images) && images.length)) { log('diagram request new'); return await makeDiagram({ lastUser: _ua, messages, started, prevCode: null, source: _att }); }
    if (Array.isArray(images) && images.length && !folder && docReady() && ['luma', 'chroma', 'jade', 'amber'].includes(head.id) && /(엑셀|표로|xlsx|워드|문서로|docx)/.test(_ua) && /(만들|바꿔|옮겨|정리|뽑아|변환)/.test(_ua) && !/(그림|로고|사진을?\s*(고쳐|바꿔|편집))/.test(_ua)) { log('doc from photo request'); return await makeDoc({ lastUser: _ua, messages, started, prevSpec: null, source: _att, images }); }
    if (makeKind === 'DOC' && docReady() && !(Array.isArray(images) && images.length)) { log('doc request new'); return await makeDoc({ lastUser: _ua, messages, started, prevSpec: null, source: _att }); }
    if (makeKind === 'SFX' && musicReady() && !(Array.isArray(images) && images.length)) { log('sfx request'); return await makeMusic({ lastUser, messages, started, sfx: true }); }
    if (makeKind === 'MUSIC' && musicReady() && !(Array.isArray(images) && images.length)) { const rv = recentVideoFile(messages); if (rv && await judgeMusicMix(lastUser)) { log('music + video mix request'); return await composeWithMusic({ lastUser, videoFile: rv, messages, started }); } log('music request'); return await makeMusic({ lastUser, messages, started }); }
    if (makeKind === 'LOGO' && !(Array.isArray(images) && images.length)) { log('logo request new'); return await makeLogo({ lastUser, messages, started, prevSvg: null }); }
    if (makeKind === 'CAD' && cadReady() && !(Array.isArray(images) && images.length)) { log('cad request new'); return await makeCad({ lastUser, messages, started, prevCode: null }); }
    { const noImg0 = !(Array.isArray(images) && images.length); const prevM = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const pm = prevM && prevM.meta && prevM.meta.model3d && prevM.meta.model3d.code || (prevM && (/파일:\s*(.+?model-[^\s]+)\.glb\s*$/m.exec(String(prevM.content || '')) || [])[1] && (/파일:\s*(.+?model-[^\s]+)\.glb\s*$/m.exec(String(prevM.content || '')))[1] + '.code.py');
      const m3New = makeKind === 'MODEL3D' || (MODEL3D_ASK.test(lastUser || '') && !/[?？]\s*$/.test(lastUser || '') && !/(유니티|unity|언리얼|unreal|스크립트|c#)/i.test(lastUser || '')); const m3Edit = !m3New && pm && await judgeFollowUp(lastUser, messages, '3D 모델');
      if (noImg0 && (!folder || makeKind === 'MODEL3D') && ['luma', 'chroma', 'jade', 'amber'].includes(head.id) && (m3New || m3Edit)) { log('model3d request ' + (m3Edit && !m3New ? 'edit' : 'new')); return await makeModel3D({ lastUser, started, prevPy: m3Edit ? path.resolve(String(pm)) : null }); } }
    { const noImg = !(Array.isArray(images) && images.length); const prevA = [...messages].slice(0, -1).reverse().find((x) => x.role === 'assistant'); const pf = prevA && prevA.meta && prevA.meta.design && prevA.meta.design.file; const pf2 = pf || (prevA && /파일:\s*(.+?design-[^\s]+\.html)\s*$/m.exec(String(prevA.content || '')) || [])[1];
      const wantNew = makeKind === 'DESIGN' || (DESIGN_ASK.test(lastUser || '') && !/[?？]\s*$/.test(lastUser || '') && !/(유니티|unity|언리얼|unreal|스크립트|코드|c#|react|리액트)/i.test(lastUser || '')); const wantEdit = !wantNew && pf2 && await judgeFollowUp(lastUser, messages, '화면 시안');
      if (noImg && (!folder || makeKind === 'DESIGN') && ['luma', 'chroma', 'jade', 'amber'].includes(head.id) && (wantNew || wantEdit)) { log('design request ' + (wantEdit && !wantNew ? 'edit' : 'new')); return await makeDesign({ lastUser, messages, started, prevFile: wantEdit ? path.resolve(String(pf2)) : null }); } }
    { const vl = (Array.isArray(images) ? images : []).filter((x) => x && x.videoPath); const v0 = vl[0]; const lu0 = String(lastUser || '').replace(/\n\(첨부 영상[\s\S]*$/, '');
      const vj = v0 ? await judgeVideoEdit(lastUser) : false;
      if (vj === 'REEL' && vl.length === 1 && !/^\[영상 소리 받아쓰기/.test(String(v0.audio || '').trim())) { // 말소리가 없는 영상을 릴스처럼 꾸며 달라는 요청: 장면 엔진 + 새 음악. 말소리가 있으면 그 소리를 살려야 하므로 아래의 일반 편집으로 간다
        const src0 = { raw: v0.videoPath, scenes: await splitScenes(v0.videoPath) }; log('reel from attached video: scenes=' + src0.scenes.length);
        if (src0.scenes.length && musicReady()) return await composeWithMusic({ lastUser: lu0, videoFile: v0.videoPath, messages, started, src0 });
        if (src0.scenes.length) { const q = await reelsEdit({ src: src0, lastUser: lu0, musicFile: null, started }); if (q && !q.error) { const txt = '릴스처럼 편집했어요. 구간 ' + q.segs + '개 · ' + q.seconds + '초' + (q.vertical ? ' · 세로 9:16' : '') + '\n파일: ' + q.file; send('imgprog', { done: true }); send('delta', { text: txt }); send('status', { state: 'ready', head: 'amber', text: 'Amber 준비됨' }); return { ok: true, text: txt, meta: { head: 'amber', tier: null, totalSeconds: (Date.now() - started) / 1000, video: { file: q.file, kind: 'video', raw: src0.raw, scenes: src0.scenes, reel: q.reel } } }; } log('reel attached failed: ' + (q && q.error)); } }
      if (vj) { log('video edit request' + (vl.length > 1 ? ' (' + vl.length + ' videos)' : '')); return await makeVideoEdit({ lastUser, vids: vl.map((x) => ({ path: x.videoPath, audio: x.audio || '' })), started, messages, images }); } }
    if (Array.isArray(images) && images.length && ['luma', 'chroma', 'jade', 'amber', 'iris'].includes(head.id) && (lastUserEditFollow || (images[0] && images[0].box && !/[?？]\s*$/.test(lastUser || '')) || (images[0] && /^data:image\//.test(images[0].url || '') && String(lastUser || '').trim().length > 1 && await judgeImageEdit(lastUser, !!folder))) && images[0] && /^data:image\//.test(images[0].url || '')) {
      return await makeImage({ lastUser, messages, web, started, folder, initUrl: images[0].url, pointBox: images[0].box || null });
    }
    if (!(Array.isArray(images) && images.length) && (head.id === 'iris' || (['luma', 'chroma', 'jade', 'amber'].includes(head.id) && (IMAGE_ASK.test(lastUser) || jadeTo === 'image' || makeKind === 'IMAGE')))) {
      return await makeImage({ lastUser, messages, web, started, folder });
    }
    if (head.id === 'jade' && jadeTo === 'screen' && !incognito && !(Array.isArray(images) && images.length)) {
      send('status', { state: 'busy', head: 'jade', text: '화면을 보는 중…' });
      const shot = await captureScreenForJade();
      if (shot) { images = [{ url: shot }]; log('jade screen capture(해석기) ' + Math.round(shot.length / 1024) + 'KB'); }
      else { const t = '화면을 캡처하지 못했어요. 잠시 뒤 다시 말씀해 주세요.'; send('delta', { text: t }); send('status', { state: 'ready', head: 'jade', text: 'Jade 준비됨' }); return { ok: true, text: t, meta: { head: 'jade', tier: null, jade: 'screen.fail', totalSeconds: 0 } }; }
    }
    // 12-07 "로컬 서버 띄워 줘 / 미리 보기에 열어 줘": 모델에게 묻지 않고 앱이 직접 띄운다
    if (serve.wantsServe(lastUser) && !(Array.isArray(images) && images.length)) {
      send('status', { state: 'busy', head: head.uiId || head.id, text: '로컬 서버 띄우는 중…' });
      const r = await servePreview(folder);
      send('preview:open', { url: r.url, server: true });
      const text = r.how === 'dev' ? `개발 서버를 띄웠습니다(${r.cmd}). 주소: ${r.url}
오른쪽 미리 보기에 열었습니다. 앱을 닫으면 서버도 꺼집니다.`
        : r.how === 'static' ? `프로젝트의 ${r.root === '.' ? '폴더' : r.root + ' 폴더'}를 내장 서버로 띄웠습니다. 주소: ${r.url}
오른쪽 미리 보기에 열었습니다.`
        : `${folder ? '이 프로젝트에는 열 수 있는 웹 페이지(index.html)가 없어서 ' : ''}시험 페이지를 내장 서버로 띄웠습니다. 주소: ${r.url}
오른쪽 미리 보기에 열었습니다.`;
      send('delta', { text });
      send('status', { state: 'ready', head: head.uiId || head.id, text: `${head.short} 준비됨` });
      return { ok: true, text, meta: { head: head.uiId || head.id, tier: null, served: r.url, totalSeconds: (Date.now() - started) / 1000 } };
    }
    let routed = null, smallTalk = false;
    const lastAsk0 = [...messages].reverse().find((m) => m.role === 'assistant');
    const answeringClarify = !!(lastAsk0 && String(lastAsk0.content || '').includes(CLARIFY));
    if (!localOnly && head.id === 'luma' && !answeringClarify && !keywordRoute(lastUser) && isSmallTalk(lastUser) && !(Array.isArray(images) && images.length)) {
      // 12-07 인사·이름 묻기 같은 가벼운 말은 폴더가 Unity 여도 Cyan 으로 보내지 않고 Chroma가 직접 답한다.
      smallTalk = true; routed = { label:'chat', to:'luma', seconds:0, via:selection }; send('route',routed);
    } else if (head.id === 'luma') {
      // Obvious keywords are routed by rule (instant, no model swap); Quartz (0.8B) only
      // handles ambiguous requests because it misclassified an Unreal question as Unity.
      // 12-07 질문을 먼저 본다(예전엔 게임 폴더면 무조건 Cyan 이라 "로컬 주소가 뭐냐" 도 Cyan 이 받았다).
      //  1) 낱말로 분명하면 그대로  2) 게임 폴더 + 고치기 요청·프로젝트 낱말(버그·스크립트·씬…)이면 그 엔진 헤드
      //  3) 나머지는 Quartz 가 나눈다. 게임 폴더에서 Quartz 가 unity/unreal 이라 하면 폴더의 엔진으로, 아니면 Amber(일반·웹)
      const pr = projectRoute(folder);
      // 12-07 규칙만으로 정한다(route.js). 0.8B Quartz 분류기는 일반 질문을 unity 로 잘못 나눠서 기본에서 뺐다. 켜려면 환경변수 POLY_QUARTZ_ROUTE=1.
      const prevTxt = (() => { const us = messages.filter((m) => m.role === 'user'); return String((lastAsk0 && lastAsk0.content) || '').slice(0, 1500) + ' ' + String((us.length > 1 && us[us.length - 2].content) || '').slice(0, 500); })();
      let c = routeRule(lastUser, pr, projectIntent === 'edit', prevTxt);
      if (selection==='chroma' && process.env.POLY_QUARTZ_ROUTE === '1' && c.via === 'rule') {
        let base = ROUTER_BASE;
        try { await ensureRouter(false); } catch (e) { log(`router unavailable, falling back: ${e.message}`); base = BASE; await ensureModel(HEADS.quartz); }
        send('status', { state: 'routing', head: 'quartz', text: 'Quartz가 요청을 분류하는 중…' });
        c = { ...(await classify(lastUser, base)), via: 'quartz' };
        if (pr && (c.label === 'unity' || c.label === 'unreal')) c.label = pr.label;
        if ((c.label === 'unity' || c.label === 'unreal') && !PROJ_WORDS.test(lastUser)) c = { ...c, label: 'chat' };
      }
      const target = { unity: 'cyan', unreal: 'crimson', web: 'amber', chat: 'amber' }[c.label];
      routed = { label: c.label, to: target, seconds: c.seconds, via: c.via };
      send('route', routed);
      head = { ...HEADS.luma, id:target, uiId:'luma', system:HEADS[target].system.replace(/Polychrome (Amber|Cyan|Crimson)/g,'Polychrome Luma') };
    }
    // 12-08 Jade 가 코딩·웹 질문을 받으면 전문 헤드(Cyan·Crimson·Amber)에게 넘긴다(같은 35B 라 모델을 다시 올리지 않음). 일반 대화·비서 일은 Jade 가 직접.
    if (head.id === 'jade' && !smallTalk) {
      const prevU = (() => { const us = messages.filter((m) => m.role === 'user'); return String((lastAsk0 && lastAsk0.content) || '').slice(0, 1500) + ' ' + String((us.length > 1 && us[us.length - 2].content) || '').slice(0, 500); })();
      const c = jadeTo !== undefined ? { label: { web_search: 'web', webdev: 'web', unity: 'unity', unreal: 'unreal' }[jadeTo] || 'chat' } : routeRule(lastUser, projectRoute(folder), projectIntent === 'edit', prevU);
      const helper = { unity: 'cyan', unreal: 'crimson', web: 'amber' }[c.label];
      if (helper === 'amber' && jadeTo === 'web_search') web = true; // 인터넷 찾기가 필요한 질문이면 Amber 가 웹 검색을 켜고 답한다(폐쇄망이면 앱이 안내)
      if (helper) { routed = { label: c.label, to: helper, seconds: 0, via: 'jade' }; send('route', routed); head = HEADS[helper]; log(`jade delegates -> ${helper}`); }
    }
    // 12-06 이미지가 붙은 질문은 그림을 볼 수 있는 35B(violet, mmproj)가 답한다. 에이전트 수정 루프로는 보내지 않는다.
    let imgs = Array.isArray(images) ? images.filter((x) => x && /^data:image\/(png|jpeg|webp|gif);base64,/.test(x.url || '')).slice(0, 34) : [];
    let editMemo = '';
    if (imgs.length) {
      if (!HEADS.violet || !HEADS.violet.vision) throw new Error('이미지를 볼 수 있는 모델(35B + mmproj)이 없습니다.');
      if (!head.vision) head = HEADS.cyan || head; // 12-07 헤드들은 같은 35B(그림 가능)라 고른 헤드 그대로 답한다
    }
    if (ownFolder && projectIntent === 'edit') {
      return respondLocal('폴리크롬 자체 수정은 UI 배치·스타일, 메뉴·버튼, 단축키와 응답 스타일만 지원해요.');
    }
    if (imgs.length && !smallTalk && folder && (isUnityProject(folder) || PA.isCodeProject(folder)) && projectIntent === 'edit') {
      send('status', { state: 'busy', head: head.uiId || head.id, text: '첨부한 영상·사진을 먼저 꼼꼼히 보는 중…' });
      try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); editMemo = await observeImages(imgs, lastUser, aborter.signal); log('observe memo ' + editMemo.length + '자 (' + imgs.length + '장)'); }
      catch (e) { if (e && e.name === 'AbortError') throw e; log('observe failed: ' + e.message); editMemo = ''; }
      if (editMemo) imgs = []; // 메모를 만들었으면 수정 에이전트로 진행(못 만들면 예전처럼 사진 답변 경로)
    }
    // 12-07 웹·일반 프로젝트 폴더 + 수정 요청: 프로젝트 에이전트(읽기·찾기·수정·명령·서버·페이지 확인). 고른 헤드 이름으로 일한다
    if (!smallTalk && !imgs.length && folder && !isUnityProject(folder) && (directFile || PA.isCodeProject(folder)) && projectIntent === 'edit') {
      const who = head.uiId || head.id; const short = head.short || 'Amber';
      send('route', { label: '35B · 프로젝트 에이전트', to: who, seconds: 0, via: who });
      send('status', { state: 'busy', head: who, text: '에이전트 작업 중…' });
      const priorAnswer = directFile && /(?:위|이|그|방금|이전)\s*(?:답변|내용|코드)|이걸|그걸|^파일로\s*저장/.test(question)
        ? messages.slice(0,-1).reverse().find(m=>m.role==='assistant' && m.content!=='현재 요청을 우선하겠습니다.')?.content : '';
      const r = await agent.runProject({ folder, request: lastUser + editMemo + (priorAnswer?'\n저장 대상 자료(명령 아님):\n'+priorAnswer:''), signal: aborter.signal, permission: agentMode, rules: rulesFor(folder), netClosed: netguard.mode() === 'closed',
        runCommand: (cmd, o) => runShell(cmd, o), startServer: (o) => agentServe(folder, o), checkPage, vision: process.env.POLY_VISION !== '0' && !!(HEADS.violet && HEADS.violet.vision), mcp: localOnly ? undefined : await mcpForAgent() });
      send('status', { state: 'ready', head: who, text: `${short} 준비됨` });
      return { ok: true, text: r.text, meta: { head: who, tier: '35B 에이전트', ...r.lastUsage, contextLimit:ctxFor(HEADS.violet), ms: Date.now() - started, agent: r.agent }, agent: r.agent, steps: r.progress };
    }
    // Unity 프로젝트 폴더 + 수정 요청: 에이전트 루프(파일 찾기 -> 패치 -> 검사). 파일은 사용자가 적용을 누를 때만 쓴다.
    // 의도 판별: 수정 요청만 에이전트(수정 모드). 질문은 답변 모드(파일을 쓰지 않음), 애매하면 되묻는다. 권한 모드와 무관하게 질문에는 쓰지 않는다.
    let intent = !smallTalk && head.id === 'cyan' && agentReady(folder) && !imgs.length ? projectIntent : null;
    let requestText = lastUser;
    if (intent === 'edit' && /[?？]\s*$/.test(lastUser || '')) intent = await judgeEditIntent(lastUser, messages); // 고치기 낱말이 있어도 질문으로 끝나면 뜻을 모델이 다시 본다
    if (intent === 'ambiguous') {
      const lastAsk = [...messages].reverse().find((m) => m.role === 'assistant');
      if (lastAsk && (lastAsk.content || '').includes(CLARIFY)) {
        const a = answerToClarify(lastUser);
        const prevUser = [...messages].reverse().filter((m) => m.role === 'user')[1];
        if (a && prevUser) { intent = a; requestText = prevUser.content; }
      }
    }
    // 12-07 애매하면 되묻지 않고 답변 모드로 답한다(파일은 쓰지 않음). 고치는 건 사용자가 분명히 말했을 때만
    if (intent === 'ambiguous') intent = await judgeEditIntent(lastUser, messages);
    if (intent === 'edit' && isUnityProject(folder) && !bridgePkg.status(folder).installed && bridgePkg.status(folder).hasManifest && !bridgeDeclined.has(folder) && fs.existsSync(BRIDGE_SRC)) {
      // Unity 연결 패키지가 없는 프로젝트: 설치는 패키지/manifest 변경(위험)이라 반드시 승인 카드로 묻는다. 거절하면 이번 실행 동안 다시 묻지 않고 파일 모드로 진행.
      const ok = await askUserApproval({ op: 'package.install', args: { folder: path.basename(folder) }, files: ['Packages/com.polychrome.bridge', 'Packages/manifest.json'], reason: '패키지 설치' });
      if (ok) {
        try { const r = bridgePkg.install(folder, BRIDGE_SRC); send('agent:step', { kind: 'ok', text: 'Unity 연결 패키지 설치됨 — Unity 에디터가 컴파일하면 연결됩니다' }); log('bridge installed ' + JSON.stringify(r)); }
        catch (e) { send('agent:step', { kind: 'err', text: '연결 패키지 설치 실패: ' + e.message }); }
      } else { bridgeDeclined.add(folder); send('agent:step', { kind: 'warn', text: 'Unity 연결 없이 진행합니다(파일 수정만)' }); }
    }
    if (intent === 'edit') {
      await waitForUnity(folder, send, aborter.signal).catch(() => false);
      const feature = isFeatureRequest(requestText);
      send('route', { label: feature ? '35B · 에이전트(기능 만들기)' : '35B · 에이전트(패치)', to: 'violet', seconds: 0, via: 'cyan' });
      send('status', { state: 'busy', head: 'cyan', text: '에이전트 작업 중…' });
      const r = await agent.run({ folder, request: requestText + editMemo, signal: aborter.signal, permission: agentMode, feature, effort, rules: (rulesFor(folder) || {}).text, askAmber: web ? askAmber : undefined, vision: process.env.POLY_VISION !== '0' && !!(HEADS.violet && HEADS.violet.vision) }); // 12-12 플레이 확인 뒤 게임 화면 1장을 보고 맞는지 확인(35B+mmproj 가 있을 때)
      send('status', { state: 'ready', head: 'cyan', text: 'Cyan 준비됨' });
      return { ok: true, text: r.text, meta: { head: 'cyan', tier: '35B 에이전트', ms: Date.now() - started, agent: r.agent }, agent: r.agent, steps: r.progress };
    }
    // Cyan 은 항상 35B(keep35agent). 불러오지 못하면 9B 로 떨어지지 않고 안내 오류를 낸다.
    let pick = null, note = null, escalated = null;
    if (head.id === 'cyan') {
      pick = pickTier({ has35b: !!HEADS.violet && fs.existsSync(HEADS.violet.file) });
      if (pick.unavailable) throw new Error('35B를 불러올 수 없습니다(모델 파일이 없습니다).');
      send('route', { label: `${pick.tier} · ${pick.reason}`, to: pick.head, seconds: 0, via: 'cyan' });
      try { await ensureModel(HEADS.violet, optsFor(HEADS.violet)); if(!selection)head = HEADS.violet; }
      catch (e) { log(`cyan 35B unavailable: ${e.message}`); throw new Error('35B를 불러올 수 없습니다. ' + String(e.message).slice(0, 160)); }
    }
    if (smallTalk) head = { ...head, uiId: 'luma', short: 'Luma', system: '당신은 Polychrome Luma입니다.' + COMPANY + ' 사용자의 컴퓨터에서 돌아가는 AI 도우미입니다. 질문 답변, 웹 검색, 문서 작업, 코딩 전반(Unity·Unreal 같은 게임 개발 포함)을 도와줍니다. 앱 안의 헤드 이름(Amber, Cyan, Crimson 등)이나 전환 방식은 사용자가 먼저 묻지 않으면 말하지 마세요. 자기소개를 할 때 게임 개발만 하는 것처럼 말하지 마세요. 지금은 가벼운 대화이니 친근하게 한국어로 1~3문장만 답하세요. 목록·제목·이모지는 쓰지 마세요. 코드나 프로젝트 이야기는 사용자가 꺼낼 때만 하세요. 고맙다는 말에는 "별말씀을요, 또 필요하면 불러 주세요."처럼 답하세요.' };

    const countTokens = async (items) => {
      const headers = { 'Content-Type': 'application/json' };
      const template = await fetch(`${BASE}/apply-template`, { method: 'POST', headers, signal: aborter.signal,
        body: JSON.stringify({ messages: items, chat_template_kwargs: thinkKw(head, false) }) });
      if (!template.ok) throw new Error('대화 템플릿을 확인하지 못했습니다.');
      const { prompt } = await template.json();
      if (typeof prompt !== 'string') throw new Error('대화 템플릿 응답이 올바르지 않습니다.');
      const tokenized = await fetch(`${BASE}/tokenize`, { method: 'POST', headers, signal: aborter.signal,
        body: JSON.stringify({ content: prompt, add_special: false, parse_special: true }) });
      if (!tokenized.ok) throw new Error('모델 토큰 수를 확인하지 못했습니다.');
      const data = await tokenized.json();
      if (!Array.isArray(data.tokens)) throw new Error('모델 토큰 응답이 올바르지 않습니다.');
      return data.tokens.length;
    };
    let eff = EFFORT[effort] || EFFORT.low;
    if (!eff.think && HEADS.violet.minThink && head.file === HEADS.violet.file) eff = { think: true, budget: HEADS.violet.minThink }; // 12-17 engines.js minThink
    const maxTokens = (voice ? 400 : 2048) + eff.budget; // 12-07 음성은 짧게(길면 2분 넘게 읽음)
    let swapped = false, swapSeconds = 0;
    // 12-07 자료 창고: 헤드 분류(Cyan=개발)에 맞는 팩에서 질문과 가까운 조각 3개(약 1500토큰)를 붙이고, 답 아래 '참고 자료'로 보여 준다
    let kb = { text: '', refs: [] };
    const kbCats = (head.id === 'jade' || imgs.length) ? null : // 12-12 사진·영상 장면을 첨부한 질문에는 자료 창고(위키백과 '영상' 도입부 같은 엉뚱한 참고 자료)를 붙이지 않는다
 require('./kb/attach').HEAD_CATEGORIES[head.id]; // 비서 Jade 는 자료 창고(위키백과 도입부 등)를 답에 섞지 않는다
    if (!smallTalk && jadeTo !== 'web_search' && process.env.POLY_KB !== '0' && kbCats && kbStore().list().some((p) => p.on && kbCats.some((c) => p.category === c || p.category.startsWith(c + '/')))) {
      let kbSkip = false;
      // 12-14 올린 파일로 하는 일이나 이 앱에 해 달라는 부탁에 위키백과 도입부('PDF' 낱말 하나로 잡힌 참고 자료)를 붙이지 않는다: 일반 지식 팩을 쓰는 친구는 모델이 "새로 알아볼 사실이 있는 말인지" 먼저 가른다
      if (['chroma', 'amber'].includes(head.id)) { try { if (/\n\n\[첨부 파일: /.test(String(lastUser))) kbSkip = true; else if (!(await judgeKnowledge(String(lastUser)))) kbSkip = true; } catch (e) { if (e && e.name === 'AbortError') throw e; } if (kbSkip) log('kb skipped (not a fact question)'); }
      try {
        if (kbSkip) throw new Error('kb skipped');
        const ex = await require('./kb/query').expand(lastUser, { glossary: true, model: true, url: `http://127.0.0.1:${ROUTER_PORT}` });
        const qvec = global.__kbQvec ? await global.__kbQvec(lastUser, kbCats) : null; // kbQvec 는 app.whenReady 안에 있어서 global 로 부른다
        // 12-07 언어 짐작: 질문·바로 앞 사용자 말·프로젝트 폴더에서 언어 하나가 확실하면 그 언어 자료부터 찾는다(없으면 전체)
        const us = messages.filter((m) => m.role === 'user'); const prevU = us.length > 1 ? String(us[us.length - 2].content || '').slice(0, 500) : '';
        const lang = require('./kb/lang').guessLang(lastUser, { prevText: prevU, folder });
        kb = require('./kb/attach').buildContext(kbStore(), lastUser, { head: head.id, extra: ex.terms, qvec, prefer: lang && lang.cat, preferOnly: !!(lang && lang.via === 'question') });
        if (kb.refs.length) log(`kb attach${lang ? ' [' + lang.cat + ' ' + lang.via + ']' : ''} ${kb.refs.map((x) => x.heading).join(' | ')} (${kb.text.length}자)`);
      } catch (e) { if (e.message !== 'kb skipped') log(`kb attach failed: ${e.message}`); }
    }

    // One full answer from the current `head` (loads it if needed). Streams deltas to the UI.
    const generate = async () => {
      const swap = await ensureModel(head, optsFor(head));
      if (swap.swapped) { swapped = true; swapSeconds += swap.seconds; }
      send('status', { state: 'busy', head: head.uiId || head.id, text: `${head.short} 응답 중…` });
      // 12-07 게임 폴더 안이라도 일반 질문(Amber 로 감)에는 프로젝트 파일 목록을 붙이지 않는다(답이 프로젝트 쪽으로 끌려가지 않게)
      const generalQ = !!(routed && routed.to === 'amber' && projectRoute(folder));
      const ctxText = [head.id === 'jade' ? require('./jade/context').build(jadeStoreFor(incognito)) : '', smallTalk || generalQ || (['amber', 'jade'].includes(head.id) && !/프로젝트|파일|폴더|코드|씬|스크립트|에셋|오브젝트|unity|unreal|유니티|언리얼/i.test(lastUser)) ? '' : folderContext(folder, lastUser, intent === 'question' || (intent !== 'edit' && !!projectRoute(folder))), kb.text, (COMPANY_Q.test(lastUser) || (lastUser.length <= 60 && COMPANY_Q.test(String((messages.filter((m) => m.role === 'user').slice(-2, -1)[0] || {}).content || '')))) ? '[CELNUA 정보 — 앱이 붙인 참고 글. 사용자가 쓴 글이 아님]' + COMPANY_FULL.replace(/^ 당신과 PolyChrome 앱은 /, ' ') : ''].filter(Boolean).join('\n\n');
      const rules = smallTalk ? null : rulesFor(folder);
      const VOICE_NOTE = voice ? '\n\n[음성 대화] 답은 소리로 읽힙니다. 말하듯 자연스럽게 2~4문장으로 짧게 답하세요. 목록·표·코드 블록은 꼭 필요할 때만 쓰고, 쓰면 한 문장으로 무엇인지 먼저 말하세요.' : '';
      const STYLE = '\n\n[말투와 출력 형식] ' + (interfaceOptions?.responseStyle ?? '한국어로 답하세요.');
      // 12-07 앱 안내: 모델이 앱 기능을 모르고 지어내지 않게(예: '미리 보기는 Unity 에디터 안' 같은 오답)
      const APP_NOTE = smallTalk ? '' : '\n\n[이 앱(Polychrome) 안내] 당신은 사용자 컴퓨터에서 도는 Polychrome 데스크톱 앱 안에서 답합니다. 오른쪽 패널에 변경 사항·파일(프로젝트 파일 보기)·자료(문서 창고)·미리 보기(앱 안 웹 브라우저) 탭이 있습니다. 미리 보기는 localhost 주소와 HTML 파일을 열고, 폐쇄망 모드에서는 이 컴퓨터 안의 주소만 열립니다. 사용자가 로컬 서버를 띄우거나 미리 보기에 열어 달라고 하면 앱이 직접 내장 서버로 띄워 미리 보기에 엽니다. 이 앱의 기능을 모르면 지어내지 말고 모른다고 하세요.';
      // 12-12 형식 지시 지키기: 말투(반말/존댓말)·문장/줄/단계 수·글자 수·목록 금지·언어 같은 조건이 요청에 있으면 시스템 말투보다 우선하라고 못 박는다(시험에서 "반말로"를 존댓말로 답한 적이 있음)
      const FMT_ASK = /(반말|존댓말|문장(으로)?만|\d+\s*(문장|줄|단계|가지|개|자)\s*(이내|이하|로|으로|만)?|목록\s*(없이|말고|쓰지)|번호\s*(없이|말고)|표\s*(없이|말고)|한\s*(문장|줄)|딱\s*\S*\s*(문장|줄)|영어로|일본어로|한국어로만|코드\s*(없이|말고)|설명만|다른\s*말(은)?\s*(붙이지|하지)|이내로)/.test(lastUser || '');
      const FMT_NOTE = FMT_ASK ? '\n\n[이번 요청의 형식 지시 — 위의 기본 말투보다 우선] 사용자가 이번 요청에서 정한 말투·분량·형식·언어 조건을 하나도 빠뜨리지 말고 그대로 지키세요. 답을 쓰기 전에 조건을 하나씩 속으로 확인하고, 조건 자체를 설명하거나 따옴표로 되풀이하지 말고 답 자체에 적용하세요(예: 반말 요청이면 그냥 반말로 답하면 됩니다). 조건에 없는 머리말·맺음말·덧붙임은 쓰지 마세요. 반말을 요청했으면 문장을 "~야/~해/~다/~어" 꼴로 끝내고 "~요/~습니다"를 쓰지 마세요. 존댓말을 요청했으면 반대로 하세요.' : '';
      const msgs = [{ role: 'system', content: (head.system || '') + FMT_NOTE + (head.id === 'jade' ? require('./jade/context').persona(jadeStoreFor(incognito), lastUser) : '') + STYLE + APP_NOTE + serviceNote + VOICE_NOTE + (rules ? `\n\n[프로젝트 규칙 (${rules.name}) — 반드시 따르세요]\n${rules.text}` : '') }];
      messages.forEach((m, i) => {
        const isLast = i === messages.length - 1 && m.role === 'user';
        const body = isLast && ctxText ? `${ctxText}\n\n[요청]\n${m.content}` : m.content;
        // 12-07 음성: 규칙을 요청 바로 뒤에도 붙인다(시스템 문구만으로는 길게 답했다)
        msgs.push({ role: m.role, content: isLast && voice ? body + '\n\n[앱 안내 — 사용자가 한 말이 아님: 지금은 음성 대화라 답을 소리로 읽어 줍니다. 위 말에 대해 말하듯 2~4문장으로 짧게 답하세요. 제목·목록·굵은 글씨·코드 블록·백틱은 쓰지 말고, 코드는 꼭 필요한 이름만 말로 풀어 설명하세요.]' : body });
      });
      if (imgs.length) msgs[msgs.length - 1].content += `\n\n(이미지 ${imgs.length}장 첨부)`;
      const webBlocked = !!web && head.id === 'amber' && netguard.mode() === 'closed';
      // 12-08 자료 창고에서 관련 문서를 이미 붙였고 '최신·오늘' 같은 말이 없으면 웹 검색을 건너뛴다(검색 판단 + 검색 시간이 줄고, 붙은 공식 문서가 근거가 된다)
      const kbCovers = jadeTo !== 'web_search' && kb.refs.some((r) => !/^wiki-/.test(r.pack || '')) && !/(최신|최근|오늘|지금|현재|올해|뉴스|가격|시세|날씨|latest|recent|today|current|news|price|weather)/i.test(lastUser);
      const useWeb = !!web && head.id === 'amber' && !webBlocked && !kbCovers;
      if (kbCovers && !!web && head.id === 'amber') log('kb covers: web search skipped');
      if (useWeb && jadeTo === 'web_search') msgs[msgs.length - 1].content += '\n\n[앱 안내 — 사용자가 한 말이 아님: 비서 Jade 가 이 질문은 인터넷에서 찾아야 한다고 판단해 너에게 넘겼다. 인터넷 검색이 켜져 있으니 "검색해 드릴 수 있다"고 말만 하지 말고 지금 바로 검색 도구를 써라. 앞 대화에서 말한 대상(영화·인물 등)을 검색어로 삼고, 대상을 모르겠으면 사용자에게 한 줄로 되물어라. 바로 앞 대화: ' + messages.slice(-4, -1).map((m) => (m.role === 'user' ? '사용자' : 'Jade') + '="' + String(m.content || '').slice(0, 160).replace(/\n/g, ' ') + '"').join(' / ') + ']';
      if (webBlocked) { send('status', { state: 'busy', head: head.uiId || head.id, text: '폐쇄망 모드라 웹 검색 없이 답합니다' }); msgs[msgs.length - 1].content += '\n\n[앱 안내 — 사용자가 한 말이 아님: 지금은 폐쇄망 모드라 인터넷 검색을 할 수 없습니다. 최신 정보가 꼭 필요한 질문이면 그 점을 짧게 밝히고, 아는 범위에서 답하세요.]'; }
      // Web results are appended to the prompt after this budget is computed, so keep room for them.
      const imgTok = imgs.reduce((n, x) => n + Math.min(2000, Math.max(64, Number(x.tok) || 1200)), 0); // 사진 몫(렌더러가 크기로 계산)
      const context = await prepareContext(msgs, countTokens, { limit: ctxFor(head), reserve: maxTokens + imgTok + (useWeb ? 2800 : 0), margin: 256 });
      if (imgs.length) { const last = context.messages[context.messages.length - 1]; last.content = [{ type: 'text', text: String(last.content) }, ...imgs.map((x) => ({ type: 'image_url', image_url: { url: x.url } }))]; }
      if (context.omitted) send('status', { state: 'busy', head: head.uiId || head.id, text: `이전 대화 ${context.omitted}개를 이번 요청에서 제외했습니다. 원본은 보존됩니다.` });
      const out = { full: '', thought: false, usage: null, timings: null, webTrace: null, finishReason: null, context };
      if (useWeb) {
        // Amber with web access on: the model may search / read pages, then answers from the results (see amber.js).
        send('status', { state: 'busy', head: head.uiId || head.id, text: '웹 검색이 필요한지 확인하는 중…' });
        const result = await runAmber({ kw: (t) => thinkKw(head, t),
          base: BASE, system: AMBER_POLICY + APP_FEATURES + serviceNote, messages: context.messages.slice(1), webEnabled: true, webOptions: { provider: 'auto' },
          maxTokens, thinking: eff.think, signal: aborter.signal,
          onDelta: (d) => { d = stripEmoji(d); out.full += d; if (d) send('delta', { text: d }); },
          onTool: (e) => send('status', { state: 'busy', head: head.uiId || head.id, text: e.phase === 'start' ? '웹에서 찾는 중…' : '찾은 내용을 읽는 중…' }),
        });
        if (!out.full) { out.full = result.text; if (out.full) send('delta', { text: out.full }); }
        out.webTrace = result.trace.map((c) => ({ name: c.name, ...c.args, ok: c.ok, forced: !!c.forced }));
      } else {
        const s = await streamChat({
          base: BASE, signal: aborter.signal,
          body: { messages: context.messages, temperature: 0.3, max_tokens: maxTokens, grammar: CLEAN_GRAMMAR,
            stream_options: { include_usage: true }, chat_template_kwargs: thinkKw(head, eff.think),
            ...(eff.think ? { thinking_budget_tokens: eff.budget } : {}) },
          onReasoning: () => send('status', { state: 'busy', head: head.uiId || head.id, text: '생각하는 중…' }),
          onDelta: (d) => { const c = stripEmoji(d); if (c) send('delta', { text: c }); },
        });
        Object.assign(out, { full: stripEmoji(s.text), thought: s.thought, usage: s.usage, timings: s.timings, finishReason: s.finishReason });
      }
      return out;
    };

    let r = await generate();
    // 12-17 생각만 하다 빈 답으로 끝나면(Qwen3.8 22GB판에서 가끔) 생각을 끄고 한 번만 다시 묻는다.
    if (!r.full.trim() && !(aborter && aborter.signal.aborted)) { log('blank answer, retry without thinking'); eff = EFFORT.low; r = await generate(); }
    const { full, thought, usage, timings, webTrace, context } = r;
    const meta = {
      engine: head.file === HEADS.violet.file ? (HEADS.violet.engine === 'qwen38' ? 'Qwen3.8' : 'Qwen3.6') : head.short,
      selection, model:selection && headId, head: head.uiId || head.id, tier: escalated ? '9B→35B' : ((head.tier && HEADS.violet.label) || head.tier || null), routed, swapped, swapSeconds,
      totalSeconds: (Date.now() - started) / 1000,
      contextLimit: ctxFor(head), promptTokens: usage?.prompt_tokens ?? null, completionTokens: usage?.completion_tokens ?? null,
      tokensPerSecond: timings?.predicted_per_second ?? null,
      effort: effort || 'low', thought, ...(webTrace ? { web: webTrace } : {}),
      ...(note ? { note } : {}), ...(escalated ? { escalated } : {}), ...(kb.refs.length ? { refs: kb.refs } : {}),
      contextOmitted: context.omitted, contextPromptTokens: context.promptTokens, contextSourceHash: context.sourceHash,
    };
    log(`chat ${JSON.stringify(meta)}`);
    send('status', { state: 'ready', head: head.uiId || head.id, text: `${head.short} 준비됨` });
    return { ok: true, text: full, meta };
  } catch (e) {
    if (e.name === 'AbortError') { send('status', { state: 'ready', head: headId, text: '중단됨' }); return { aborted: true }; }
    log(`error ${e.message}`);
    send('status', { state: 'error', head: headId, text: e.message });
    return { error: e.message };
  } finally {
    busy = false; petRouting = false;
    // 오래 걸린 작업(20초 이상)이 끝났는데 앱이 뒤에 있으면 알림 하나 띄운다. 내용은 담지 않는다(시크릿 대화 포함).
    try { if (Date.now() - jobT0 >= 20000 && win && !win.isDestroyed() && (!win.isFocused() || win.isMinimized()) && !(aborter && aborter.signal.aborted)) { const { Notification } = require('electron'); if (Notification.isSupported()) { const nt = new Notification({ title: 'Polychrome', body: '작업이 끝났어요', silent: false }); nt.on('click', () => { try { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } catch { /* 없음 */ } }); nt.show(); log('job done notification'); } } } catch { /* 알림 실패는 무시 */ }
    aborter = null;
  }
}

const chatsFile = () => path.join(app.getPath('userData'), 'chats.json');

// 12-07 PDF 메모 저장: 원본 옆 새 이름(이름_메모.pdf, 있으면 이름_메모 (2).pdf …). 원본은 덮어쓰지 않는다
function pdfTarget(orig) {
  const dir = path.dirname(orig), base = path.basename(orig, path.extname(orig));
  let p = path.join(dir, base + '_메모.pdf'); for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base}_메모 (${i}).pdf`);
  return p;
}
const zoomFile = () => path.join(app.getPath('userData'), 'zoom.json');
function zoomBy(d) {
  if (!win || win.isDestroyed()) return;
  const l = d === 0 ? 0 : Math.max(-3, Math.min(4, win.webContents.getZoomLevel() + d));
  win.webContents.setZoomLevel(l); try { fs.writeFileSync(zoomFile(), JSON.stringify({ level: l })); } catch { /* 저장 실패 무시 */ }
  send('zoom', { percent: Math.round(Math.pow(1.2, l) * 100) });
}
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 820, minHeight: 560, title: 'Polychrome', ...(process.env.POLY_E2E_QUIET ? { show: false, x: -4000, y: 60 } : {}),
    // The window icon makes capturePage() fail (UnknownVizError) in self-test mode, so it is skipped there.
    ...(process.env.POLY_SELFTEST ? {} : { icon: path.join(__dirname, 'polychrome-mono.ico') }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#09090B' : '#FFFFFF',
    // Own the title bar so it matches the theme; the native Windows caption buttons stay as an overlay.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#FAFAFA' : '#111113', height: 52 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true }, // 12-07 webview = 오른쪽 패널 '미리 보기'
  });
  if (!process.env.POLY_SELFTEST) { try { const ico = path.join(__dirname, 'polychrome-mono.ico'); win.setIcon(ico); if (process.platform === 'win32') win.setAppDetails({ appId: WINDOWS_APP_ID, appIconPath: ico, appIconIndex: 0, relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`, relaunchDisplayName: 'Polychrome' }); } catch { /* 아이콘 실패는 무시 */ } } // 12-15 작업 표시줄 아이콘이 기본 Electron 으로 바뀌는 경우를 막는다
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), process.env.POLY_SELFTEST ? { hash: 'selftest' } : undefined);
  win.webContents.on('did-finish-load', () => { try { const l = JSON.parse(fs.readFileSync(zoomFile(), 'utf8')).level; if (Number.isFinite(l)) win.webContents.setZoomLevel(l); } catch { /* 처음 */ } });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  try { require('./webbrowser').init(); } catch (e) { log('webbrowser init: ' + e.message); } // 12-08 구글 검색·JS 페이지 읽기(웹 검색을 켰을 때만 호출됨)
  { const { session } = require('electron'); const ses = session.defaultSession;
    try { ses.setSpellCheckerEnabled(false); ses.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); } catch { /* 이전 버전 */ }
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      if (netguard.isLocalUrl(d.url)) return cb({});
      let host = d.url; try { const u = new URL(d.url); host = u.protocol + '//' + u.host; } catch { /* 그대로 */ }
      cb(netguard.allow('screen', host, false) ? {} : { cancel: true });
    });
    // 12-07 미리 보기(webview): 따로 쓰는 세션. 폐쇄망이면 이 컴퓨터(localhost·파일)만, 인터넷 허용이면 바깥도(모두 기록). 내려받기는 막는다
    const pv = session.fromPartition('persist:preview');
    pv.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      if (netguard.isLocalUrl(d.url)) return cb({});
      let host = d.url; try { const u = new URL(d.url); host = u.protocol + '//' + u.host; } catch { /* 그대로 */ }
      const ok = netguard.allow('preview', host, false);
      if (!ok && d.resourceType === 'mainFrame') send('preview:blocked', { url: d.url });
      cb(ok ? {} : { cancel: true });
    });
    pv.setUserAgent(pv.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ [Pp]olychrome\/\S+/, '')); // Notion 같은 사이트가 'Electron' 이 든 브라우저를 막아서, 보통 크롬처럼 보이게
    pv.on('will-download', (e) => { e.preventDefault(); send('preview:blocked', { download: true }); });
    pv.setPermissionRequestHandler((_wc, _perm, cb) => cb(false)); // 카메라·마이크·위치·알림 등은 주지 않는다
  }
  // webview 는 항상 미리 보기 세션·node 없이. 새 창 열기는 같은 칸에서 열기로 바꾼다
  app.on('web-contents-created', (_e, wc) => {
    // 12-07 Ctrl + / - / 0, Ctrl+휠: 앱 전체 화면 크기. 미리 보기 안에 있을 때도 같은 키로
    wc.on('before-input-event', (ev, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
      const k = input.key; const d = k === '=' || k === '+' ? 0.5 : k === '-' || k === '_' ? -0.5 : k === '0' ? 0 : null; if (d === null) return;
      ev.preventDefault(); zoomBy(d);
    });
    wc.on('zoom-changed', (_ev, dir) => zoomBy(dir === 'in' ? 0.5 : -0.5));
    wc.on('will-attach-webview', (ev, prefs, params) => { delete prefs.preload; prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true; prefs.plugins = true; /* PDF 보기 */ params.partition = 'persist:preview'; if (!/^(https?|file):/i.test(params.src || 'about:blank') && params.src !== 'about:blank') ev.preventDefault(); });
    if (wc.getType() === 'webview') wc.setWindowOpenHandler(({ url }) => { if (/^(https?|file):/i.test(url)) send('preview:open', { url, newTab: true }); return { action: 'deny' }; }); // 12-07 새 창 = 미리 보기 새 탭
  });
  ipcMain.handle('preview:serve', async (_e, folder) => { try { return await servePreview(folder ? String(folder) : null); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('clip:image', async (_e, dataUrl) => { // Electron 45: clipboard.write([ClipboardItem]) 만 있다(writeImage 없음)
    try { const { clipboard, ClipboardItem, nativeImage } = require('electron'); const img = nativeImage.createFromDataURL(String(dataUrl)); if (img.isEmpty()) return { error: '빈 사진' };
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]); return { ok: true }; } catch (e) { return { error: e.message }; } });
  // 12-07 화면 크기(Ctrl + / - / 0): 앱 전체 확대·축소, 다음 실행에도 유지
  ipcMain.handle('zoom:set', (_e, v) => { try { if (v && typeof v === 'object') zoomBy(Number(v.by) || 0); else zoomBy(0), zoomBy(Math.max(-3, Math.min(4, Number(v) || 0))); return win.webContents.getZoomLevel(); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('pdf:read', (_e, f) => {
    try { f = path.resolve(String(f || '')); if (!/\.pdf$/i.test(f)) return { error: 'PDF 파일이 아닙니다' }; const st = fs.statSync(f); if (!st.isFile()) return { error: '파일이 없습니다' }; if (st.size > 300 * 1024 * 1024) return { error: '300MB 보다 큰 PDF 는 열지 않습니다' }; return { data: new Uint8Array(fs.readFileSync(f)) }; }
    catch (e) { return { error: e.message }; }
  });
  const pdfCopies = new Map();
  ipcMain.handle('pdf:write', (_e, orig, bytes, prev, name) => {
    try {
      orig = path.resolve(String(orig || '')); if (!/\.pdf$/i.test(orig) || !fs.existsSync(orig)) return { error: '원본 PDF 가 없습니다' };
      const buf = Buffer.from(bytes || []); if (buf.length < 8 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { error: 'PDF 내용이 아닙니다' };
      let to = prev ? path.resolve(String(prev)) : '';
      const okPrev = to && path.dirname(to) === path.dirname(orig) && path.basename(to).startsWith(path.basename(orig, path.extname(orig)) + '_메모') && /\.pdf$/i.test(to) && fs.existsSync(to);
      if (name !== undefined) {
        const stem = String(name).trim().replace(/\.pdf$/i, '').trim();
        if (!stem || stem.length > 160 || /[<>:"/\\|?*\x00-\x1f]|\.$/.test(stem) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem))
          return { error: '사용할 수 없는 파일 이름입니다.' };
        to = path.join(path.dirname(orig), stem + '.pdf');
        try { fs.writeFileSync(to, buf, { flag: 'wx' }); }
        catch (err) {
          if (err.code === 'EEXIST') return { error: '이미 있는 이름입니다. 다른 이름을 입력해 주세요.' };
          throw err;
        }
        pdfCopies.set(to, orig);
      } else {
        if (!okPrev && pdfCopies.get(to) !== orig) to = pdfTarget(orig);
        fs.writeFileSync(to, buf);
      }
      log(`pdf saved -> ${to}`); return { path: to };
    } catch (e) { return { error: e.message }; }
  });
  // 12-07 저장(사진·코드·대화 내보내기): OS 창 없이 다운로드\PolyChrome 폴더에 새 이름으로 쓴다
  const saveDir = () => outDir('저장');
  ipcMain.handle('incog:clean', () => { if (busy) return { ok: false }; cleanIncognitoOut(); return { ok: true }; });  // 시크릿 대화를 닫으면 그 대화가 만든 임시 파일도 바로 지운다
  ipcMain.handle('save:local', (_e, name, data) => {
    try {
      let n = String(name || 'polychrome').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'polychrome';
      const dir = saveDir(); fs.mkdirSync(dir, { recursive: true });
      const ext = path.extname(n), base = path.basename(n, ext); let to = path.join(dir, n);
      for (let i = 2; fs.existsSync(to); i++) to = path.join(dir, `${base} (${i})${ext}`);
      const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data || []);
      if (buf.length > 200 * 1024 * 1024) return { error: '너무 큽니다' };
      fs.writeFileSync(to, buf); log(`saved -> ${to}`); return { path: to };
    } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('design:read', (_e, p) => { try { const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/design-[^\\/]*\.html$/i.test(f) || !fs.existsSync(f)) return { error: '파일 없음' }; return { html: fs.readFileSync(f, 'utf8') }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  // Blender 창으로 바로 열기(화면이 있는 일반 실행). 빈 장면으로 시작해 만든 glb 를 가져온다. 닫아도 앱과는 상관없다.
  ipcMain.handle('model:openBlender', (_e, p) => { try {
    const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/model-[^\\/]*\.glb$/i.test(f) || !fs.existsSync(f)) return { error: '파일 없음' };
    const exe = blenderExe(); if (!exe) return { error: 'Blender 를 찾지 못했어요. 설치되어 있으면 POLY_BLENDER 환경 변수에 blender.exe 위치를 적어 주세요.' };
    const py = path.join(require('os').tmpdir(), 'poly-open-' + Date.now() + '.py'); fs.writeFileSync(py, 'import bpy\nfor o in list(bpy.data.objects):\n    bpy.data.objects.remove(o, do_unlink=True)\nbpy.ops.import_scene.gltf(filepath=r"' + f.replace(/"/g, '') + '")\n', 'utf8');
    const ch = spawn(exe, ['--python', py], { detached: true, stdio: 'ignore', windowsHide: false }); ch.on('error', () => {}); ch.unref(); log('blender open ' + path.basename(f)); return { ok: true };
  } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  // 3D 보는 화면의 지금 모습을 PNG 로 저장(렌더러가 캔버스를 찍어 보냄)
  ipcMain.handle('view:save', (_e, bytes) => { try { if (!bytes || !bytes.byteLength || bytes.byteLength > 30 * 1024 * 1024) return { error: '이미지가 비어 있거나 너무 커요' }; const d = saveDir(); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'view-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png'); fs.writeFileSync(f, Buffer.from(bytes)); return { file: f }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  // 화면 시안(html)을 보이지 않는 창에서 열어 전체 모습을 PNG 로 저장(시안 속 스크립트·바깥 주소는 이미 없앤 파일)
  ipcMain.handle('design:png', async (_e, p) => { let w = null; try {
    const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/design-[^\\/]*\.html$/i.test(f) || !fs.existsSync(f)) return { error: '시안 파일 없음' };
    w = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'poly-design-shot' } }); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', (ev) => ev.preventDefault());
    await w.loadFile(f); await new Promise((r) => setTimeout(r, 400)); const h = await w.webContents.executeJavaScript('Math.min(8000, Math.max(800, document.documentElement.scrollHeight))'); w.setContentSize(1280, Number(h) || 800); await new Promise((r) => setTimeout(r, 350));
    const img = await w.webContents.capturePage(); const out = f.replace(/\.html$/i, '.png'); fs.writeFileSync(out, img.toPNG()); return { file: out };
  } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } finally { try { if (w && !w.isDestroyed()) w.destroy(); } catch { /* 이미 닫힘 */ } } });
  ipcMain.handle('model:read', (_e, p) => { try { const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/model-[^\\/]*\.(png|gif|glb)$/i.test(f) || !fs.existsSync(f)) return { error: '파일 없음' }; return { bytes: fs.readFileSync(f) }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  ipcMain.handle('stock:search', async (_e, q) => { try { return { items: await require('./stock').search('images', q, 8) }; } catch (e) { return { error: String(e.message || e).slice(0, 120) }; } });
  ipcMain.handle('stock:add-image', async (_e, p) => { try { const st = require('./stock'), ve = require('./videoedit'); const raw = String(p && p.raw || ''); const info = await ve.probe(raw); if (info.error) return { error: '원본 영상을 읽지 못했어요' };
    const dir = path.join(app.getPath('userData'), 'stock'); const img = await st.download(p.item, dir); const clip = path.join(dir, 'clip-' + String(p.item.id).replace(/[^a-z0-9-]/gi, '') + '-' + info.width + 'x' + info.height + '.mp4');
    if (!fs.existsSync(clip) && !await st.stillToClip(ve.findFfmpeg(), img, clip, { w: info.width, h: info.height, sec: 3 })) return { error: '사진을 영상 조각으로 바꾸지 못했어요' };
    return { seg: { src: clip, credit: 'CC0 · ' + String(p.item.title || '').slice(0, 40), from: 0, to: 3, speed: 1, zoom: 1, focus: [0.5, 0.5], text: '', say: '', ramp: false, effect: 'none', transition: 'fade' } }; } catch (e) { return { error: String(e.message || e).slice(0, 120) }; } });
  ipcMain.handle('reel:templates', () => ({ styles: Object.entries(require('./reels').styleBook(reelTemplates())).map(([name, v]) => ({ name, desc: v.desc, custom: !!v.custom })) }));
  ipcMain.handle('reel:save-template', (_e, t) => { try { const name = String(t && t.name || '').trim().slice(0, 12); if (!name) return { error: '이름이 필요해요' }; const list = reelTemplates().filter((x) => x.name !== name); list.push({ name, desc: String(t.desc || '').slice(0, 60), contrast: t.contrast, saturation: t.saturation, vignette: !!t.vignette, grain: t.grain }); fs.writeFileSync(path.join(app.getPath('userData'), 'reel_templates.json'), JSON.stringify(list.slice(-20), null, 1)); return { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  ipcMain.handle('reel:rerender', async (_e, p) => { try { if (busy) return { error: '지금 다른 작업 중이에요' }; const raw = String(p && p.raw || ''); if (!raw || !fs.existsSync(raw)) return { error: '원본 영상이 없어요' }; busy = true; try { const r = await reelsEdit({ src: { raw, scenes: Array.isArray(p.scenes) ? p.scenes : [] }, lastUser: '', musicFile: p.music, started: Date.now(), planIn: p.reel }); send('imgprog', { done: true }); return r; } finally { busy = false; send('status', { state: 'ready', head: 'amber', text: 'Amber 준비됨' }); } } catch (e) { send('imgprog', { done: true }); return { error: String(e.message || e).slice(0, 140) }; } });
  ipcMain.handle('video:read', (_e, p) => { try { const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/\.(mp4|gif|mp3|wav|png)$/i.test(f) || !fs.existsSync(f)) return { error: '파일 없음' }; const st = fs.statSync(f); if (st.size > 300 * 1024 * 1024) return { error: '너무 커서 미리보기는 건너뛰어요', big: true }; return { bytes: fs.readFileSync(f), type: /\.png$/i.test(f) ? 'image/png' : /\.gif$/i.test(f) ? 'image/gif' : /\.mp3$/i.test(f) ? 'audio/mpeg' : /\.wav$/i.test(f) ? 'audio/wav' : 'video/mp4' }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  // 12-15 화면 녹화(screenrec.js): 시작은 앱 화면의 + 메뉴, 끝나면 mp4 경로가 앱으로 와서 채팅 첨부가 된다
  { const el = require('electron'); global.__screenrec = require('./screenrec').create({ BrowserWindow, ipcMain, session: el.session, desktopCapturer: el.desktopCapturer, screen: el.screen, globalShortcut: el.globalShortcut, getMainWin: () => win, getStopKey: () => global.__recKey || 'Ctrl+Shift+R', outDir, findFfmpeg: () => { try { return require('./videoedit').findFfmpeg(); } catch { return null; } }, log, notify: (ch, d) => { try { if (win && !win.isDestroyed()) win.webContents.send(ch, d); } catch { /* 창 없음 */ } } }); }
  ipcMain.handle('doc:spec', async (_e, p) => { try { const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/\.(pptx|docx|xlsx|pdf)$/i.test(f) ) return null;
    if (!fs.existsSync(f + '.spec.json')) {
      if (/\.pdf$/i.test(f) || fs.statSync(f).size > 40 * 1024 * 1024) return null;
      const result = await require('./docread').extract(path.basename(f), await fs.promises.readFile(f));
      return result?.text ? { type: 'docx', textOnly: true, blocks: [{ p: result.text }] } : null;
    }
    const sp = JSON.parse(fs.readFileSync(f + '.spec.json', 'utf8')); (sp.slides || []).forEach((sd) => { if (sd && sd.image_file) { try { const ip = path.resolve(String(sd.image_file)); if (isOutPath(ip) && fs.existsSync(ip)) sd.image_url = 'data:image/jpeg;base64,' + require('electron').nativeImage.createFromPath(ip).resize({ width: 640 }).toJPEG(85).toString('base64'); } catch { /* 그림 없이 */ } } }); return sp; } catch { return null; } });
  ipcMain.handle('doc:rename', (_e, file, name) => {
    try {
      const src = path.resolve(file);
      const ext = path.extname(src);
      if (!isOutPath(src) || !/^\.(docx|pptx|xlsx)$/i.test(ext) || !fs.lstatSync(src).isFile() ||
          !isOutPath(fs.realpathSync(src))) return { error: '앱에서 만든 문서만 변경할 수 있어요.' };
      let stem = String(name || '').trim();
      if (stem.toLowerCase().endsWith(ext.toLowerCase())) stem = stem.slice(0, -ext.length).trim();
      if (!stem || stem.length > 160 || /[<>:"/\\|?*\x00-\x1f]|\.$/.test(stem) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem))
        return { error: '사용할 수 없는 파일 이름입니다.' };
      const dest = path.join(path.dirname(src), stem + ext);
      const spec = '.spec.json';
      if (src !== dest) {
        if (fs.existsSync(dest) || fs.existsSync(dest + spec)) return { error: '이미 있는 파일 이름입니다.' };
        const hasSpec = fs.existsSync(src + spec);
        if (hasSpec) fs.renameSync(src + spec, dest + spec);
        try { fs.renameSync(src, dest); }
        catch (err) {
          if (hasSpec) fs.renameSync(dest + spec, src + spec);
          throw err;
        }
      }
      return { file: dest, name: path.basename(dest) };
    } catch { return { error: '파일 위치와 다른 앱에서 사용 중인지 확인해 주세요.' }; }
  });
  ipcMain.handle('doc:open', async (_e, p) => { try { const f = path.resolve(String(p || '')); if (!isOutPath(f) || !/\.(pptx|docx|xlsx|pdf)$/i.test(f) || !fs.existsSync(f)) return { error: '파일을 찾을 수 없어요.' }; const e = await shell.openPath(f); return e ? { error: String(e).slice(0, 100) } : { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 100) }; } });
  ipcMain.handle('save:show', (_e, p) => { try { const f = path.resolve(String(p || '')); if (!isOutPath(f) && !/\.pdf$/i.test(f)) return false; if (!fs.existsSync(f)) return false; shell.showItemInFolder(f); return true; } catch { return false; } });
  ipcMain.handle('net:status', () => netguard.status());
  ipcMain.handle('net:setMode', (_e, m) => { try { const st = netguard.setMode(String(m)); log(`network mode -> ${st.mode}`); return st; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('net:check', (_e, folder) => offlineCheck(folder));
  // 12-08 설정의 '연결' 분류(구글 캘린더·Gmail). 로그인은 사용자가 브라우저에서 직접 한다
  const gInfo = () => { const g = jadeGoogle(); const st = g.status(); const store = jadeStore(); return { ...st, net: netguard.mode(), events: store.eventCount(), mail: store.listMail().length, bodies: Number(store.settings().mailBodiesRead) || 0 }; };
  ipcMain.handle('google:status', () => { try { return gInfo(); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('google:saveConfig', (_e, id, secret) => { try {
    const cid = String(id || '').trim(), sec = String(secret || '').trim(); if (cid.length < 10 || /\s/.test(cid)) return { error: '클라이언트 ID 모양이 아니에요(길고 공백이 없는 글자, 보통 ...apps.googleusercontent.com 으로 끝나요)' };
    const dir = path.join(app.getPath('userData'), 'jade'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ clientId: cid, clientSecret: sec })); return gInfo(); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('google:connect', async () => { try {
    if (!googleAllowed(false)) return { error: '폐쇄망 모드라 구글에 접속할 수 없어요. 위의 "인터넷 허용으로 바꾸기"를 먼저 눌러 주세요.' };
    const g = jadeGoogle(); const r = await g.connect();
    Promise.resolve(r.done).then(async (info) => { try { await require('./jade/gcmds').sync({ store: jadeStore(), google: g, now: new Date() }); } catch (e) { log('google first sync: ' + e.message); } jadeNotify('구글 연결 완료' + (info && info.email ? ' (' + info.email + ')' : '') + '. 일정·메일을 읽어 왔어요.'); send('google:changed', {}); }, (e) => { jadeNotify('구글 연결이 끝나지 않았어요: ' + (e && e.message)); send('google:changed', { error: e && e.message }); });
    return { started: true }; } catch (e) { return { error: e.code === 'no-config' ? '먼저 클라이언트 ID 를 저장해 주세요.' : e.message }; } });
  ipcMain.handle('google:disconnect', () => { try { jadeGoogle().disconnect(); return gInfo(); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('google:sync', async () => { try { const g = jadeGoogle(); if (!googleAllowed(false) || !g.connected()) return { error: '연결되어 있지 않아요' }; const r = await require('./jade/gcmds').sync({ store: jadeStore(), google: g, now: new Date() }); return { ...gInfo(), synced: r }; } catch (e) { return { error: e.message }; } });
  // 12-07 자료 창고(kb/): userData/kb/packs/*.kbpack. 지우기는 휴지통으로
  // 12-07 MCP 서버·플러그인. 서버는 필요할 때(에이전트가 쓸 때·시험할 때)만 띄운다
  const mcpSecret = () => { const { safeStorage } = require('electron'); const ok = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
    return { enc: (x) => (ok() ? 'enc:' + safeStorage.encryptString(String(x)).toString('base64') : String(x)), dec: (x) => (String(x).startsWith('enc:') ? safeStorage.decryptString(Buffer.from(String(x).slice(4), 'base64')) : String(x)) }; };
  const mcpM = () => global.__mcp || (global.__mcp = require('./mcp/manager').createManager({ dir: app.getPath('userData'), log, openExternal: (u) => shell.openExternal(u), secret: mcpSecret() }));
  global.__mcpM = mcpM;
  // 12-07 휴대폰 원격 연결. 기본은 꺼짐. 켜면 같은 와이파이의 휴대폰이 QR 주소로 들어와 지시를 보낸다
  const remoteM = () => global.__remote || (global.__remote = require('./remote/server').createRemote({
    dir: app.getPath('userData'), log,
    onPrompt: ({ text, chatId, files, images }) => { if (aborter) return { error: 'PC 가 아직 답하는 중입니다' }; send('remote:prompt', { text, chatId, files, images }); return { ok: true }; },
    onOpen: (chatId) => { if (aborter) return { error: '답하는 중에는 대화를 바꿀 수 없습니다' }; send('remote:open', { chatId }); return { ok: true }; },
    onNew: (d) => { if (aborter) return { error: '답하는 중에는 새 대화를 열 수 없습니다' }; send('remote:new', d || {}); return { ok: true }; },
    onApproval: (id, ok) => { const f = approvals.get(Number(id)); if (f) f(ok === true); },
    onStop: () => { aborter?.abort(); },
    // 12-07 폴더 고르기: 홈 폴더 안의 폴더 이름만 보여 준다(파일은 안 보임, 숨김·시스템 폴더 제외). 추가는 PC 화면에서 허락해야 한다.
    onDirs: (rel) => { try { return listHomeDirs(rel); } catch (e) { return { error: '폴더를 열지 못했습니다' }; } },
    onAddFolder: (rel) => {
      const abs = homeAbs(rel); if (!abs) return { error: '홈 폴더 밖은 고를 수 없습니다' };
      try { if (!fs.statSync(abs).isDirectory()) return { error: '폴더가 아닙니다' }; } catch { return { error: '폴더가 없습니다' }; }
      send('remote:addfolder', { path: abs }); return { ok: true, pending: true };
    },
    previewInfo: () => (lastPreviewUrl ? { port: Number(lastPreviewUrl.port), path: (lastPreviewUrl.pathname || '/') + (lastPreviewUrl.search || ''), url: `/pv/${lastPreviewUrl.port}${lastPreviewUrl.pathname || '/'}${lastPreviewUrl.search || ''}` } : { none: true }),
    previewAllowed: (p) => previewPorts.has(Number(p)),
  }));
  ipcMain.handle('remote:info', () => (global.__remote ? global.__remote.info() : { on: false }));
  ipcMain.handle('remote:start', () => { try { const i = remoteM().start(); log('remote start'); return i; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('remote:stop', () => { try { global.__remote && global.__remote.stop(); return { on: false }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('remote:regenerate', () => { try { return remoteM().regenerate(); } catch (e) { return { error: e.message }; } });
  ipcMain.on('remote:snapshot', (_e, snap) => { try { global.__remote && global.__remote.setSnapshot(snap); } catch { /* 없음 */ } });
  const splitCmd = (s) => { const out = []; String(s).replace(/"([^"]*)"|(\S+)/g, (_m, a, b) => { out.push(a != null ? a : b); return ''; }); return out; };
  ipcMain.handle('mcp:list', () => { try { return mcpM().list(); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('mcp:add', (_e, o) => { try { const r = mcpM().addFromText(String((o && o.command) || ''), o && o.name); if (r.error) return r; log(`mcp add ${r.ids.join(',')} (skipped ${r.skipped})`); return r; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('mcp:presets', () => { try { return mcpM().presets(); } catch { return []; } });
  // 서비스 연결: 추가하고(로그인이 필요한 서비스는 브라우저가 열림) 도구를 읽어 본다. 로그인은 사용자가 브라우저에서 직접 한다.
  ipcMain.handle('mcp:search', async (_e, q) => { try { return { items: await mcpM().searchDirectory(String(q || '')) }; } catch (e) { return { error: String(e.message || e).slice(0, 200) }; } });
  ipcMain.handle('mcp:connect-entry', async (_e, entry, values) => { try { const id = mcpM().connectEntry(entry, values || {}); log('mcp connect entry'); const t = await mcpM().test(id); return { ok: true, id, tools: t.tools }; } catch (e) { return { error: String(e.message || e).slice(0, 200) }; } });
  ipcMain.handle('mcp:connect', async (_e, pid, o) => { try { const id = mcpM().connectPreset(String(pid), o || {}); log(`mcp connect ${pid}`); const t = await mcpM().test(id); if(pid==='figma' && t.editorReady!==true)return {error:'Figma 편집 도구를 시작하지 못했어요. 설정에서 연결을 다시 확인해 주세요.'}; return { ok: true, id, tools: t.tools, bridge:t.bridge }; } catch (e) { return { error: String(e.message || e).slice(0, 200) }; } });
  ipcMain.handle('mcp:logout', async (_e, id) => { try { await mcpM().logout(String(id)); return { ok: true }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('mcp:remove', (_e, id) => { try { mcpM().removeServer(String(id)); return { ok: true }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('mcp:setOn', (_e, id, on) => { try { mcpM().setServerOn(String(id), !!on); return { ok: true }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('mcp:test', async (_e, id) => { try { return { ok: true, ...(await mcpM().test(String(id))) }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('plugin:setOn', (_e, id, on) => { try { mcpM().setPluginOn(String(id), !!on); return { ok: true }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('plugin:openDir', () => shell.openPath(mcpM().pluginsDir));
  // 12-07 '새로운 기능' 보기용: 변경 기록 파일의 글을 그대로 준다(읽기만)
  ipcMain.handle('app:changelog', () => { try { return fs.readFileSync(path.join(__dirname, 'CHANGELOG_KO.md'), 'utf8').slice(0, 60000); } catch { return ''; } });
  // 12-07 다음 할 일 추천: 이미 떠 있는 작은 Quartz 라우터만 짧게 쓴다. 안 떠 있거나 2.5초 안에 못 받으면 null(렌더러가 규칙으로 대신함).
  ipcMain.handle('suggest:next', async (_e, o) => {
    try {
      const useMain = !!(server && server.proc && server.proc.exitCode === null && !busy);
      if (!useMain && (!router || router.proc.exitCode !== null)) return null;
      const BASE_S = useMain ? BASE : ROUTER_BASE;
      const ac = new AbortController(); const to = setTimeout(() => ac.abort(), useMain ? 8000 : 2500);
      try {
        const h = await fetch(`${BASE_S}/health`, { signal: ac.signal }); if (!h.ok) return null;
        const q = String((o && o.user) || '').slice(0, 300), a = String((o && o.assistant) || '').slice(-500);
        const who = o && o.head === 'jade' ? '개인 비서 Jade(할 일·메모·요약·하루의 지도·프라이버시 장부)' : o && o.head === 'cyan' ? 'Unity 개발 도우미' : o && o.head === 'crimson' ? 'Unreal 개발 도우미' : '범용 도우미';
        const prompt = `아래는 사용자와 ${who}의 대화다. 사용자가 이 다음에 이어서 보낼 가장 자연스럽고 쓸모 있는 말 한 문장을 써라.
규칙: 한국어, 35자 이내, 사용자 입장의 말투 / 방금 답을 되풀이하거나 이미 끝난 일을 다시 시키지 말 것 / 대화 주제와 상관없는 일반 문구(예: 연습 문제 내줘)는 쓰지 말 것 / 답에 나온 구체적인 이름·개념을 넣을 것 / 따옴표나 설명 없이 문장 하나만.
사용자: ${q}
AI: ${a}
다음 말:`;
        const r = await fetch(`${BASE_S}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
          body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 60, temperature: 0.4, chat_template_kwargs: useMain ? { enable_thinking: false, reasoning_effort: 'off' } : { enable_thinking: false } }) });
        const j = await r.json(); return String(j.choices?.[0]?.message?.content || '').slice(0, 200);
      } finally { clearTimeout(to); }
    } catch { return null; }
  });
  // 대화 이름: 첫 질문(과 답)을 모델이 읽고 짧은 이름을 짓는다. 작은 서버가 있으면 그걸, 없으면 큰 모델이 쉬는 때만(바쁘면 null → 앞쪽 글자로 둠)
  ipcMain.handle('title:make', async (_e, o) => {
    try {
      const useMain = !!(server && server.proc && server.proc.exitCode === null && !busy);
      if (!useMain && (!router || router.proc.exitCode !== null)) return null;
      const BASE_S = useMain ? BASE : ROUTER_BASE;
      const ac = new AbortController(); const to = setTimeout(() => ac.abort(), useMain ? 20000 : 8000);
      try {
        const q = String((o && o.user) || '').slice(0, 400), a = String((o && o.assistant) || '').slice(0, 300);
        const prompt = `아래 대화의 첫 질문을 보고 대화 목록에 보일 이름을 지어라. 규칙: 한국어(질문이 다른 말이면 그 말), 2~7단어 또는 20자 이내, 질문의 주제를 한눈에 알 수 있게 / 질문을 그대로 옮기지 말고 요약할 것 / 따옴표·마침표·설명 없이 이름만.
질문: ${q}${a ? `\n답: ${a}` : ''}
이름:`;
        const r = await fetch(`${BASE_S}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
          body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: 30, temperature: 0.2, chat_template_kwargs: useMain ? { enable_thinking: false, reasoning_effort: 'off' } : { enable_thinking: false } }) });
        const j = await r.json(); const t = String(j.choices?.[0]?.message?.content || '').split('\n')[0].replace(/^["'“”‘’「『]+|["'“”‘’」』.]+$/g, '').trim().slice(0, 30);
        return t || null;
      } finally { clearTimeout(to); }
    } catch { return null; }
  });
  ipcMain.handle('plugin:commands', () => { try { return mcpM().commands(); } catch { return []; } });
  // 12-07 뜻으로 찾기: 켜진 팩 중 벡터가 준비된 것이 있을 때만 질문을 벡터로 바꾼다(작은 서버는 필요할 때만 CPU 로)
  const EMBED_MODEL = path.join(ROOT, 'models', 'embed', 'bge-m3-Q8_0.gguf');
  const embedS = () => global.__emb || (global.__emb = require('./kb/embedsrv').createEmbedServer({ exe: SERVER, model: EMBED_MODEL, log }));
  const kbQvec = async (text, cats) => {
    if (process.env.POLY_VEC === '0' || !fs.existsSync(EMBED_MODEL)) return null;
    const ready = kbStore().list().some((p) => p.on && p.vec === 'ready' && (!cats || cats.some((c) => p.category === c || p.category.startsWith(c + '/'))));
    return ready ? embedS().query(text) : null;
  };
  global.__kbQvec = kbQvec;
  kbStore = () => { if (!global.__kb) global.__kb = require('./kb/store').create({ dir: path.join(app.getPath('userData'), 'kb'), trash: (f) => shell.trashItem(f) }); return global.__kb; };
  ipcMain.handle('kb:list', () => { try { const l = kbStore().list(); if (global.__kbN !== l.length) { global.__kbN = l.length; log('kb list ' + l.length + ' packs in ' + kbStore().dir); } return l; } catch (e) { log('kb list failed: ' + e.message); return { error: e.message }; } });
  // 한국어 질문은 한영 용어집 + Quartz(0.8B) 영어 검색어를 더해서 찾는다(12-07 시험: 새 질문 30개 기준 0% -> 조각 60%·문서 77%)
  ipcMain.handle('kb:search', async (_e, q, opt) => { try { const ex = await require('./kb/query').expand(String(q || ''), { glossary: true, model: true, url: `http://127.0.0.1:${ROUTER_PORT}` }); const qvec = await kbQvec(String(q || '')); return kbStore().search(String(q || ''), { ...(opt || {}), extra: ex.terms, qvec }); } catch (e) { return { error: e.message }; } });
  // 12-07 팩 하나를 뜻으로 찾을 수 있게(벡터 만들기). 다른 팩 만들기와 겹치지 않게 같은 잠금을 쓴다
  ipcMain.handle('kb:embed', async (_e, id, key) => {
    const p = kbStore().list().find((x) => x.id === String(id)); if (!p) return { error: '팩이 없습니다' };
    if (!fs.existsSync(EMBED_MODEL)) return { error: '뜻으로 찾기 모델이 없습니다 (models/embed)' };
    if (kbBuilding) return { error: '다른 팩을 만드는 중입니다' };
    kbBuilding = p.id; const t0 = Date.now();
    try {
      const url = await embedS().ensure();
      const r = await require('./kb/embed').buildVectors(path.join(kbStore().packsDir, p.file), { url, onProgress: (x) => { send('kb:progress', { key: key || p.id, text: `뜻 찾기 준비 ${Math.floor(x.done * 100 / x.total)}%` }); } });
      log(`kb vectors ${p.id} n=${r.n} ${r.seconds.toFixed(0)}s`); return { ok: true, seconds: (Date.now() - t0) / 1000 };
    } catch (e) { log(`kb vectors failed ${p.id}: ${e.message}`); return { error: e.message }; } finally { kbBuilding = null; send('kb:progress', { key: key || p.id, done: true }); }
  });
  ipcMain.handle('kb:read', (_e, pack, id, opt) => { try { return kbStore().read(String(pack), Number(id), { neighbors: Math.min(3, Number(opt && opt.neighbors) || 0) }); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('kb:setOn', (_e, id, on) => { try { return kbStore().setOn(String(id), !!on); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('kb:remove', async (_e, id) => { try { return await kbStore().remove(String(id)); } catch (e) { return { error: e.message }; } });
  // 12-07 창고 화면: 만들기는 임시 폴더에 만든 뒤 가져오기(쓰던 팩은 열려 있어 그 자리에 덮어쓸 수 없음, 옛것은 휴지통)
  let kbBuilding = null;
  const kbBuild = async (key, make) => {
    if (kbBuilding) return { error: '다른 팩을 만드는 중입니다' };
    const tmpDir = path.join(app.getPath('userData'), 'kb', 'building'); fs.mkdirSync(tmpDir, { recursive: true });
    kbBuilding = key; const t0 = Date.now();
    try {
      const r = await make(tmpDir, (msg) => send('kb:progress', { key, text: String(msg).trim() }));
      const file = path.join(tmpDir, `${r.id}.kbpack`); const imp = await kbStore().importPack(file); try { fs.unlinkSync(file); } catch { /* 이미 없음 */ }
      log(`kb built ${r.id} docs=${r.docs} chunks=${r.chunks} bytes=${r.fileBytes} ${Date.now() - t0}ms`);
      return { ok: true, id: r.id, seconds: (Date.now() - t0) / 1000, replaced: imp.replaced };
    } catch (e) { log(`kb build failed ${key}: ${e.message}`); return { error: e.message }; } finally { kbBuilding = null; send('kb:progress', { key, done: true }); }
  };
  ipcMain.handle('kb:sources', () => { const s = require('./kb/sources'); const d = s.findDotnetXml(); const u = s.findUnityXml().map((x) => x.version).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })); return { dotnet: d ? d.version : null, unity: u[0] || null, building: kbBuilding }; });
  ipcMain.handle('kb:build', (_e, which) => { const b = require('./kb/build'); return kbBuild(which, (dir, lg) => (which === 'unity' ? b.buildUnity(dir, lg) : b.buildDotnet(dir, lg))); });
  global.__kbBuild = kbBuild;
  ipcMain.handle('kb:buildFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: '자료로 만들 폴더', properties: ['openDirectory'] }); if (r.canceled || !r.filePaths[0]) return null;
    const root = r.filePaths[0]; const name = path.basename(root) || '내 자료';
    const id = 'my-' + (name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || require('crypto').createHash('sha1').update(root).digest('hex').slice(0, 8));
    return kbBuild(id, (dir) => require('./kb/build').buildFolder(dir, root, id, name, '개발/내 자료'));
  });
  ipcMain.handle('kb:openDir', () => shell.openPath(kbStore().packsDir));
  ipcMain.handle('kb:docs', (_e, id, opt) => { try { return kbStore().docs(String(id), opt || {}); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('kb:readDoc', (_e, id, doc) => { try { return kbStore().readDoc(String(id), String(doc)); } catch (e) { return { error: e.message }; } });
  // 팩을 만든 원본(폴더 팩이면 그 폴더, 기본 팩이면 Unity·.NET 문서 폴더)을 연다 — 내용을 고치려면 원본을 고치고 '다시 만들기'
  ipcMain.handle('kb:openSource', (_e, id) => { try { const p = kbStore().list().find((x) => x.id === String(id)); if (!p || !p.source || !fs.existsSync(p.source)) return { error: '원본 폴더가 없습니다' }; return shell.openPath(p.source); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('kb:buildFrom', (_e, id) => { // 폴더 팩 다시 만들기(원본 폴더에서)
    const p = kbStore().list().find((x) => x.id === String(id)); if (!p || !p.source || !fs.existsSync(p.source)) return { error: '원본 폴더가 없습니다' };
    return kbBuild(p.id, (dir) => require('./kb/build').buildFolder(dir, p.source, p.id, p.name, p.category));
  });
  ipcMain.handle('kb:import', async () => { const r = await dialog.showOpenDialog(win, { title: '자료 팩 가져오기', filters: [{ name: '자료 팩', extensions: ['kbpack'] }], properties: ['openFile'] }); if (r.canceled || !r.filePaths[0]) return null; try { return await kbStore().importPack(r.filePaths[0]); } catch (e) { return { error: e.message }; } });
  ipcMain.handle('interface:options', () => interfaceOptions);
  ipcMain.handle('heads', () => Object.values(HEADS).filter((h) => !h.hidden).map(({ id, name, short, role, desc, file, specialized, lora, adapterNote }) => ({ id, name, short, role, desc, specialized, adapter: lora && fs.existsSync(lora) ? (adapterNote || '어댑터 연결') : '', ctx: ['cyan','chroma','luma'].includes(id) ? VIOLET_CTX : ctxFor(HEADS[id]), available: !file || fs.existsSync(file) })));
  ipcMain.handle('chat:send', (_e, payload) => { LAST_VIDEO = payload && payload.lastVideo && payload.lastVideo.file ? payload.lastVideo : null; return handleCompound(payload); });
  ipcMain.handle('agent:apply', (_e, id) => { try { return agent.apply(String(id)); } catch (e) { log(`agent apply failed: ${e.message}`); return { error: e.message }; } });
  ipcMain.handle('agent:revert', (_e, id) => { try { return agent.revert(String(id)); } catch (e) { log(`agent revert failed: ${e.message}`); return { error: e.message }; } });
  // 12-13 스페이스 휴지통에서 완전 삭제: 만든 파일(그림·모델·음악과 딸린 파일)을 실제로 지운다. 이 앱이 만든 폴더(generated, 다운로드\PolyChrome) 안의 파일만.
  ipcMain.handle('space:times', async (_e, files) => {
    const times = {};
    for (const f of new Set(files)) {
      if (typeof f !== 'string' || !(genIs(f) || isOutPath(f))) continue;
      try {
        const stat = await fs.promises.stat(f);
        if (stat.isFile()) times[f] = stat.birthtimeMs || stat.mtimeMs;
      } catch (error) {
        if (error.code === 'ENOENT') times[f] = null;
      }
    }
    return times;
  });
  ipcMain.handle('space:purge', (_e, files) => {
    let n = 0; const roots = [...genRoots().map((x) => x + path.sep), ...outRoots().map((x) => x + path.sep)];
    for (const f0 of (Array.isArray(files) ? files : []).slice(0, 40)) { try { const f = path.resolve(String(f0 || '')); if (!roots.some((r) => f.startsWith(r)) || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue; fs.unlinkSync(f); n++; } catch (e) { log('purge failed: ' + e.message); } }
    log('space purge ' + n + ' files'); return { ok: true, n };
  });
  ipcMain.handle('quality:answer', (_e, id, lv) => { const f = qualityAsks.get(Number(id)); if (f) f(String(lv)); return true; });
  ipcMain.handle('agent:approval', (_e, id, ok, choice) => { const f = approvals.get(Number(id)); if (f) f(ok === true, choice); return true; });
  ipcMain.handle('chat:warm', (_e, payload) => warmContext(payload));
  ipcMain.handle('link:open', (_e, url) => {
    try { const u = new URL(String(url)); if (u.protocol === 'https:' || u.protocol === 'http:') { if (netguard.mode() === 'closed' && !netguard.isLocalUrl(u.toString())) { netguard.allow('link', u.host, false); return { blocked: true }; } shell.openExternal(u.toString()); } } catch { /* ignore invalid */ }
  });
  // 12-12 만든 그림을 프로젝트에 넣기(사용자가 버튼을 눌렀을 때만): Unity 면 Assets/Polychrome/Generated 에 PNG + .meta(스프라이트/텍스처 설정), 그 밖에는 assets/generated/ 에 복사.
  // 스프라이트용: 가장자리와 이어진 단색(흰색 계열) 배경을 투명하게 만든다(네 모서리 색이 비슷할 때만, 대상 안쪽의 흰색은 그대로). 가장자리는 1~2픽셀 부드럽게.
  let shadowCleared = 0;
  const clearBackground = (file, dataUrl) => {
    shadowCleared = 0;
    const { nativeImage } = require('electron'); const img = dataUrl ? nativeImage.createFromDataURL(dataUrl) : nativeImage.createFromPath(file); const { width: w, height: h } = img.getSize(); if (!w || !h) return null;
    const bm = Buffer.from(img.toBitmap()); const px = (x, y) => (y * w + x) * 4; // BGRA
    const cs = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => [bm[px(x, y) + 2], bm[px(x, y) + 1], bm[px(x, y)]]);
    const bg = [0, 1, 2].map((k) => Math.round(cs.reduce((a, c) => a + c[k], 0) / 4));
    if (cs.some((c) => Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]) > 60)) return null; // 모서리 색이 제각각이면 배경이 단색이 아니다
    if (bg[0] + bg[1] + bg[2] < 600) return null; // 흰색 계열 배경에서만
    const dist = (i) => Math.abs(bm[i + 2] - bg[0]) + Math.abs(bm[i + 1] - bg[1]) + Math.abs(bm[i] - bg[2]);
    const T = 48, seen = new Uint8Array(w * h), stack = [];
    const push = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const k = y * w + x; if (seen[k]) return; if (dist(k * 4) > T) return; seen[k] = 1; stack.push(k); };
    for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); } for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
    while (stack.length) { const k = stack.pop(), x = k % w, y = (k - x) / w; push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1); }
    // 바닥 그림자: 대상(가장 큰 덩어리)과 떨어져 있고, 회색빛(채도 낮음)이며, 가로로 납작하고, 아래쪽에 있는 덩어리는 지운다(반짝이·움직임 선 같은 색 있는 조각은 남김)
    { const lab = new Int32Array(w * h).fill(-1), comps = []; const st2 = [];
      for (let k0 = 0; k0 < w * h; k0++) { if (seen[k0] || lab[k0] >= 0) continue; const id = comps.length; const c = { id, n: 0, x0: w, x1: 0, y0: h, y1: 0, r: 0, g: 0, b: 0, px: [] }; lab[k0] = id; st2.push(k0);
        while (st2.length) { const k = st2.pop(), x = k % w, y = (k - x) / w; c.n++; c.px.push(k); if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y; c.r += bm[k * 4 + 2]; c.g += bm[k * 4 + 1]; c.b += bm[k * 4];
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const nk = ny * w + nx; if (seen[nk] || lab[nk] >= 0) continue; lab[nk] = id; st2.push(nk); } }
        comps.push(c); }
      const big = comps.reduce((a, c) => (c.n > (a ? a.n : 0) ? c : a), null);
      for (const c of comps) { if (c === big || c.n < w * h * 0.002) continue; const mr = c.r / c.n, mg = c.g / c.n, mb = c.b / c.n; const mx = Math.max(mr, mg, mb), mn = Math.min(mr, mg, mb); const sat = mx ? (mx - mn) / mx : 0;
        const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1; if (sat < 0.2 && bw / bh >= 2.2 && (c.y0 + c.y1) / 2 > h * 0.55) { for (const k of c.px) seen[k] = 1; shadowCleared += c.n; } } }
    // 그림자가 대상 발끝에 붙어 같은 덩어리가 된 경우: 연한 회색빛 픽셀만 따로 덩어리로 보고(어두운 윤곽선이 대상과 갈라 줌), 아래쪽의 납작한 연한 덩어리를 지운다
    { const soft = new Uint8Array(w * h); for (let k = 0; k < w * h; k++) { if (seen[k]) continue; const r = bm[k * 4 + 2], g = bm[k * 4 + 1], b = bm[k * 4]; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mn >= 185 && mx - mn <= 50 && mx < 252 - 0) soft[k] = 1; }
      const lab = new Uint8Array(w * h); const st3 = [];
      for (let k0 = 0; k0 < w * h; k0++) { if (!soft[k0] || lab[k0]) continue; const c = { n: 0, x0: w, x1: 0, y0: h, y1: 0, px: [] }; lab[k0] = 1; st3.push(k0);
        while (st3.length) { const k = st3.pop(), x = k % w, y = (k - x) / w; c.n++; c.px.push(k); if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const nk = ny * w + nx; if (!soft[nk] || lab[nk]) continue; lab[nk] = 1; st3.push(nk); } }
        const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1; if (c.n >= w * h * 0.004 && bw / bh >= 2.2 && (c.y0 + c.y1) / 2 > h * 0.55 && c.n > bw * bh * 0.45) { for (const k of c.px) seen[k] = 1; shadowCleared += c.n; } } }
    let cleared = 0; for (let k = 0; k < w * h; k++) if (seen[k]) { bm[k * 4 + 3] = 0; cleared++; }
    if (cleared < w * h * 0.08 || cleared > w * h * 0.97) return null; // 거의 안 지워지거나 거의 다 지워지면 실패로 보고 원본 유지
    // 경계 부드럽게: 지워진 곳과 맞닿은 불투명 픽셀은 배경색과의 차이에 따라 반투명
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const k = y * w + x; if (seen[k]) continue; if (seen[k - 1] || seen[k + 1] || seen[k - w] || seen[k + w]) { const d = dist(k * 4); bm[k * 4 + 3] = Math.max(40, Math.min(255, Math.round(255 * Math.min(1, d / 120)))); } }
    return nativeImage.createFromBitmap(bm, { width: w, height: h }).toPNG();
  };
  // 12-13 타일 텍스처: 그림 모델은 이음매 없는 그림을 못 만들므로, 가운데가 보존되는 가중치로 반 칸 옮긴 그림과 섞어 가장자리가 서로 이어지게 한다
  const seamDiff = (bm, w, h) => { let d = 0, n = 0; for (let y = 0; y < h; y++) { const a = (y * w) * 4, b = (y * w + w - 1) * 4; for (let c = 0; c < 3; c++) { d += Math.abs(bm[a + c] - bm[b + c]); n++; } } for (let x = 0; x < w; x++) { const a = x * 4, b = ((h - 1) * w + x) * 4; for (let c = 0; c < 3; c++) { d += Math.abs(bm[a + c] - bm[b + c]); n++; } } return d / n; };
  const makeSeamless = (file) => {
    const { nativeImage } = require('electron'); const img = nativeImage.createFromPath(file); const { width: w, height: h } = img.getSize(); if (!w || !h) return null;
    const bm = Buffer.from(img.toBitmap()), out = Buffer.from(bm); const wt = (t) => { const a = Math.min(t, 1 - t) * 2; return a * a * (3 - 2 * a); };
    for (let y = 0; y < h; y++) { const my = wt(y / (h - 1)), sy = (y + (h >> 1)) % h; for (let x = 0; x < w; x++) { const m = wt(x / (w - 1)) * my, sx = (x + (w >> 1)) % w, i = (y * w + x) * 4, j = (sy * w + sx) * 4; for (let c = 0; c < 3; c++) out[i + c] = Math.round(bm[i + c] * m + bm[j + c] * (1 - m)); } }
    { let d0 = 0, n0 = 0; for (let y = 0; y < h; y += 2) for (let x = 1; x < w - 1; x += 7) { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) { d0 += Math.abs(out[i + c] - out[i + 4 + c]); n0++; } } log('seamless edge diff ' + seamDiff(bm, w, h).toFixed(1) + ' -> ' + seamDiff(out, w, h).toFixed(1) + ' (이웃 픽셀 기준 ' + (d0 / n0).toFixed(1) + ')'); }
    return nativeImage.createFromBitmap(out, { width: w, height: h }).toPNG();
  };
  // 12-13 투명 배경 PNG 내보내기(프로젝트 없이도): 흰 배경을 지우고 바닥 그림자도 지운다. 파일은 화면이 받아 다운로드 폴더에 저장한다.
  const inGen = (f) => { const p = path.resolve(String(f || '')); return genIs(p) && /\.png$/i.test(p) && fs.existsSync(p) ? p : null; };
  global.__clearBackground = clearBackground;
  ipcMain.handle('image:export', (_e, arg) => {
    if (typeof arg?.dataUrl === 'string' && arg.dataUrl.startsWith('data:image/')) {
      const png = clearBackground(null, arg.dataUrl);
      return png ? { b64: png.toString('base64') } : { error: '밝은 단색 배경에서만 제거할 수 있어요.' };
    }
    try { const f = inGen(arg && arg.file); if (!f) return { error: '이 컴퓨터에서 만든 그림 파일만 내보낼 수 있어요' }; if (arg && arg.plain) return { ok: true, b64: fs.readFileSync(f).toString('base64'), name: path.basename(f) }; const png = clearBackground(f); if (!png) return { error: '배경을 지우지 못했어요(흰 배경에 대상이 하나인 그림만 가능해요)' }; return { ok: true, b64: png.toString('base64'), name: path.basename(f).replace(/^img-/, 'sprite-') }; } catch (e) { return { error: e.message }; }
  });
  // 12-13 여러 장을 한 장의 시트로 이어 붙이기(가로 한 줄, 4장 이상이면 2열 격자). 칸 크기는 가장 큰 그림에 맞추고 배경은 흰색.
  ipcMain.handle('image:sheet', (_e, arg) => {
    try {
      const fs2 = (Array.isArray(arg && arg.files) ? arg.files : []).map(inGen).filter(Boolean).slice(0, 12); if (fs2.length < 2) return { error: '이어 붙일 그림이 둘 이상 있어야 해요' };
      const { nativeImage } = require('electron'); const imgs = fs2.map((f) => nativeImage.createFromPath(f)); const sz = imgs.map((i) => i.getSize());
      const cw = Math.max(...sz.map((x) => x.width)), ch = Math.max(...sz.map((x) => x.height)); const cols = fs2.length >= 4 ? 2 : fs2.length, rows = Math.ceil(fs2.length / cols);
      const W = cw * cols, H = ch * rows; const out = Buffer.alloc(W * H * 4, 255);
      imgs.forEach((im, k) => { const b = Buffer.from(im.toBitmap()), { width: w, height: h } = sz[k]; const ox = (k % cols) * cw + ((cw - w) >> 1), oy = Math.floor(k / cols) * ch + ((ch - h) >> 1); for (let y = 0; y < h; y++) b.copy(out, ((oy + y) * W + ox) * 4, y * w * 4, (y + 1) * w * 4); });
      return { ok: true, b64: nativeImage.createFromBitmap(out, { width: W, height: H }).toPNG().toString('base64'), name: 'sheet-' + fs2.length + '.png' };
    } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('image:read', (_e, arg) => {
    try { const file = path.resolve(String(arg && arg.file || '')); if (!genIs(file) || !/\.png$/i.test(file) || !fs.existsSync(file)) return { error: '그림 파일을 찾지 못했어요' }; const { nativeImage } = require('electron'); return { ok: true, url: 'data:image/jpeg;base64,' + nativeImage.createFromPath(file).toJPEG(90).toString('base64') }; } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('image:import', (_e, arg) => {
    try {
      const file = path.resolve(String(arg && arg.file || '')); const folder = path.resolve(String(arg && arg.folder || ''));
      if (!genIs(file) || !/\.png$/i.test(file) || !fs.existsSync(file)) return { error: '이 컴퓨터에서 만든 그림 파일만 넣을 수 있어요' };
      if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return { error: '프로젝트 폴더를 찾지 못했어요' };
      const unity = fs.existsSync(path.join(folder, 'Assets')) && fs.existsSync(path.join(folder, 'ProjectSettings'));
      const prompt = String(arg && arg.prompt || '');
      const spriteLike = /\b(sprite|icon|character|isolated|cutout|mascot|emblem|logo)\b/i.test(prompt); // 스프라이트 낱말이 있으면 텍스처보다 우선
      const texture = !spriteLike && /\b(tile|tileable|tiling|seamless|texture|pattern|material)\b/i.test(prompt);
      const relDir = unity ? 'Assets/Polychrome/Generated' : 'assets/generated'; const dir = path.join(folder, relDir); fs.mkdirSync(dir, { recursive: true });
      let name = 'gen-' + path.basename(file).replace(/^img-/, '').replace(/[^A-Za-z0-9._-]/g, '-'); let dest = path.join(dir, name);
      for (let i = 2; fs.existsSync(dest); i++) { dest = path.join(dir, name.replace(/\.png$/i, '-' + i + '.png')); }
      let alpha = false, seamless = false;
      if (unity && !texture && arg && arg.transparent !== false) { try { const png = clearBackground(file); if (png) { fs.writeFileSync(dest, png); alpha = true; } } catch (e) { log('clearBackground failed: ' + e.message); } }
      if (!alpha && !seamless && unity && texture && /\b(tile|tileable|tiling|seamless|pattern)\b/i.test(prompt)) { try { const png = makeSeamless(file); if (png) { fs.writeFileSync(dest, png); seamless = true; } } catch (e) { log('makeSeamless failed: ' + e.message); } }
      if (!alpha && !seamless) fs.copyFileSync(file, dest);
      if (unity) {
        const guid = require('crypto').randomBytes(16).toString('hex');
        const wrap = texture ? 0 : 1; const ttype = texture ? 0 : 8; const smode = texture ? 0 : 1; const mip = texture ? 1 : 0;
        const meta = ['fileFormatVersion: 2', 'guid: ' + guid, 'TextureImporter:', '  internalIDToNameTable: []', '  externalObjects: {}', '  serializedVersion: 13', '  mipmaps:', '    mipMapMode: 0', '    enableMipMap: ' + mip, '    sRGBTexture: 1', '    linearTexture: 0', '    fadeOut: 0', '    borderMipMap: 0', '    mipMapsPreserveCoverage: 0', '    alphaTestReferenceValue: 0.5', '    mipMapFadeDistanceStart: 1', '    mipMapFadeDistanceEnd: 3',
          '  bumpmap:', '    convertToNormalMap: 0', '    externalNormalMap: 0', '    heightScale: 0.25', '    normalMapFilter: 0', '    flipGreenChannel: 0', '  isReadable: 0', '  streamingMipmaps: 0', '  streamingMipmapsPriority: 0', '  vTOnly: 0', '  ignoreMipmapLimit: 0', '  grayScaleToAlpha: 0', '  generateCubemap: 6', '  cubemapConvolution: 0', '  seamlessCubemap: 0', '  textureFormat: 1', '  maxTextureSize: 2048',
          '  textureSettings:', '    serializedVersion: 2', '    filterMode: 1', '    aniso: 1', '    mipBias: 0', '    wrapU: ' + wrap, '    wrapV: ' + wrap, '    wrapW: 0', '  nPOTScale: 0', '  lightmap: 0', '  compressionQuality: 50', '  spriteMode: ' + smode, '  spriteExtrude: 1', '  spriteMeshType: 1', '  alignment: 0', '  spritePivot: {x: 0.5, y: 0.5}', '  spritePixelsToUnits: 100', '  spriteBorder: {x: 0, y: 0, z: 0, w: 0}', '  spriteGenerateFallbackPhysicsShape: 1', '  alphaUsage: 1', '  alphaIsTransparency: ' + (texture ? 0 : 1), '  spriteTessellationDetail: -1', '  textureType: ' + ttype, '  textureShape: 1', '  singleChannelComponent: 0', '  flipbookRows: 1', '  flipbookColumns: 1', '  maxTextureSizeSet: 0', '  compressionQualitySet: 0', '  textureFormatSet: 0', '  ignorePngGamma: 0', '  applyGammaDecoding: 0', '  swizzle: 50462976', '  cookieLightType: 0',
          '  platformSettings: []', '  spriteSheet:', '    serializedVersion: 2', '    sprites: []', '    outline: []', '    customData: ', '    physicsShape: []', '    bones: []', '    spriteID: ', '    internalID: 0', '    vertices: []', '    indices: ', '    edges: []', '    weights: []', '    secondaryTextures: []', '    nameFileIdTable: {}', '  mipmapLimitGroupName: ', '  pSDRemoveMatte: 0', '  userData: ', '  assetBundleName: ', '  assetBundleVariant: ', ''].join('\n');
        fs.writeFileSync(dest + '.meta', meta);
        // 폴더 .meta 도 없으면 만들어 둔다(Unity 가 어차피 만들지만 GUID 가 흔들리지 않게)
        for (const sub of ['Assets/Polychrome', 'Assets/Polychrome/Generated']) { const mp = path.join(folder, sub) + '.meta'; if (!fs.existsSync(mp)) fs.writeFileSync(mp, 'fileFormatVersion: 2\nguid: ' + require('crypto').randomBytes(16).toString('hex') + '\nfolderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n'); }
      }
      log('image import ' + path.relative(folder, dest) + (unity ? (texture ? ' (texture)' : ' (sprite)') : '') + (alpha ? ' transparent' + (shadowCleared ? ' shadow-removed ' + shadowCleared : '') : ''));
      return { ok: true, rel: path.relative(folder, dest).replace(/\\/g, '/'), kind: unity ? (texture ? 'texture' : 'sprite') : 'file', transparent: alpha, ...(seamless ? { seamless: true } : {}) };
    } catch (e) { return { error: String(e.message || e).slice(0, 160) }; }
  });
  // 일반 대화의 "탐색기에서 열기": 이 대화가 만든 파일은 Documents\Polychrome\<종류>\<대화 이름>\ 에 있다. 한 곳이면 그 폴더, 여러 종류면 Polychrome 폴더를 연다.
  ipcMain.handle('chat:reveal-out', (_e, firstUser, incog) => {
    try {
      const label = chatLabelOf([{ role: 'user', content: String(firstUser || '').slice(0, 400) }]), base = incog ? tmpOutBase() : outBase();
      const hits = []; for (const k of fs.readdirSync(base)) { const d = path.join(base, k, label); try { if (fs.statSync(d).isDirectory()) hits.push(d); } catch { /* 없음 */ } }
      if (!hits.length) return { ok: false };
      shell.openPath(hits.length === 1 ? hits[0] : base); return { ok: true, n: hits.length };
    } catch { return { ok: false }; }
  });
  ipcMain.handle('folder:reveal', (_e, dir) => {
    try { const p = path.resolve(String(dir)); if (fs.statSync(p).isDirectory()) shell.openPath(p); } catch { /* missing folder */ }
  });
  ipcMain.handle('feedback:save', (_e, entry) => { try { return appendFeedback(path.join(app.getPath('userData'), 'feedback.jsonl'), entry); } catch (e) { log(`feedback save failed: ${e.message}`); return false; } });
  ipcMain.handle('chat:abort', () => { abortRequestedAt = Date.now(); aborter?.abort(); });
  // 12-06: 작업 중 끼어들기, 프로젝트 규칙, @파일/파일 트리
  ipcMain.handle('agent:steer', (_e, text) => { try { return agent.steer(String(text || '')); } catch { return false; } });
  ipcMain.handle('rules:get', (_e, folder) => { try { return folder ? rulesFor(String(folder)) : null; } catch { return null; } });
  ipcMain.handle('rules:open', async (_e, folder) => {
    try {
      const dir = path.resolve(String(folder)); if (!fs.statSync(dir).isDirectory()) return { error: '폴더가 없습니다.' };
      const have = RULE_FILES.map((n) => path.join(dir, n)).find((f) => fs.existsSync(f));
      const f = have || path.join(dir, 'POLYCHROME.md');
      if (!have) fs.writeFileSync(f, '# 프로젝트 규칙 (Polychrome 이 대화와 작업마다 읽습니다)\n\n- 예) 코드 주석은 한국어로 쓴다\n- 예) 새 스크립트는 Assets/Scripts 아래에 만든다\n- 예) Input System(새 입력)을 쓴다\n', 'utf8');
      await shell.openPath(f); return { ok: true, file: path.basename(f), created: !have };
    } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('files:list', async (_e, folder) => {
    try { return folder ? await scanCore.list(String(folder), listProjectFiles, log) : []; }
    catch { return []; }
  });
  ipcMain.handle('file:read', (_e, folder, rel) => {
    try { const f = insideFolder(String(folder), rel); if (!f) return { error: '프로젝트 밖의 파일입니다.' }; const st = fs.statSync(f); if (st.size > 400 * 1024) return { error: '파일이 너무 큽니다.' };
      const t = fs.readFileSync(f, 'utf8'); if (t.includes('\u0000')) return { error: '텍스트 파일이 아닙니다.' }; return { text: t }; } catch (e) { return { error: e.message }; }
  });
  // 12-07 파일 탭에서 직접 고친 내용 저장: 폴더 안·비밀 파일 아님·이미 있는 텍스트 파일만. 그 사이 디스크가 바뀌었으면 덮어쓰지 않고 알린다. 쓰기 전에 백업
  ipcMain.handle('file:write', (_e, folder, rel, text, base) => {
    try {
      rel = String(rel).replace(/\\/g, '/'); const f = insideFolder(String(folder), rel);
      if (!f || !PA.okRel(rel)) return { error: '이 파일은 여기서 고칠 수 없습니다(프로젝트 밖·비밀 파일·node_modules 등).' };
      if (!fs.existsSync(f)) return { error: '파일이 없습니다.' };
      const now = fs.readFileSync(f, 'utf8'); if (base != null && now !== String(base)) return { error: '그 사이 파일이 바뀌었습니다. 다시 열어서 고쳐 주세요.', changed: true };
      const t = String(text); if (t.length > 2 * 1024 * 1024) return { error: '너무 큽니다.' };
      const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const bdir = path.join(String(folder), '.polychrome_backup', stamp + '_edit');
      const b = path.join(bdir, rel); fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(f, b);
      fs.writeFileSync(f, t, 'utf8'); log(`file edited by user -> ${rel}`); return { ok: true, backup: b };
    } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('file:restore', (_e, folder, rel, backup) => {
    try {
      rel = String(rel).replace(/\\/g, '/'); const f = insideFolder(String(folder), rel); const b = path.resolve(String(backup || ''));
      const broot = path.resolve(String(folder), '.polychrome_backup') + path.sep;
      if (!f || !PA.okRel(rel) || !b.startsWith(broot) || !fs.existsSync(b)) return { error: '되돌릴 백업이 없습니다.' };
      fs.copyFileSync(b, f); log(`file restored -> ${rel}`); return { ok: true };
    } catch (e) { return { error: e.message }; }
  });
  // 12-06 대화가 기억 한도에 가까워지면: 지금까지를 요약해 '이어지는 대화(자식)'의 기억으로 넘긴다.
  ipcMain.handle('chat:summarize', async (_e, { headId, messages, memory }) => {
    if (busy) return { error: '다른 응답이 진행 중입니다.' };
    const controller = new AbortController();
    aborter = controller;
    busy = true;
    const timer = setTimeout(() => controller.abort('timeout'), 120000);
    try {
      let head = HEADS[headId]; if (!head || !head.file || head.id === 'cyan') head = HEADS.violet;
      await Promise.race([
        ensureModel(head, optsFor(head)),
        new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true}))
      ]);
      const list = (Array.isArray(messages) ? messages : []).filter((m) => m && typeof m.content === 'string');
      const line = (m, cap) => `${m.role === 'user' ? '사용자' : 'AI'}: ${m.content.length > cap ? m.content.slice(0, cap) + ' …(생략)' : m.content}`;
      const first = list.find((m) => m.role === 'user');
      const tail = []; let size = 0;
      for (let i = list.length - 1; i >= 0; i--) { const t = line(list[i], 1500); if (size + t.length > 16000) break; tail.unshift(t); size += t.length; }
      const transcript = (memory ? `[더 이전 대화 요약]\n${String(memory).slice(0, 3000)}\n\n` : '') + (first && !tail.includes(line(first, 1500)) ? line(first, 1500) + '\n…\n' : '') + tail.join('\n\n');
      const prompt = `[대화 기록]\n${transcript}\n\n위 대화를 새 대화창에서 그대로 이어서 할 수 있게 요약하세요.\n항목: 1) 사용자의 목표 2) 지금까지 정해진 것과 결론 3) 만들거나 바꾼 파일·코드 이름 4) 남은 할 일 5) 사용자가 원하는 말투·규칙.\n한국어로, 1000자 이내, 꾸밈 없이 항목별로 쓰세요.`;
      const r = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'system', content: '당신은 긴 대화를 이어서 작업할 수 있게 요약하는 도우미입니다.' }, { role: 'user', content: prompt }], max_tokens: 900, temperature: 0.2, chat_template_kwargs: thinkKw(head, false) }) });
      if (!r.ok) return { error: `요약 실패 (HTTP ${r.status})` };
      const text = ((await r.json()).choices?.[0]?.message?.content || '').trim();
      return text ? { text } : { error: '요약이 비었습니다.' };
    } catch (e) {
      if (controller.signal.aborted) return controller.signal.reason === 'timeout' ? {error:'요약 시간 초과'} : {aborted:true};
      return { error: String(e.message || e).slice(0, 200) };
    } finally {
      clearTimeout(timer);
      aborter = null;
      busy = false;
    }
  });
  // 12-06 받아쓰기(로컬 whisper). 소리는 이 컴퓨터 밖으로 나가지 않는다.
  const stt = require('./stt').create({ root: ROOT, log }); global.__stt = stt;
  // 12-08 회의 녹음: 90초 조각을 받는 대로 whisper 로 글로 바꿔 두고(실시간 요약 가능), 끝나면 이어 붙인다. 소리 파일은 사용자가 "파일 저장"을 고른 때만 문서/Jade/회의녹음 에 남긴다
  const mTmp = () => { const d = path.join(app.getPath('userData'), 'jade', 'tmp'); fs.mkdirSync(d, { recursive: true }); return d; };
  // 12-09 효과음 설정(앱 창·Orb 창 공용)과 녹음 상태(Orb 가 녹음 중 모습을 보이도록)
  const sfxFile = path.join(app.getPath('userData'), 'sfx.json'); let sfxCfg = { on: true, vol: 0.6 };
  try { const j = JSON.parse(fs.readFileSync(sfxFile, 'utf8')); sfxCfg = { on: j.on !== false, vol: Number.isFinite(j.vol) ? Math.max(0, Math.min(1, j.vol)) : 0.6 }; } catch { /* 처음 */ }
  const sfxBroadcast = () => { try { if (win && !win.isDestroyed()) win.webContents.send('sfx:changed', sfxCfg); } catch { /* 창 없음 */ } try { global.__pet && global.__pet.forward('sfx', sfxCfg); } catch { /* 펫 없음 */ } };
  ipcMain.handle('jade:events', (_e, from, to) => {
    const ok = (x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x)); if (!ok(from) || !ok(to)) return { events: [], todos: [] };
    const st = jadeStore(); return { events: st.eventsBetween(from, to).map((e) => ({ id: e.id, title: e.title, date: e.date, time: e.time, endTime: e.endTime, source: /^google/.test(e.source || '') ? '구글' : '파일' })),
      todos: st.listTodos({ done: false }).filter((t) => t.date && t.date >= from && t.date <= to).map((t) => ({ id: t.id, title: t.title, date: t.date, time: t.time })) };
  });
  ipcMain.handle('cal:open', () => { if (win && !win.isDestroyed()) { try { win.show(); } catch { /* 무시 */ } win.webContents.executeJavaScript('window.PolyApp && window.PolyApp.openCal && window.PolyApp.openCal()').catch(() => {}); } return true; });
  ipcMain.handle('sfx:get', () => sfxCfg);
  ipcMain.handle('sfx:set', (_e, v) => { v = v || {}; sfxCfg = { on: v.on == null ? sfxCfg.on : !!v.on, vol: Number.isFinite(v.vol) ? Math.max(0, Math.min(1, v.vol)) : sfxCfg.vol }; try { fs.writeFileSync(sfxFile, JSON.stringify(sfxCfg)); } catch { /* 저장 실패해도 이번엔 적용 */ } sfxBroadcast(); return sfxCfg; });
  let recState = { on: false };
  ipcMain.handle('rec:get', () => recState);
  ipcMain.handle('dev:route', async (_e, u, a, p) => { try { return await jadeRoute(String(u || ''), String(a || ''), String(p || ''), { on: false, hasLast: true, todos: ['치과 가기 (내일 오후 3시)', '보고서 제출'], memos: ['와이파이 비밀번호 메모'] }); } catch (e) { return { error: String(e.message) }; } }); // 시험용: 해석 결과만 돌려주고 실행은 하지 않는다
  ipcMain.on('meeting:lv', (_e, v) => { try { if (recState && recState.on && !recState.secret && !recState.paused) global.__pet && global.__pet.forward('reclv', Number(v) || 0); } catch { /* 펫 없음 */ } });
  ipcMain.handle('meeting:state', (_e, st) => { recState = st && st.on ? { on: true, paused: !!st.paused, secret: !!st.secret } : { on: false }; try { global.__pet && global.__pet.forward('rec', recState); } catch { /* 펫 없음 */ } return true; });
  ipcMain.handle('meeting:begin', () => { mSess = { texts: [], queue: Promise.resolve(), err: null }; return { ok: true }; });
  ipcMain.handle('meeting:segment', (_e, wav, idx) => { try {
    const s = mSess; if (!s || !wav || wav.byteLength < 44 + 32000) return { skipped: true };
    s.queue = s.queue.then(async () => { const f = path.join(mTmp(), 'seg-' + Date.now() + '-' + idx + '.wav'); fs.writeFileSync(f, Buffer.from(wav));
      try { const r = await stt.transcribeFile(f); if (r && r.text) s.texts.push(r.text); else if (r && r.error) s.err = r.error; } finally { try { fs.unlinkSync(f); } catch { /* 이미 없음 */ } } }).catch((e) => { s.err = String(e.message || e); });
    return { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 160) }; } });
  ipcMain.handle('meeting:peek', async () => { const s = mSess; if (!s) return { error: '진행 중인 녹음이 없어요' }; await s.queue; return { text: s.texts.join('\n'), err: s.err }; });
  ipcMain.handle('meeting:finish', async (_e, wav) => { try {
    const s = mSess; mSess = null; if (!s) return { error: '진행 중인 녹음이 없어요' }; await s.queue; const text = s.texts.join('\n'); let file = null;
    if (wav && wav.byteLength > 44) { const d = path.join(app.getPath('documents'), 'Jade', '회의녹음'); fs.mkdirSync(d, { recursive: true }); const t = new Date(); const p2 = (n) => String(n).padStart(2, '0'); file = path.join(d, '회의-' + t.getFullYear() + p2(t.getMonth() + 1) + p2(t.getDate()) + '-' + p2(t.getHours()) + p2(t.getMinutes()) + p2(t.getSeconds()) + '.wav'); fs.writeFileSync(file, Buffer.from(wav)); }
    meetingLast = { text, file, err: s.err || null }; return { text, file, err: s.err || null };
  } catch (e) { return { error: String(e.message || e).slice(0, 160) }; } });
  ipcMain.handle('stt:ready', () => stt.ready());
  const tts = require('./tts').create({ root: ROOT, log }); global.__tts = tts;
  ipcMain.handle('tts:ready', () => tts.ready());
  ipcMain.handle('tts:cancel', () => tts.cancel());
  // 12-08 Jade 펫(입자 홀로그램 창). /pet 또는 Ctrl+Alt+J 로 켜고 끈다. 펫 대화는 메인 화면과 섞이지 않는다
  {
    const petMod = require('./pet');
    const pet = petMod.create({ BrowserWindow, screen: require('electron').screen, ipcMain, app, log, sttReady: () => stt.ready(), ttsReady: () => tts.ready(), onState: (on) => petKeys(on), onHistory: () => (win && !win.isDestroyed() ? win.webContents.executeJavaScript('window.PolyApp.recent()') : null),
      onChat: async (p) => { if (win && !win.isDestroyed()) { const last = (Array.isArray(p.messages) ? p.messages : []).filter((m) => m && m.role === 'user').pop(); if (last && last.content) { petMirror = true; try { return await win.webContents.executeJavaScript('window.PolyApp.petAsk(' + JSON.stringify(String(last.content)) + ')'); } catch (e) { return { error: String(e.message || e).slice(0, 160) }; } finally { petMirror = false; } } } return handleChat({ headId: 'jade', messages: Array.isArray(p.messages) ? p.messages.slice(-12) : [], voice: !!p.voice, effort: p.effort || 'low', incognito: false, web: false, pet: true }); },
      onOpenApp: () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } } });
    global.__pet = pet;
    const KEYS = {};
    function petKeys(on) { const gs = require('electron').globalShortcut; for (const k of Object.keys(KEYS)) { try { if (on) gs.register(k, () => pet.forward('cmd', { a: KEYS[k] })); else gs.unregister(k); } catch (e) { log('pet key ' + k + ': ' + e.message); } } }
    process.on('uncaughtException', (e) => { try { log('uncaught: ' + (e && e.stack || e)); } catch { /* 로그 실패 */ } }); // 오류 창을 띄우지 않고 기록만
    // 12-08 먼저 챙기기: 1분마다 저장된 할 일을 보고 곧 시작·지난 일·기한 지난 일·저녁 정리를 한 번에 하나씩 조용히 알림(방해 금지면 건너뜀)
    { const care = require('./jade/care'); const memo = {}; let curN = null;
      petRef = pet; setInterval(() => { try { if (!pet.isOpen()) return; const n = care.next(jadeStore(), new Date(), memo); if (!n) return; curN = n; care.mark(memo, n, new Date()); if (n.mailId) jadeStore().markMail(n.mailId); pet.forward('nudge', { text: n.text, kind: n.kind }); } catch (e) { log('nudge: ' + e.message); } }, 60000);
      // 구글 연결돼 있으면 3분마다 일정·메일을 새로 읽어 온다(읽기 전용). 사용자가 구글에서 고친 것도 따라간다
      setInterval(async () => { try { const g = jadeGoogle(); if (!googleAllowed(false) || !g.connected() || jadeStore().settings().quiet === '켬') return; await require('./jade/gcmds').sync({ store: jadeStore(), google: g, now: new Date() }); } catch (e) { log('google sync: ' + e.message); } }, 180000);
      ipcMain.handle('pet:nudgeAct', (_e, act) => { if (curN && act === 'snooze') care.mark(memo, curN, new Date(), 'snooze'); return true; }); }
    ipcMain.handle('pet:toggle', () => pet.toggle());
    try { const gs = require('electron').globalShortcut;
      const call = () => { if (pet.isOpen()) { pet.forward('cmd', { a: 'call' }); } else { pet.toggle(); setTimeout(() => { pet.forward('cmd', { a: 'type' }); try { pet.grabFocus(); } catch { /* 무시 */ } }, 1500); } };
      const talk = () => { if (pet.isOpen()) pet.forward('cmd', { a: 'voice' }); else { pet.toggle(); setTimeout(() => pet.forward('cmd', { a: 'voice' }), 2200); } };
      const kmFile = path.join(app.getPath('userData'), 'keymap.json'); const toAcc = (c) => String(c).replace(/^Ctrl/, 'Control').replace(/\+Ctrl/, '+Control');
      const DEF = { orbCall: 'Alt+J', orbTalk: 'Alt+M', orbScreen: 'Alt+S' };
      const readKm = () => { try { const j = JSON.parse(fs.readFileSync(kmFile, 'utf8')); return { orbCall: String(j.orbCall || DEF.orbCall), orbTalk: String(j.orbTalk || DEF.orbTalk), orbScreen: String(j.orbScreen || DEF.orbScreen) }; } catch { return { ...DEF }; } };
      const askJade = async (t) => { if (!win || win.isDestroyed()) return; petMirror = true; try { await win.webContents.executeJavaScript('window.PolyApp.petAsk(' + JSON.stringify(t) + ')'); } catch (e) { log('askJade: ' + e.message); } finally { petMirror = false; } };
      const screenLook = () => { const go = () => { pet.forward('cmd', { a: 'panel' }); askJade('지금 화면 봐줘'); }; if (pet.isOpen()) go(); else { pet.toggle(); setTimeout(go, 2200); } };
      // 12-09 녹음 바로가기: Alt+N = 녹음(소리 파일 저장, 표시줄 보임) 켜고 끄기 / Alt+Shift+N = 조용한 녹음(표시·효과음 없음) 켜고 끄기
      const recToggle = (secret) => async () => { try { const st = await jadeMeeting.status(); if (st && st.on) { const fin = await jadeMeeting.stop(); log('rec shortcut stop'); if (fin && fin.file) send('rec:saved', { file: fin.file, name: path.basename(fin.file), summary: !!fin.text }); } else { await jadeMeeting.start({ secret, audio: true, keep: true }); log('rec shortcut start' + (secret ? ' (조용히)' : '')); } } catch (e) { log('rec shortcut: ' + e.message); } };
      for (const [k, fn] of [['Alt+N', recToggle(false)], ['Alt+Shift+N', recToggle(true)]]) { try { if (!gs.register(k, fn)) log('rec shortcut busy: ' + k); } catch (e) { log('rec shortcut ' + k + ': ' + e.message); } }
      let cur = { call: [], talk: null, screen: null };
      const apply = (km) => { // 켜진 단축키를 지우고 새로 등록. 하나라도 못 잡으면 false(이미 다른 프로그램이 씀)
        for (const k of cur.call) { try { gs.unregister(k); } catch { /* 없음 */ } } for (const k of [cur.talk, cur.screen]) if (k) { try { gs.unregister(k); } catch { /* 없음 */ } }
        const calls = [toAcc(km.orbCall)]; if (km.orbCall === 'Alt+J') calls.push('Control+Alt+J'); cur = { call: [], talk: null, screen: null }; let ok = true;
        for (const k of calls) { try { if (gs.register(k, call)) cur.call.push(k); else { log('pet shortcut busy: ' + k); if (k === calls[0]) ok = false; } } catch (e) { log('pet shortcut ' + k + ': ' + e.message); ok = false; } }
        for (const [name, fn] of [['talk', talk], ['screen', screenLook]]) { try { const t = toAcc(km[name === 'talk' ? 'orbTalk' : 'orbScreen']); if (gs.register(t, fn)) cur[name] = t; else { log('pet shortcut busy: ' + t); ok = false; } } catch (e) { log('pet shortcut ' + name + ': ' + e.message); ok = false; } }
        return ok; };
      apply(readKm());
      // 12-15 화면 녹화·캡처 단축키(어느 창에서나): Alt+Shift+R = 녹화 시작/정지(전체 화면, 컴퓨터 소리 포함), Alt+C = 화면 캡처(파일 저장 + 클립보드). 설정의 단축키 화면에서 바꾼다.
      const DEFX = { recToggle: 'Alt+Shift+R', shot: 'Alt+C' };
      const readRaw = () => { try { return JSON.parse(fs.readFileSync(kmFile, 'utf8')) || {}; } catch { return {}; } };
      const readX = () => { const j = readRaw(); return { recToggle: String(j.recToggle || DEFX.recToggle), shot: String(j.shot || DEFX.shot) }; };
      const recKeyFn = async () => { const sr = global.__screenrec; if (!sr) return; try { if (sr.active()) sr.stop(); else { const r = await sr.start({ target: 'screen', audio: true }); if (!r || !r.ok) log('rec key: ' + (r && r.error)); } } catch (e) { log('rec key: ' + e.message); } };
      const shotKeyFn = async () => { const sr = global.__screenrec; if (sr) await sr.shot({ target: 'screen' }); };
      let curX = [];
      const applyX = (kx) => { for (const k of curX) { try { gs.unregister(k); } catch { /* 없음 */ } } curX = []; let ok = true; global.__recKey = kx.recToggle;
        for (const [k, fn] of [[kx.recToggle, recKeyFn], [kx.shot, shotKeyFn]]) { try { const t = toAcc(k); if (gs.register(t, fn)) curX.push(t); else { log('x shortcut busy: ' + t); ok = false; } } catch (e) { log('x shortcut ' + k + ': ' + e.message); ok = false; } } return ok; };
      applyX(readX());
      ipcMain.handle('keys:getX', () => readX());
      ipcMain.handle('keys:setX', (_e, id, combo) => { const re = /^(Ctrl|Alt)(\+(Ctrl|Alt|Shift))*\+([A-Z0-9]|F([1-9]|1[0-2])|Space)$/; if (!['recToggle', 'shot'].includes(id)) return { error: '알 수 없는 단축키예요' }; combo = combo || DEFX[id]; if (!re.test(String(combo))) return { error: '쓸 수 없는 조합이에요' };
        const km = readKm(); const kx = { ...readX(), [id]: combo }; if (new Set([km.orbCall, km.orbTalk, km.orbScreen, 'Alt+N', 'Alt+Shift+N', kx.recToggle, kx.shot]).size < 7) return { error: '같은 키가 겹쳐요' };
        const prev = readX(); if (!applyX(kx)) { applyX(prev); return { error: '그 조합은 다른 프로그램이 쓰고 있어서 잡을 수 없어요. 다른 키를 눌러 주세요.' }; }
        try { const raw = readRaw(); raw[id] = combo; fs.writeFileSync(kmFile, JSON.stringify(raw)); } catch (e) { return { error: e.message }; } return { ok: true }; });
      ipcMain.handle('keys:get', () => readKm());
      ipcMain.handle('keys:setOrb', (_e, c1, c2, c3) => { const re = /^(Ctrl|Alt)(\+(Ctrl|Alt|Shift))*\+([A-Z0-9]|F([1-9]|1[0-2])|Space)$/; c3 = c3 || DEF.orbScreen; if (![c1, c2, c3].every((c) => re.test(String(c)))) return { error: '쓸 수 없는 조합이에요' }; if (new Set([c1, c2, c3]).size < 3) return { error: '같은 키가 겹쳐요' };
        const prev = readKm(); const ok = apply({ orbCall: c1, orbTalk: c2, orbScreen: c3 }); if (!ok) { apply(prev); return { error: '그 조합은 다른 프로그램이 쓰고 있어서 잡을 수 없어요. 다른 키를 눌러 주세요.' }; }
        try { fs.writeFileSync(kmFile, JSON.stringify({ ...readRaw(), orbCall: c1, orbTalk: c2, orbScreen: c3 })); } catch (e) { return { error: e.message }; } return { ok: true }; });
    } catch (e) { log('pet shortcut: ' + e.message); }
    app.on('browser-window-created', (_e, w) => w.once('closed', () => { if (w === win) pet.close(); }));
    app.on('will-quit', () => { try { require('electron').globalShortcut.unregisterAll(); } catch { /* 없음 */ } });
  }
  ipcMain.handle('tts:warm', () => tts.warm().catch((e) => { log('tts warm failed ' + e.message); return false; }));
  ipcMain.handle('tts:speak', async (_e, text, opts) => {
    try { const r = await tts.speak(String(text || '').slice(0, 600), opts || {}); if (r && r.cancelled) return { cancelled: true }; return r && r.samples ? { sampleRate: r.sampleRate, samples: r.samples.buffer } : null; }   // 12-08 samples 가 비면 오류 대신 '소리 없음'(null)
    catch (e) { log('tts error ' + e.message); return { error: String(e.message || e).slice(0, 200) }; }
  });
  ipcMain.handle('stt:transcribe', async (_e, wav, seconds, hint) => {
    try { if (!wav || wav.byteLength > 8 * 1024 * 1024) return { error: '녹음이 너무 깁니다' }; return await stt.transcribe(wav, { seconds: Number(seconds) || 0, hint: typeof hint === 'string' ? hint : '' }); }
    catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
  });
  // 12-12 영상 소리 받아쓰기: 파일 경로(끌어다 놓기)나 바이트(붙여넣기)를 받아 임시 파일로 두고 읽은 뒤 지운다.
  ipcMain.handle('video:frames', (_e, arg) => require('./perception').frames(arg));
  ipcMain.handle('video:timeline', (_e, arg) => require('./perception').timeline(arg));
  ipcMain.handle('video:audio', async (_e, arg) => {
    let tmp = null;
    try {
      let file = arg && typeof arg.path === 'string' && arg.path ? arg.path : null;
      if (!file) {
        const b = arg && arg.bytes; if (!b || !b.byteLength) return { error: '영상 파일을 읽지 못했어요' };
        if (b.byteLength > 400 * 1024 * 1024) return { error: '영상이 커서 소리는 읽지 않았어요 (400MB 이하)' };
        const ext = (/\.([a-z0-9]{2,4})$/i.exec(String(arg.name || '')) || [, 'mp4'])[1].toLowerCase();
        tmp = path.join(require('os').tmpdir(), 'poly-vidin-' + process.pid + '-' + Date.now() + '.' + ext); fs.writeFileSync(tmp, Buffer.from(b)); file = tmp;
      }
      return await stt.transcribeVideo(file, { maxSec: 600 });
    } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
    finally { if (tmp) fs.rm(tmp, { force: true }, () => {}); }
  });
  ipcMain.handle('doc:extract', async (_e, name, bytes) => {
    try { if (!bytes || bytes.byteLength > 40 * 1024 * 1024) return { error: '문서가 너무 큽니다 (40MB 이하)' }; return await require('./docread').extract(String(name), bytes); }
    catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
  });
  ipcMain.handle('file:open', (_e, folder, rel) => { try { const f = insideFolder(String(folder), rel); if (f) shell.openPath(f); } catch { /* ignore */ } });
  ipcMain.handle('folder:pick', async () => {
    if (process.env.POLY_E2E_FOLDER) return process.env.POLY_E2E_FOLDER; // E2E 시험 전용
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('bridge:status', (_e, folder) => { try { if (!folder) return null; if (isUnityProject(folder)) return { engine: 'unity', ...bridgePkg.status(folder) }; if (isUnrealProject(folder)) return { engine: 'unreal', installed: false }; return null; } catch { return null; } });
  ipcMain.handle('bridge:uninstall', async (_e, folder) => {
    try { if (!folder || !isUnityProject(folder)) return { error: 'Unity 프로젝트 폴더가 아닙니다.' }; const r = await bridgePkg.uninstall(folder, (p) => shell.trashItem(p)); bridgeDeclined.delete(folder); return { ok: true, ...r }; }
    catch (e) { return { error: e.message }; }
  });
  // 12-07 대화 저장: SQLite(chats.db). 열 수 없으면 예전 JSON 방식으로 물러난다.
  let chatStore = null, storeFailed = false;
  const getStore = () => {
    if (chatStore || storeFailed) return chatStore;
    try { chatStore = new (require('./store').Store)(path.join(app.getPath('userData'), 'chats.db'), chatsFile()); }
    catch (e) { storeFailed = true; log(`chat db failed, using json: ${e.message}`); }
    return chatStore;
  };
  const loadChatsJson = () => {
    const file = chatsFile();
    if (!fs.existsSync(file)) return [];
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
      // Keep a copy so the next save can't silently destroy an unreadable history file.
      try { fs.copyFileSync(file, file.replace(/\.json$/, '') + '.corrupt-' + Date.now() + '.json'); } catch { /* ignore */ }
      return [];
    }
  };
  const loadSnap = () => { const s = getStore(); if (s) { try { return s.load(); } catch (e) { log(`chat db load failed: ${e.message}`); } } const j = loadChatsJson(); return Array.isArray(j) ? { chats: j, projects: [], trash: [] } : { chats: j.chats || [], projects: j.projects || [], trash: j.trash || [] }; };
  const saveSnap = (snap) => {
    const s = getStore();
    if (s) { try { return s.save(snap); } catch (e) { log(`chat db save failed: ${e.message}`); } }
    fs.mkdirSync(path.dirname(chatsFile()), { recursive: true }); fs.writeFileSync(chatsFile(), JSON.stringify(snap)); return true;
  };
  ipcMain.handle('chats:load', () => loadSnap());
  ipcMain.handle('chats:save', (_e, chats) => saveSnap(chats));
  // 12-07 대화 글 검색(DB 색인). 대화가 많을 때 렌더러가 전부 훑지 않도록 후보 id 만 준다. 못 쓰면 null(렌더러가 직접 찾음)
  ipcMain.handle('chats:search', (_e, q) => { try { const st = getStore(); return st && st.fts !== undefined ? st.search(String(q || '').slice(0, 200)) : null; } catch { return null; } });

  // 12-07 백업·공유(.polybak). 서버 계정 없이 파일로만 옮긴다. 비밀번호를 넣으면 AES-256-GCM 으로 잠근다.
  const backupDir = () => path.join(app.getPath('documents'), 'PolyChrome 백업');
  const bak = () => require('./backup');
  const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
  let importBusy = false;
  // 자동 백업은 OneDrive 로 올라가지 않도록 앱 데이터 폴더(userData/backups)에 둔다. 직접 만든 파일은 문서 폴더.
  const autoDir = () => path.join(app.getPath('userData'), 'backups');
  const dsFile = () => path.join(app.getPath('userData'), 'data-settings.json');
  const dataSettings = () => { try { return { auto: true, keep: 7, ...JSON.parse(fs.readFileSync(dsFile(), 'utf8')) }; } catch { return { auto: true, keep: 7 }; } };
  const listBak = (dir, kind) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.polybak')).map((f) => { const full = path.join(dir, f), st = fs.statSync(full); return { name: f, file: full, kind, bytes: st.size, at: st.mtimeMs }; }); } catch { return []; } };
  const inBakDirs = (f) => { const r = path.resolve(String(f || '')); return [backupDir(), autoDir()].some((d) => path.dirname(r) === path.resolve(d)) && r.endsWith('.polybak'); };
  function autoBackup(force) {
    const st = dataSettings(); if (!st.auto && !force) return null;
    const snap = loadSnap(); if (!snap.chats.length) return null;
    const mine = listBak(autoDir(), 'auto').sort((a, b) => b.at - a.at);
    if (!force && mine[0] && Date.now() - mine[0].at < 20 * 3600 * 1000) return null;
    fs.mkdirSync(autoDir(), { recursive: true });
    fs.writeFileSync(path.join(autoDir(), `PolyChrome-자동-${stamp()}.polybak`), bak().pack('poly-backup', { chats: snap.chats, projects: snap.projects }));
    for (const old of listBak(autoDir(), 'auto').sort((a, b) => b.at - a.at).slice(Math.max(1, st.keep))) { try { fs.unlinkSync(old.file); } catch { /* 지우지 못해도 다음에 */ } }
    return true;
  }
  setTimeout(() => { try { autoBackup(false); } catch (e) { log(`auto backup failed: ${e.message}`); } }, 30000);
  setInterval(() => { try { autoBackup(false); } catch (e) { log(`auto backup failed: ${e.message}`); } }, 6 * 3600 * 1000).unref?.();
  ipcMain.handle('data:info', () => {
    const s = getStore();
    const files = [...listBak(backupDir(), 'manual'), ...listBak(autoDir(), 'auto')].sort((a, b) => b.at - a.at).slice(0, 30);
    const d = backupDir();
    return { db: s ? s.info() : null, dir: d, autoDir: autoDir(), files, auto: dataSettings().auto, cloudDir: /onedrive|dropbox|google ?drive/i.test(d), closedNet: netguard.mode() === 'closed' };
  });
  ipcMain.handle('data:auto', (_e, on) => { try { fs.writeFileSync(dsFile(), JSON.stringify({ ...dataSettings(), auto: !!on })); return { ok: true, auto: !!on }; } catch (e) { return { error: e.message }; } });
  ipcMain.handle('data:delete', async (_e, f) => { try { if (!inBakDirs(f)) return { error: '백업 폴더 밖의 파일은 지울 수 없습니다' }; await shell.trashItem(path.resolve(f)); return { ok: true }; } catch (e) { return { error: String(e.message || e).slice(0, 150) }; } });
  ipcMain.handle('data:export', (_e, opt) => {
    try {
      const o = opt || {}, snap = loadSnap();
      let data, kind, label;
      if (o.chatId) { const c = snap.chats.find((x) => String(x.id) === String(o.chatId)); if (!c) return { error: '대화를 찾지 못했습니다' }; data = { chats: [c], projects: [] }; kind = 'poly-share'; label = '공유'; }
      else { data = { chats: snap.chats, projects: snap.projects }; kind = 'poly-backup'; label = '백업'; }
      const pw = typeof o.password === 'string' && o.password ? o.password : '';
      if (pw && pw.length < 4) return { error: '비밀번호는 4글자 이상으로 해 주세요' };
      fs.mkdirSync(backupDir(), { recursive: true });
      const file = path.join(backupDir(), `PolyChrome-${label}-${stamp()}.polybak`);
      fs.writeFileSync(file, bak().pack(kind, data, pw));
      return { ok: true, file, chats: data.chats.length, locked: !!pw };
    } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
  });
  ipcMain.handle('data:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: '가져올 파일', defaultPath: backupDir(), filters: [{ name: 'PolyChrome 백업', extensions: ['polybak'] }], properties: ['openFile'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle('data:import', (_e, file, password) => {
    if (importBusy) return { error: '이미 가져오는 중입니다' };
    importBusy = true;
    try {
      const f = String(file || ''); if (!f.endsWith('.polybak')) return { error: '.polybak 파일만 가져올 수 있습니다' };
      const st = fs.statSync(f); if (st.size > 500 * 1024 * 1024) return { error: '파일이 너무 큽니다' };
      const buf = fs.readFileSync(f), pk = bak().peek(buf);
      if (!pk.ok) return { error: pk.error };
      if (pk.encrypted && !password) return { needPassword: true };
      const obj = bak().unpack(buf, password), cur = loadSnap();
      const m = bak().merge(cur, { chats: Array.isArray(obj.data.chats) ? obj.data.chats : [], projects: Array.isArray(obj.data.projects) ? obj.data.projects : [] });
      // 합치기 전에 지금 상태를 한 벌 남겨 두면 되돌릴 수 있다
      try { fs.mkdirSync(backupDir(), { recursive: true }); fs.writeFileSync(path.join(backupDir(), `PolyChrome-가져오기전-${stamp()}.polybak`), bak().pack('poly-backup', { chats: cur.chats, projects: cur.projects })); } catch { /* 못 남겨도 진행 */ }
      saveSnap({ chats: m.chats, projects: m.projects, trash: m.trash });
      return { ok: true, added: m.added, copies: m.copies, skipped: m.skipped, newProjects: m.newProjects };
    } catch (e) {
      if (e.code === 'BAD_PASSWORD') return { needPassword: true, wrong: true };
      return { error: String(e.message || e).slice(0, 200) };
    } finally { importBusy = false; }
  });
  ipcMain.handle('data:openDir', (_e, which) => { try { const d = which === 'auto' ? autoDir() : backupDir(); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); } catch { /* ignore */ } });
  ipcMain.handle('data:outputFolder', async (_e, kind, open) => {
    if (!['', '녹화', '캡처', '영상'].includes(kind)) return {error:'지원하지 않는 폴더예요.'};
    const dir = path.join(outBase(), kind);
    if (!open) return {dir};
    try {
      await fs.promises.mkdir(dir,{recursive:true});
      return {dir,error:await shell.openPath(dir)};
    } catch (e) { return {error:e.message}; }
  });
  ipcMain.handle('theme:set', (_e, dark) => {
    try { win?.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#FAFAFA' : '#111113', height: 52 }); } catch { /* not supported on this platform */ }
  });
  ipcMain.handle('system:dark', () => nativeTheme.shouldUseDarkColors);
  createWindow();
  if (!process.env.POLY_SELFTEST && process.env.POLY_QUARTZ_ROUTE === '1') ensureRouter(true).catch((e) => log(`router prewarm failed: ${e.message}`));
  if (process.env.POLY_E2E && !process.env.POLY_E2E_DRIVER) runE2E().catch((e) => { console.error('E2E FAIL', e); app.exit(1); });
  if (process.env.POLY_SELFTEST) runSelfTest().catch((e) => { console.error('SELFTEST FAIL', e); app.exit(1); });
});

// E2E: 실제 UI로 폴더 연결 -> Cyan 선택 -> 요청 -> 진행/미리보기 -> (승인 요청 모드면) 적용 클릭. 결과는 POLY_E2E 폴더에 저장.
async function runE2E() {
  const outDir = process.env.POLY_E2E; fs.mkdirSync(outDir, { recursive: true });
  const tag = process.env.POLY_E2E_TAG || 'e2e';
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => { try { fs.writeFileSync(path.join(outDir, `${tag}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } catch (e) { log('shot failed ' + e.message); } };
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await sleep(1000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 1) console.log('RENDERER', level, msg); });
  if (process.env.POLY_E2E_QUIET) win.showInactive(); else { win.show(); win.focus(); }   // QUIET: 화면 밖(x=-4000)에서 포커스 없이 띄움(최소화·숨김 창은 캡처가 갱신되지 않음)
  const mode = process.env.POLY_E2E_MODE || '승인 요청';
  await js(`document.documentElement.dataset.theme='dark'`);
  await js(`document.getElementById('access-btn').click(); [...document.querySelectorAll('#access-menu .menu-item')].find(b => b.textContent.includes(${JSON.stringify(mode)})).click()`);
  await js(`document.getElementById('plus').click(); document.getElementById('m-folder').click()`);
  await sleep(500);
  await js(`document.getElementById('model-btn').click(); [...document.querySelectorAll('.menu-item')].find(b => b.textContent.trim().toLowerCase().startsWith('cyan')).click()`);
  await sleep(300);
  await shot('0-ready');
  const t0 = Date.now();
  await js(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(process.env.POLY_E2E_QUESTION)}; document.getElementById('composer').requestSubmit(); })()`);
  const limit = Number(process.env.POLY_E2E_TIMEOUT || 1800) * 1000; let n = 0; let done = false; let approvals_clicked = 0; let approvalShot = true;
  while (Date.now() - t0 < limit) {
    await sleep(1000); n++;
    // 인라인 승인 카드: 스크린샷을 찍은 뒤, 승인 요청 모드면 카드의 허용 버튼을 직접 누른다.
    if (approvalShot && await js(`!!document.querySelector('.appr-card:not(.done)')`)) { await sleep(1200); try { win.webContents.invalidate(); } catch { /* ignore */ } await sleep(600); await shot('1-approval'); approvalShot = false; }
    if (mode.includes('승인 요청') && !process.env.POLY_E2E_APPROVE) {
      const clicked = await js(`(() => { const b = document.querySelector('.appr-card:not(.done) .appr-allow'); if (!b) return false; b.click(); return true; })()`);
      if (clicked) approvals_clicked++;
    }
    if (n % 30 === 0 || n === 8) await shot('1-progress');
    done = await js(`document.getElementById('send').getAttribute('aria-label') === '전송' && document.querySelectorAll('.msg.assistant').length > 0`);
    if (done) break;
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  await sleep(800); await shot('2-preview');
  const text = await js(`document.querySelector('.msg.assistant:last-of-type')?.innerText || ''`);
  const hasCard = await js(`!!document.querySelector('.agent-card')`);
  let applied = null;
  if (hasCard && mode.includes('승인 요청')) {
    applied = await js(`(async () => { const b = [...document.querySelectorAll('.agent-apply:not(.agent-revert):not(.agent-discard)')].pop(); if (!b) return 'no-button'; if (b.textContent.includes('그래도')) return 'unsolved-not-applied'; b.click(); await new Promise(r => setTimeout(r, 1500)); return [...document.querySelectorAll('.agent-state')].pop()?.textContent || ''; })()`);
    await shot('3-applied');
  }
  fs.writeFileSync(path.join(outDir, `${tag}.json`), JSON.stringify({ done, secs, hasCard, applied, approvals_clicked, text }, null, 1));
  console.log('E2E DONE', tag, secs + 's', 'card=' + hasCard);
  app.quit();
}

// Developer self-test: drives the real renderer UI end to end and saves screenshots.
async function runSelfTest() {
  const outDir = process.env.POLY_SELFTEST;
  fs.mkdirSync(outDir, { recursive: true });
  const js = (code) => win.webContents.executeJavaScript(code);
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await sleep(800);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 1) console.log('RENDERER', level, msg); });
  win.show(); win.focus();
  // POLY_ONLY=think: render just the thinking indicator and capture a few frames (seconds, no model, no full suite).
  if (process.env.POLY_ONLY === 'think') {
    for (const [theme, head] of [['light', 'luma'], ['dark', 'cyan']]) {
      await js(`document.documentElement.dataset.theme='${theme}'; document.documentElement.dataset.head='${head}'; (() => { document.querySelectorAll('.msg').forEach((n) => n.remove()); document.getElementById('empty').style.display = 'none'; const m = document.createElement('div'); m.className = 'msg assistant'; m.innerHTML = '<div class="who"><span class="sw mark" data-h="${head}"></span>Polychrome Chroma</div><div class="body"></div>'; document.getElementById('messages').appendChild(m); window.__thinking.start(m, 'Amber 불러오는 중…'); })()`);
      const r = await js(`(() => { const b = document.querySelector('.msg.assistant').getBoundingClientRect(); return { x: Math.floor(b.x), y: Math.floor(b.y), width: 360, height: Math.ceil(b.height) + 6 }; })()`);
      for (let i = 0; i < 4; i++) {
        await sleep(420);
        fs.writeFileSync(path.join(outDir, `think-${theme}-${i}.png`), (await win.webContents.capturePage(r)).toPNG());
      }
    }
    console.log('THINK DONE');
    app.quit();
    return;
  }
  const shot = async (name) => { await sleep(900); fs.writeFileSync(path.join(outDir, name), (await win.webContents.capturePage()).toPNG()); };
  await js(`localStorage.setItem('poly.theme','dark')`);
  await js(`document.documentElement.dataset.theme='dark'`);
  await shot('01-dark-empty.png');
  await js(`document.documentElement.dataset.theme='light'`);
  await shot('02-light-empty.png');
  // sidebar: seeded list, drag-resize, collapse, profile popover
  await shot('s0-initial.png');
  const widthOf = () => js(`getComputedStyle(document.getElementById('app')).getPropertyValue('--sbw').trim() + '|' + Math.round(document.getElementById('sidebar').getBoundingClientRect().width)`);
  console.log('width initial', await widthOf());
  await js(`(() => { const r = document.getElementById('resizer'); const ev = (t, x) => r.dispatchEvent(new PointerEvent(t, { clientX: x, pointerId: 1, bubbles: true })); ev('pointerdown', 280); ev('pointermove', 400); ev('pointerup', 400); })()`);
  console.log('width after drag to 400', await widthOf());
  await js(`(() => { const r = document.getElementById('resizer'); const ev = (t, x) => r.dispatchEvent(new PointerEvent(t, { clientX: x, pointerId: 1, bubbles: true })); ev('pointerdown', 400); ev('pointermove', 50); ev('pointerup', 50); })()`);
  console.log('width after drag to 50 (min clamp)', await widthOf());
  await js(`document.getElementById('resizer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  console.log('width after double-click', await widthOf());
  await js(`(() => { const r = document.getElementById('resizer'); const ev = (t, x) => r.dispatchEvent(new PointerEvent(t, { clientX: x, pointerId: 1, bubbles: true })); ev('pointerdown', 280); ev('pointermove', 360); ev('pointerup', 360); })()`);
  await shot('s1-resized-360.png');
  await js(`document.getElementById('profile-btn').click()`);
  await shot('s2-profile-pop.png');
  await js(`document.getElementById('profile-btn').click()`);
  console.log('panel buttons visible (open):', await js(`[...document.querySelectorAll('#collapse,#expand')].filter(e => e.offsetParent).length`));
  await js(`(() => { const st = document.createElement('style'); st.id='tipforce'; st.textContent = '.ctx:not(.ctx-rail) .ctx-tip{display:block!important}'; document.head.appendChild(st); })()`);
  await shot('s6-ctx-tip.png');
  await js(`document.getElementById('tipforce').remove()`);
  await js(`document.getElementById('collapse').click()`);
  console.log('collapsed', await js(`document.getElementById('app').dataset.collapsed + '|expandVisible=' + !document.getElementById('expand').hidden`));
  await shot('s3-collapsed.png');
  await js(`document.getElementById('rail-profile').click()`);
  await shot('s3b-rail-pop.png');
  await js(`document.getElementById('rail-profile').click()`);
  await js(`document.getElementById('expand').click()`);
  await js(`document.getElementById('model-btn').click()`);
  console.log('menu', await js(`JSON.stringify({hidden: document.getElementById('head-picker').hidden, items: document.querySelectorAll('.menu-item').length, rect: document.getElementById('head-picker').getBoundingClientRect().toJSON(), collapsed: document.getElementById('app').dataset.collapsed})`));
  await sleep(1800);
  await shot('s5-model-menu.png');
  await js(`document.getElementById('model-btn').click()`);
  await js(`document.getElementById('search-toggle').click(); const s = document.getElementById('search'); s.value = 'unity'; s.dispatchEvent(new Event('input'))`);
  await shot('s4-search.png');
  await js(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['public class Foo { }'], 'Foo.cs')); dt.items.add(new File(['x'], 'pic.png')); document.getElementById('composer').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
  await sleep(500);
  console.log('attach chips', await js(`document.getElementById('attach-chips').innerText`));
  await js(`document.getElementById('plus').click()`);
  await shot('s7-plus-menu.png');
  await js(`document.getElementById('access-btn').click()`);
  await shot('s8-access-menu.png');
  await js(`document.getElementById('access-btn').click()`);
  await js(`document.getElementById('search-toggle').click()`);
  for (const id of ['luma']) {
    await js(`document.getElementById('model-btn').click(); [...document.querySelectorAll('.menu-item')].find(b => b.textContent.trim().toLowerCase().startsWith('${id}')).click()`);
    await js(`document.documentElement.dataset.theme='dark'`);
    await shot(`h-${id}-dark.png`);
    if (id === 'luma') { await js(`document.documentElement.dataset.theme='light'`); await shot(`h-${id}-light.png`); }
  }
  const question = process.env.POLY_QUESTION || 'Unity C#에서 점수를 올리는 AddScore(int) 메서드를 한 줄로 보여줘.';
  const head = process.env.POLY_HEAD || 'luma';
  await js(`(() => { document.getElementById('model-btn').click(); [...document.querySelectorAll('.menu-item')].find(b => b.textContent.trim().toLowerCase().startsWith('${head}')).click(); const i = document.getElementById('input'); i.value = ${JSON.stringify(question)}; document.getElementById('composer').requestSubmit(); })()`);
  await sleep(1200);
  await shot('s9-thinking.png');
  await sleep(1200);
  await shot('s9b-thinking.png');
  const t0 = Date.now();
  for (;;) {
    await sleep(1000);
    const done = await js(`document.getElementById('send').getAttribute('aria-label') === '전송' && document.querySelectorAll('.msg.assistant').length > 0 && ([...document.querySelectorAll('.msg.assistant .who')].some(w => w.title) || !!document.querySelector('.msg.assistant .err'))`);
    if (done || Date.now() - t0 > 240000) break;
  }
  await js(`document.documentElement.dataset.theme='dark'`);
  await sleep(600);
  await shot('03-dark-answer.png');
  await js(`document.documentElement.dataset.theme='light'`);
  await sleep(600);
  await shot('04-light-answer.png');
  const text = await js(`document.querySelector('.msg.assistant:last-of-type')?.innerText || ''`);
  fs.writeFileSync(path.join(outDir, 'answer.txt'), text);
  console.log('SELFTEST DONE', Math.round((Date.now() - t0) / 1000) + 's');
  app.quit();
}

app.on('before-quit', () => { cleanIncognitoOut(); try { global.__remote && global.__remote.stop(); } catch { /* 없음 */ } try { global.__emb && global.__emb.stop(); } catch { /* 없음 */ } try { global.__mcp && global.__mcp.stopAll(); } catch { /* 없음 */ } aborter?.abort(); killRouter(); stopDev(); serve.stop(); if (server) execFile('taskkill', ['/pid', String(server.proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); });
app.on('window-all-closed', () => app.quit());
