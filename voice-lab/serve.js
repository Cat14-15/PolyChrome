'use strict';
// 12-07 미리 보기용 내장 서버: 폴더 하나를 http://127.0.0.1:<빈 포트>/ 로 띄운다(이 컴퓨터 안에서만, 바깥 연결 없음).
//   start(dir)          -> { url, dir }   같은 폴더면 띄운 것을 다시 쓴다. 다른 폴더면 앞 것을 닫고 새로 띄운다
//   webRoot(folder)     -> index.html 이 있는 폴더(프로젝트 자체, dist·build·public·docs, Unity WebGL 빌드 등). 없으면 null
//   sample(dir)         -> 시험용 페이지를 dir 에 만들고 그 폴더
//   devCommand(folder)  -> package.json 에 dev/start 스크립트가 있고 node_modules 가 있으면 'npm run dev' 같은 명령, 아니면 null
//   wantsServe(text)    -> "로컬 서버 띄워 줘", "미리 보기에 열어 줘" 같은 요청인지
const fs = require('fs');
const path = require('path');
const http = require('http');

const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.woff': 'font/woff', '.woff2': 'font/woff2', '.data': 'application/octet-stream' };

let cur = null; // { dir, server, url, overlay }
// overlay(absPath) -> 문자열이면 디스크 대신 그것을 보낸다(에이전트가 아직 적용하지 않은 수정 미리 보기)

function inside(root, rel) {
  const f = path.resolve(root, '.' + path.sep + rel);
  return f === root || f.startsWith(root + path.sep) ? f : null;
}

function handler(root) {
  return (req, res) => {
    const ov = cur && cur.overlay;
    let rel = '/';
    try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
    let f = inside(root, rel);
    if (!f) { res.writeHead(403); return res.end('403'); }
    try {
      const ovFile = (abs) => { const t = ov ? ov(abs) : null; return typeof t === 'string' ? t : null; };
      { const t = ovFile(f) ?? (rel.endsWith('/') || !path.extname(f) ? ovFile(path.join(f, 'index.html')) : null);
        if (t != null) { const name = ovFile(f) != null ? f : path.join(f, 'index.html'); res.writeHead(200, { 'Content-Type': MIME[path.extname(name).toLowerCase()] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(t); } }
      let st = fs.statSync(f);
      if (st.isDirectory()) {
        const idx = path.join(f, 'index.html');
        if (fs.existsSync(idx)) { f = idx; st = fs.statSync(f); }
        else {
          const items = fs.readdirSync(f, { withFileTypes: true }).filter((d) => !d.name.startsWith('.')).slice(0, 500);
          const base = rel.endsWith('/') ? rel : rel + '/';
          const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(`<!doctype html><meta charset="utf-8"><title>${esc(base)}</title><style>body{font:14px system-ui,sans-serif;padding:16px}a{display:block;padding:3px 0}</style><h3>${esc(base)}</h3>` + items.map((d) => `<a href="${esc(base + encodeURIComponent(d.name) + (d.isDirectory() ? '/' : ''))}">${esc(d.name)}${d.isDirectory() ? '/' : ''}</a>`).join(''));
        }
      }
      // Unity WebGL 빌드의 .gz/.br 파일: 압축 형식을 알려 준다
      const headers = { 'Content-Type': MIME[path.extname(f.replace(/\.(gz|br)$/, '')).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' };
      if (f.endsWith('.gz')) headers['Content-Encoding'] = 'gzip'; else if (f.endsWith('.br')) headers['Content-Encoding'] = 'br';
      res.writeHead(200, headers);
      fs.createReadStream(f).pipe(res);
    } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('없는 파일입니다'); }
  };
}

function stop() { if (cur) { try { cur.server.close(); } catch { /* 이미 닫힘 */ } cur = null; } }

function start(dir, { overlay = null } = {}) {
  const root = path.resolve(dir);
  if (cur && cur.dir === root) { cur.overlay = overlay; return Promise.resolve({ url: cur.url, dir: root, reused: true }); }
  stop();
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler(root));
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { cur = { dir: root, server, overlay, url: `http://127.0.0.1:${server.address().port}/` }; resolve({ url: cur.url, dir: root, reused: false }); });
  });
}

const SKIP = new Set(['node_modules', '.git', 'Library', 'Temp', 'obj', 'Logs', 'Packages', 'ProjectSettings', 'UserSettings']);
function webRoot(folder, staged = []) { // staged: 아직 디스크에 없는 새 파일(상대 경로)
  if (!folder || !fs.existsSync(folder)) return null;
  if (fs.existsSync(path.join(folder, 'index.html')) || staged.includes('index.html')) return folder;
  { const s = staged.find((f) => /(^|\/)index\.html$/.test(f)); if (s) return path.join(folder, path.dirname(s)); }
  for (const d of ['dist', 'build', 'public', 'docs', 'out', 'www', 'site', 'Build', 'Builds', 'WebGL']) {
    const p = path.join(folder, d); if (fs.existsSync(path.join(p, 'index.html'))) return p;
  }
  // 얕게(3단계) 찾기: Unity WebGL 빌드 폴더 등
  const q = [[folder, 0]];
  while (q.length) {
    const [dir, depth] = q.shift(); let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of list) {
      if (!e.isDirectory() || SKIP.has(e.name) || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (fs.existsSync(path.join(p, 'index.html'))) return p;
      if (depth < 2) q.push([p, depth + 1]);
    }
  }
  return null;
}

function sample(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>시험 페이지</title>
<style>body{font-family:system-ui,'Malgun Gothic',sans-serif;margin:0;padding:28px;background:#f6f7fb;color:#18181b}h1{font-size:22px;margin:0 0 8px}p{color:#52525b;line-height:1.6;margin:0 0 6px}p.s{font-size:13px;color:#71717a;margin-bottom:16px}button{font:inherit;padding:8px 14px;border-radius:10px;border:1px solid #d4d4d8;background:#fff;cursor:pointer}code{background:#ececf1;padding:2px 6px;border-radius:6px}</style></head>
<body><h1>미리 보기 시험 페이지</h1>
<button id="b">눌러서 확인</button> <span>누른 횟수 <b id="n">0</b></span>
<script>let n=0;document.getElementById('b').onclick=()=>{document.getElementById('n').textContent=++n;};</script></body></html>
`);
  return dir;
}

function devCommand(folder) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
    if (!fs.existsSync(path.join(folder, 'node_modules'))) return null;
    const s = pkg.scripts || {};
    return s.dev ? 'npm run dev' : s.start ? 'npm start' : s.serve ? 'npm run serve' : s.preview ? 'npm run preview' : null;
  } catch { return null; }
}

// 띄우기 요청: (서버·로컬호스트·미리 보기) + (띄워·열어·켜·실행·돌려·보여)
function wantsServe(text) {
  const t = String(text || '');
  if (t.length > 160) return false;
  return /(로컬\s*호스트|localhost|로컬\s*서버|서버|미리\s*보기|미리보기|프리뷰|preview)/i.test(t) && /(띄워|띄우|띄어|뛰워|뛰어|뒤어|열어|켜\s*(줘|봐|라)|켜줘|실행해|돌려|보여\s*(줘|봐))/.test(t);
}

module.exports = { start, stop, webRoot, sample, devCommand, wantsServe, current: () => (cur ? { url: cur.url, dir: cur.dir } : null) };
