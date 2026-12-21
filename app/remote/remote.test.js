'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { createRemote, PRIVATE } = require('./server');
const QR = require('../renderer/qr');

test('사설 주소만 허용', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:192.168.0.5', '10.1.2.3', '172.20.0.1', 'fe80::1']) assert.ok(PRIVATE(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '::ffff:203.0.113.9']) assert.ok(!PRIVATE(ip), ip);
});

const req = (port, p, { method = 'GET', cookie, body, headers: xh = {} } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...xh, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body: b })); });
  r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
});

test('열쇠·쿠키·지시 전달·승인', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polyremote-'));
  const got = []; const appr = [];
  const R = createRemote({ port: 18996, dir, onPrompt: (p) => { got.push(p); return { ok: true }; }, onOpen: () => ({ ok: true }), onNew: () => ({ ok: true }), onApproval: (id, ok) => appr.push([id, ok]), onStop: () => {} });
  R.start(); await new Promise((r) => setTimeout(r, 100));
  try {
    const tok = fs.readFileSync(path.join(dir, 'remote-token'), 'utf8').trim();
    assert.match(tok, /^[a-f0-9]{24}$/);
    assert.strictEqual((await req(18996, '/')).code, 401);
    assert.strictEqual((await req(18996, '/?t=deadbeefdeadbeefdeadbeef')).code, 401);
    const first = await req(18996, '/?t=' + tok);
    assert.strictEqual(first.code, 302);
    const cookie = String(first.headers['set-cookie']).split(';')[0];
    assert.strictEqual((await req(18996, '/api/state')).code, 401);
    const page = await req(18996, '/', { cookie }); assert.strictEqual(page.code, 200); assert.match(page.body, /PC 에 지시하기/);
    const s = await req(18996, '/api/send', { method: 'POST', cookie, body: { text: '안녕', chatId: 'c1' } });
    assert.strictEqual(s.code, 200); assert.deepStrictEqual(got, [{ text: '안녕', chatId: 'c1', files: [], images: [] }]);
    R.forward('agent:approve', { id: 7, title: '파일 고치기' });
    const st = JSON.parse((await req(18996, '/api/state', { cookie })).body); assert.strictEqual(st.approvals[0].id, 7);
    await req(18996, '/api/approve', { method: 'POST', cookie, body: { id: 7, ok: true } });
    assert.deepStrictEqual(appr, [[7, true]]);
    assert.strictEqual(JSON.parse((await req(18996, '/api/state', { cookie })).body).approvals.length, 0);
    R.regenerate(); assert.strictEqual((await req(18996, '/api/state', { cookie })).code, 401); // 주소를 새로 만들면 옛 휴대폰은 끊긴다
  } finally { R.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// QR: 형식 정보가 표준 표와 같은지, 오류 정정이 맞는지(신드롬 0), 거꾸로 읽어 원문이 나오는지
function readBack(M) {
  const size = M.length, ver = (size - 17) / 4;
  let fmt = 0; for (let i = 0; i < 15; i++) { const [x, y] = i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i]; fmt |= (M[y][x] ? 1 : 0) << i; }
  const mask = (fmt ^ 0x5412) >>> 10 & 7;
  const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  // 기능 영역: 같은 버전의 빈 문자열 QR 과 비교하는 대신, 표준 규칙으로 직접 표시
  const F = Array.from({ length: size }, () => new Array(size).fill(false)); const f = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) F[y][x] = true; };
  for (let i = 0; i < size; i++) { f(6, i); f(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) f(cx + dx, cy + dy);
  const AL = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]][ver]; const L = AL.length - 1;
  AL.forEach((ay, i) => AL.forEach((ax, j) => { if ((i === 0 && j === 0) || (i === 0 && j === L) || (i === L && j === 0)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) f(ax + dx, ay + dy); }));
  for (let i = 0; i < 9; i++) { f(8, i); f(i, 8); } for (let i = 0; i < 8; i++) { f(size - 1 - i, 8); f(8, size - 1 - i); }
  if (ver >= 7) for (let i = 0; i < 18; i++) { f(size - 11 + (i % 3), Math.floor(i / 3)); f(Math.floor(i / 3), size - 11 + (i % 3)); }
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) { const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - v : v; if (!F[y][x]) bits.push(M[y][x] !== MASKS[mask](x, y) ? 1 : 0); } }
  const bytes = []; for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  return { fmt, mask, ver, bytes };
}
const gmul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z & 0xff; };
const EC = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const STD_M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];

test('QR 코드가 표준대로 만들어짐', () => {
  for (const text of ['http://192.168.0.12:18995/?t=0123456789abcdef01234567', 'a', 'PolyChrome 휴대폰 연결 ' + 'x'.repeat(120)]) {
    const M = QR.encode(text); const { fmt, mask, ver, bytes } = readBack(M);
    const fs15 = fmt.toString(2).padStart(15, '0'); assert.strictEqual(fs15, STD_M[mask], `형식 정보 v${ver}`);
    // 블록 다시 나누기 → 각 블록 신드롬 0
    const [ecLen, ...g] = EC[ver]; const lens = []; g.forEach(([n, k]) => { for (let i = 0; i < n; i++) lens.push(k); });
    const blocks = lens.map((k) => ({ k, d: [], e: [] })); let p = 0; const maxK = Math.max(...lens);
    for (let i = 0; i < maxK; i++) blocks.forEach((b) => { if (i < b.k) b.d.push(bytes[p++]); });
    for (let i = 0; i < ecLen; i++) blocks.forEach((b) => b.e.push(bytes[p++]));
    for (const b of blocks) { const cw = b.d.concat(b.e); let a = 1; for (let s = 0; s < ecLen; s++) { let v = 0; for (const c of cw) v = gmul(v, a) ^ c; assert.strictEqual(v, 0, `신드롬 v${ver}`); a = gmul(a, 2); } }
    const data = blocks.flatMap((b) => b.d); const bitStr = data.map((x) => x.toString(2).padStart(8, '0')).join('');
    assert.strictEqual(bitStr.slice(0, 4), '0100');
    const cb = ver < 10 ? 8 : 16; const n = parseInt(bitStr.slice(4, 4 + cb), 2); const out = [];
    for (let i = 0; i < n; i++) out.push(parseInt(bitStr.slice(4 + cb + i * 8, 12 + cb + i * 8), 2));
    assert.strictEqual(Buffer.from(out).toString('utf8'), text);
  }
});

test('휴대폰 첨부 거르기: 사진은 data:image 만, 글 파일은 글자만', () => {
  const { cleanFiles, cleanImages } = require('./server');
  const ok = 'data:image/jpeg;base64,AAAA';
  const im = cleanImages([{ name: 'a.jpg', url: ok, w: 10, h: 5 }, { url: 'http://x/y.png' }, { url: 'data:text/html;base64,AAAA' }, { url: ok }, { url: ok }, { url: ok }, { url: ok }]);
  assert.strictEqual(im.length, 4);
  assert.strictEqual(im[0].name, 'a.jpg');
  assert.strictEqual(cleanImages('x').length, 0);
  const f = cleanFiles([{ name: 'a.txt', text: 'hi' }, { name: 'b', text: 'a\u0000b' }, { name: 'c', text: 'x'.repeat(50000) }, { nope: 1 }]);
  assert.strictEqual(f.length, 2);
  assert.strictEqual(f[1].text.length, 40000);
});

test('미리 보기 프록시: 허용 목록 포트만, 읽기만, 폴더 API 와 폴더 추가 요청 전달', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polyremote-'));
  // 가짜 미리 보기 서버(PC 의 localhost)
  const site = http.createServer((q, r) => { if (q.url === '/style.css') { r.writeHead(200, { 'Content-Type': 'text/css', 'X-Frame-Options': 'DENY', 'Set-Cookie': 'a=1' }); r.end('body{color:red}'); } else { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<link rel=stylesheet href="/style.css">hi ' + q.url); } });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); const sp = site.address().port;
  const added = [];
  const R = createRemote({ port: 18997, dir, previewAllowed: (p) => p === sp, previewInfo: () => ({ url: `/pv/${sp}/` }), onDirs: (rel) => ({ rel, dirs: [{ name: 'a', rel: 'a' }], parent: null }), onAddFolder: (rel) => { added.push(rel); return { ok: true, pending: true }; } });
  R.start(); await new Promise((r) => setTimeout(r, 100));
  try {
    const tok = fs.readFileSync(path.join(dir, 'remote-token'), 'utf8').trim();
    const cookie = String((await req(18997, '/?t=' + tok)).headers['set-cookie']).split(';')[0];
    assert.strictEqual((await req(18997, `/pv/${sp}/`)).code, 401);                         // 열쇠 없이는 안 됨
    const a = await req(18997, `/pv/${sp}/x?y=1`, { cookie }); assert.strictEqual(a.code, 200); assert.match(a.body, /hi \/x\?y=1/);
    const b = await req(18997, `/pv/${sp + 1}/`, { cookie }); assert.strictEqual(b.code, 403);  // 허용 목록 밖 포트
    assert.strictEqual((await req(18997, `/pv/${sp}/`, { cookie, method: 'POST', body: {} })).code, 404); // 읽기만
    const css = await req(18997, '/style.css', { cookie, headers: { Referer: `http://x/pv/${sp}/` } });
    assert.ok(css.code === 404 || css.code === 200);
    assert.ok(!css.headers['x-frame-options'] && !css.headers['set-cookie']);
    assert.deepStrictEqual(JSON.parse((await req(18997, '/api/preview', { cookie })).body), { url: `/pv/${sp}/` });
    assert.strictEqual(JSON.parse((await req(18997, '/api/dirs?rel=a%2Fb', { cookie })).body).rel, 'a/b');
    const r = await req(18997, '/api/addfolder', { method: 'POST', cookie, body: { rel: 'Desktop/p' } });
    assert.strictEqual(r.code, 200); assert.deepStrictEqual(added, ['Desktop/p']);
  } finally { R.stop(); site.close(); }
});
