'use strict';
// 12-07 휴대폰 원격 연결. 같은 와이파이(사설 주소)에서만, 비밀 열쇠(토큰)가 맞을 때만 연다. 기본은 꺼짐.
//  휴대폰 화면(phone.html)이 지시를 보내면 PC 앱의 대화로 그대로 들어가고, 답은 실시간(SSE)으로 휴대폰에 흘려 보낸다.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const PRIVATE = (ip) => { ip = String(ip || '').replace(/^::ffff:/, ''); return ip === '127.0.0.1' || ip === '::1' || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^169\.254\./.test(ip) || /^f[cd]/i.test(ip) || /^fe80:/i.test(ip); };

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' || a.internal || !PRIVATE(a.address) || /^169\.254\./.test(a.address)) continue;
    const virt = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Tailscale|ZeroTier|Docker/i.test(name);
    out.push({ name, address: a.address, score: (virt ? 0 : 2) + (/Wi-?Fi|무선|WLAN/i.test(name) ? 1 : 0) });
  }
  return out.sort((a, b) => b.score - a.score);
}

// 휴대폰이 보낸 첨부를 거른다: 사진은 data:image 만(3MB 이하, 4장), 글 파일은 글자만(5개, 파일당 4만 자)
const cleanFiles = (a) => (Array.isArray(a) ? a : []).slice(0, 5).filter((f) => f && typeof f.text === 'string' && !f.text.includes('\u0000')).map((f) => ({ name: String(f.name || '파일').slice(0, 80), text: f.text.slice(0, 40000) }));
const cleanImages = (a) => (Array.isArray(a) ? a : []).filter((i) => i && typeof i.url === 'string' && i.url.length < 3 * 1024 * 1024 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(i.url)).slice(0, 4).map((i) => ({ name: String(i.name || '휴대폰 사진').slice(0, 80), url: i.url, w: Number(i.w) || 0, h: Number(i.h) || 0 }));

function createRemote({ port = 18995, dir, log = () => {}, onPrompt, onOpen, onNew, onApproval, onStop, onDirs, onAddFolder, previewInfo, previewAllowed }) {
  let server = null, token = null, snapshot = { chats: [], current: null, running: false };
  const clients = new Set(); const pendingApprovals = new Map(); // id -> 요청(휴대폰에 다시 보여 주려고)
  const page = () => fs.readFileSync(path.join(__dirname, 'phone.html'), 'utf8');
  const sameToken = (t) => { if (!token || typeof t !== 'string' || t.length !== token.length) return false; return crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token)); };
  const cookieTok = (req) => { const m = /(?:^|;\s*)pt=([a-f0-9]+)/.exec(req.headers.cookie || ''); return m ? m[1] : null; };
  const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  const readBody = (req, limit = 64 * 1024) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > limit) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } }); });
  function emit(ev, data) { const line = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) { try { c.write(line); } catch { /* 끊김 */ } } }

  // 미리 보기 프록시: PC 앱이 미리 보기로 연 localhost 포트만 통과(허용 목록). 읽기(GET·HEAD)만, 쿠키·인증 헤더는 넘기지 않는다.
  function proxyPreview(req, res, portNum, pth) {
    if (!previewAllowed || !previewAllowed(portNum)) { send(res, 403, { error: '미리 보기로 열린 주소가 아닙니다' }); return; }
    const headers = { accept: req.headers.accept || '*/*', 'accept-language': req.headers['accept-language'] || '', host: `127.0.0.1:${portNum}` };
    if (req.headers.range) headers.range = req.headers.range;
    const pr = http.request({ host: '127.0.0.1', port: portNum, path: pth, method: req.method, headers, timeout: 15000 }, (r) => {
      const h = { ...r.headers }; delete h['x-frame-options']; delete h['set-cookie']; delete h['content-security-policy']; h['cache-control'] = 'no-store'; h['x-content-type-options'] = 'nosniff';
      res.writeHead(r.statusCode || 502, h); r.pipe(res);
    });
    pr.on('timeout', () => pr.destroy(new Error('timeout')));
    pr.on('error', () => { try { if (!res.headersSent) send(res, 502, { error: '미리 보기 서버에 연결하지 못했습니다' }); else res.end(); } catch { /* 이미 끊김 */ } });
    pr.end();
  }

  async function handle(req, res) {
    if (!PRIVATE(req.socket.remoteAddress)) { send(res, 403, { error: 'same network only' }); return; }
    const u = new URL(req.url, 'http://x');
    const qt = u.searchParams.get('t');
    if (u.pathname === '/' && qt && sameToken(qt)) { // 처음 들어올 때만 주소에 열쇠. 쿠키로 바꾸고 주소에서 지운다
      send(res, 302, '', 'text/plain', { Location: '/', 'Set-Cookie': `pt=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` }); return;
    }
    if (!sameToken(cookieTok(req))) { send(res, 401, '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:16px system-ui;padding:32px;color:#444">PC 앱의 휴대폰 연결 화면에 있는 QR 코드로 다시 들어와 주세요.</body>', 'text/html; charset=utf-8'); return; }
    if (req.method === 'GET' && u.pathname === '/') { send(res, 200, page(), 'text/html; charset=utf-8', { 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'" }); return; }
    if (req.method === 'GET' && u.pathname === '/api/state') { send(res, 200, { ...snapshot, approvals: [...pendingApprovals.values()] }); return; }
    if (req.method === 'GET' && u.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': hi\n\n'); clients.add(res); const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch { /* 끊김 */ } }, 20000);
      req.on('close', () => { clearInterval(ka); clients.delete(res); }); return;
    }
    // 12-07 폴더 고르기(이름만 보여 줌, 홈 폴더 안으로 제한은 onDirs 가 지킨다)와 미리 보기
    if (req.method === 'GET' && u.pathname === '/api/dirs') { send(res, 200, (onDirs && onDirs(u.searchParams.get('rel') || '')) || { error: '지원하지 않습니다' }); return; }
    if (req.method === 'GET' && u.pathname === '/api/preview') { send(res, 200, (previewInfo && previewInfo()) || { none: true }); return; }
    const pv = /^\/pv\/(\d{2,5})(\/.*)?$/.exec(u.pathname);
    const ref = !pv && !/^\/(api|pv)(\/|$)/.test(u.pathname) && /\/pv\/(\d{2,5})\//.exec(req.headers.referer || '');
    if ((pv || ref) && (req.method === 'GET' || req.method === 'HEAD')) { proxyPreview(req, res, Number((pv || ref)[1]), pv ? (pv[2] || '/') + u.search : u.pathname + u.search); return; }
    if (req.method === 'POST') {
      const b = await readBody(req, u.pathname === '/api/send' ? 9 * 1024 * 1024 : 64 * 1024);
      if (u.pathname === '/api/send') { const text = String(b.text || '').slice(0, 8000).trim(); const files = cleanFiles(b.files), images = cleanImages(b.images); if (!text && !images.length) { send(res, 400, { error: '빈 메시지' }); return; } const r = await onPrompt({ text, chatId: b.chatId ? String(b.chatId) : null, files, images }); send(res, r && r.error ? 409 : 200, r || { ok: true }); return; }
      if (u.pathname === '/api/open') { const r = await onOpen(String(b.chatId || '')); send(res, 200, r || { ok: true }); return; }
      if (u.pathname === '/api/new') { const r = await onNew({ projectId: typeof b.projectId === 'string' ? b.projectId.slice(0, 20) : undefined }); send(res, 200, r || { ok: true }); return; }
      if (u.pathname === '/api/approve') { const id = Number(b.id); pendingApprovals.delete(id); onApproval(id, b.ok === true); emit('approval-done', { id }); send(res, 200, { ok: true }); return; }
      if (u.pathname === '/api/addfolder') { const r = onAddFolder ? await onAddFolder(String(b.rel || '').slice(0, 400)) : null; send(res, r && r.error ? 409 : 200, r || { error: '지원하지 않습니다' }); return; }
      if (u.pathname === '/api/stop') { onStop(); send(res, 200, { ok: true }); return; }
    }
    send(res, 404, { error: 'not found' });
  }

  function start() {
    if (server) return info();
    token = loadToken() || newToken();
    server = http.createServer((req, res) => { handle(req, res).catch((e) => { try { send(res, 500, { error: e.message }); } catch { /* 이미 보냄 */ } }); });
    server.on('error', (e) => { log(`remote server error: ${e.message}`); });
    server.listen(port, '0.0.0.0'); log(`remote on :${port}`);
    return info();
  }
  function stop() { if (!server) return; for (const c of clients) { try { c.end(); } catch { /* 끊김 */ } } clients.clear(); server.close(); server = null; log('remote off'); }
  function tokFile() { return path.join(dir, 'remote-token'); }
  function loadToken() { try { const t = fs.readFileSync(tokFile(), 'utf8').trim(); return /^[a-f0-9]{24}$/.test(t) ? t : null; } catch { return null; } }
  function newToken() { token = crypto.randomBytes(12).toString('hex'); try { fs.writeFileSync(tokFile(), token, 'utf8'); } catch { /* 저장 못 함 */ } for (const c of clients) { try { c.end(); } catch { /* 끊김 */ } } clients.clear(); return token; }
  function info() { const addrs = lanAddresses(); return { on: !!server, port, addresses: addrs, url: server && addrs[0] ? `http://${addrs[0].address}:${port}/?t=${token}` : null, clients: clients.size }; }
  // PC 앱에서 일어난 일을 휴대폰으로
  function forward(ch, data) {
    if (!server) return;
    if (ch === 'agent:approve') { pendingApprovals.set(Number(data.id), { id: data.id, title: data.title, why: data.why, detail: data.detail, risky: data.risky }); emit('approval', pendingApprovals.get(Number(data.id))); return; }
    if (['delta', 'status', 'route', 'agent:step', 'reset'].includes(ch)) emit(ch, data);
  }
  function setSnapshot(s) { snapshot = s || snapshot; if (server) emit('snapshot', snapshot); }
  function approvalDone(id) { if (pendingApprovals.delete(Number(id))) emit('approval-done', { id }); }
  return { start, stop, info, forward, setSnapshot, approvalDone, regenerate: () => { newToken(); return info(); } };
}

module.exports = { createRemote, lanAddresses, PRIVATE, cleanFiles, cleanImages };
