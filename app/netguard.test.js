'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { create, isLocalHost, isLocalUrl } = require('./netguard');

test('local host and url rules', () => {
  for (const h of [undefined, '', 'localhost', '127.0.0.1', '127.5.5.5', '::1', '[::1]', '::ffff:127.0.0.1', 'a.localhost']) assert.ok(isLocalHost(h), String(h));
  for (const h of ['example.com', '8.8.8.8', '192.168.0.10', '10.0.0.1', '::ffff:8.8.8.8', 'localhost.evil.com']) assert.ok(!isLocalHost(h), h);
  assert.ok(isLocalUrl('file:///C:/x/index.html'));
  assert.ok(isLocalUrl('http://127.0.0.1:18990/completion'));
  assert.ok(isLocalUrl('devtools://devtools/bundled/x.html'));
  assert.ok(!isLocalUrl('https://fonts.googleapis.com/css'));
  assert.ok(!isLocalUrl('https://redirector.gvt1.com/edgedl/chrome/dict/ko-kr-3-0.bdic'));
  assert.ok(!isLocalUrl('ftp://example.com/'));
});

test('closed mode blocks outside connections and dns, keeps localhost working, records attempts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-'));
  const g = create({ file: path.join(dir, 'net.json'), logFile: path.join(dir, 'log.jsonl') });
  g.install();
  assert.strictEqual(g.mode(), 'closed');
  // 바깥 IP 로 직접 연결 -> 막힘
  const e1 = await new Promise((res) => { const s = require('net').connect(443, '8.8.8.8'); s.on('error', res); s.on('connect', () => { s.destroy(); res(null); }); });
  assert.ok(e1 && e1.code === 'EPOLYBLOCKED');
  // 이름으로 -> dns 에서 막힘
  const e2 = await require('dns').promises.lookup('example.com').then(() => null, (e) => e);
  assert.ok(e2 && e2.code === 'EPOLYBLOCKED');
  const e3 = await fetch('https://example.com/').then(() => null, (e) => e);
  assert.ok(e3, 'fetch to outside must fail');
  // 이 컴퓨터 안 -> 됨
  const srv = http.createServer((q, r) => r.end('ok')); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const body = await fetch(`http://127.0.0.1:${srv.address().port}/`).then((r) => r.text()); srv.close();
  assert.strictEqual(body, 'ok');
  const st = g.status();
  assert.ok(st.blocked >= 3, JSON.stringify(st));
  assert.strictEqual(st.external, 0);
  assert.ok(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').includes('blocked'));
  // 모드 저장
  g.setMode('open'); assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'net.json'), 'utf8')).mode, 'open');
  assert.ok(g.allow('main', 'example.com:443', false)); assert.strictEqual(g.status().external, 1);
  g.setMode('closed');
  assert.throws(() => g.setMode('weird'));
});
