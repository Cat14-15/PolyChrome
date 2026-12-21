'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const serve = require('./serve');

test('띄우기 요청 알아보기', () => {
  for (const t of ['미리보기에 로컬 호스트 주소 아무거나 하나 띄워줘봐', '야 로컬 호스트 주소 하나 만들어서 뛰어봐', '로컬 서버 켜줘', 'localhost 열어 줘', '미리 보기에 열어줘']) assert.ok(serve.wantsServe(t), t);
  for (const t of ['적이 플레이어 옆에서 안 죽어', '서버가 뭐야?', '미리보기 기능 설명해줘', '점프 높이 바꿔줘']) assert.ok(!serve.wantsServe(t), t);
});

test('내장 서버: index.html 찾기·보내기·폴더 밖 막기', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-'));
  fs.mkdirSync(path.join(dir, 'dist')); fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<h1>ok</h1>');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'no');
  const root = serve.webRoot(dir); assert.strictEqual(root, path.join(dir, 'dist'));
  const r = await serve.start(root);
  assert.match(r.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.strictEqual(await (await fetch(r.url)).text(), '<h1>ok</h1>');
  assert.notStrictEqual((await fetch(r.url + '..%2Fsecret.txt')).status, 200);
  assert.strictEqual((await serve.start(root)).reused, true);
  serve.stop();
  assert.strictEqual(serve.webRoot(path.join(dir, 'nope')), null);
  const s = serve.sample(path.join(dir, 'sample')); assert.ok(fs.existsSync(path.join(s, 'index.html')));
});
