'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Bridge, summarizePlay } = require('./bridge');

function fakeUnity(handler) {
  return new Promise((resolve) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcbr_')); const calls = [];
    const srv = http.createServer((req, res) => {
      let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
        if (req.headers['x-polychrome-token'] !== 'tok') { res.statusCode = 401; return res.end('{"ok":false,"error":"bad token"}'); }
        const { tool, args } = JSON.parse(b); calls.push(tool); const out = handler(tool, args, calls);
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(out));
      });
    }).listen(0, '127.0.0.1', () => {
      const d = path.join(root, 'Library', 'PolychromeBridge'); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'port.txt'), String(srv.address().port)); fs.writeFileSync(path.join(d, 'token.txt'), 'tok');
      resolve({ root, calls, close: () => srv.close() });
    });
  });
}

test('call: 토큰 헤더, 도구 오류는 재시도 없이 즉시 예외', async () => {
  const u = await fakeUnity((t) => (t === 'ping' ? { ok: true, result: { compiling: false } } : { ok: false, error: 'object not found: X' }));
  const b = new Bridge(u.root);
  assert.equal((await b.ping()).compiling, false);
  await assert.rejects(() => b.call('object.inspect', { path: 'X' }), /object not found/);
  assert.equal(u.calls.filter((c) => c === 'object.inspect').length, 1);
  u.close();
});

test('codeApply: 컴파일 중이면 기다렸다가 상태가 done 이 되면 오류 목록을 돌려준다', async () => {
  let polls = 0;
  const u = await fakeUnity((t) => {
    if (t === 'ping') return { ok: true, result: { compiling: false } };
    if (t === 'code.apply') return { ok: true, result: { id: 'j1', state: 'writing' } };
    if (t === 'code.status') return { ok: true, result: { id: 'j1', state: ++polls < 2 ? 'compiling' : 'done', ok: false, errors: [{ file: 'A.cs', line: 3, message: 'CS1002' }], backup: 'b' } };
  });
  const r = await new Bridge(u.root).codeApply({ 'Assets/A.cs': 'x' });
  assert.equal(r.ok, false); assert.equal(r.errors[0].file, 'A.cs'); assert.ok(polls >= 2);
  u.close();
});

test('연결 불가(포트 파일 없음)는 available() 이 false', () => {
  assert.equal(new Bridge(fs.mkdtempSync(path.join(os.tmpdir(), 'pcnone_'))).available(), false);
});

test('summarizePlay: 값 변화와 오류 요약', () => {
  const s = summarizePlay({ samples: [{ t: 0, values: { 'Player.Health.Current': 100 } }, { t: 4, values: { 'Player.Health.Current': 80 } }], errors: ['NullReferenceException'] });
  assert.match(s, /100 → 80/); assert.match(s, /NullReferenceException/);
});
