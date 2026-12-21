const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('./store');
const B = require('./backup');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'poly-store-'));
const chat = (id, n = 1, extra = {}) => ({ id, title: '대화 ' + id, messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '안녕 ' + i })), ...extra });

test('저장소: 저장하고 다시 열면 그대로, 시크릿은 저장하지 않는다', () => {
  const d = tmp(), f = path.join(d, 'chats.db');
  let s = new Store(f);
  s.save({ chats: [chat('a', 2), chat('b', 1, { folder: 'C:\\p' }), chat('t', 1, { temp: true })], projects: [{ path: 'C:\\p' }], trash: [] });
  s.close();
  s = new Store(f);
  const L = s.load();
  assert.deepStrictEqual(L.chats.map((c) => c.id), ['a', 'b']);
  assert.strictEqual(L.projects.length, 1);
  assert.strictEqual(L.chats[0].messages.length, 2);
  s.close();
});

test('저장소: 순서가 바뀌고, 빠진 대화는 지워지고, 바뀐 것만 쓴다', () => {
  const d = tmp(), s = new Store(path.join(d, 'c.db'));
  s.save({ chats: [chat('a'), chat('b'), chat('c')], projects: [], trash: [] });
  s.save({ chats: [chat('c'), chat('a', 3)], projects: [], trash: [] });
  const L = s.load();
  assert.deepStrictEqual(L.chats.map((c) => c.id), ['c', 'a']);
  assert.strictEqual(L.chats[1].messages.length, 3);
  assert.strictEqual(s.info().chats, 2);
  s.close();
});

test('저장소: 첫 실행에서 예전 chats.json 을 가져오고 원본은 한 벌 남긴다', () => {
  const d = tmp(), j = path.join(d, 'chats.json');
  fs.writeFileSync(j, JSON.stringify({ version: 2, chats: [chat('x', 2)], projects: [{ path: 'P' }], trash: [] }));
  const s = new Store(path.join(d, 'chats.db'), j);
  const L = s.load();
  assert.strictEqual(L.chats.length, 1);
  assert.strictEqual(L.projects[0].path, 'P');
  assert.ok(fs.existsSync(path.join(d, 'chats.pre-sqlite.json')));
  assert.ok(fs.existsSync(j)); // 원본은 지우지 않는다
  s.close();
  // 옛 배열 모양도 읽는다
  const d2 = tmp(), j2 = path.join(d2, 'chats.json'); fs.writeFileSync(j2, JSON.stringify([chat('y')]));
  const s2 = new Store(path.join(d2, 'chats.db'), j2); assert.strictEqual(s2.load().chats[0].id, 'y'); s2.close();
});

test('저장소: 이미 데이터가 있으면 chats.json 으로 덮어쓰지 않는다', () => {
  const d = tmp(), j = path.join(d, 'chats.json');
  const s = new Store(path.join(d, 'c.db'), j); s.save({ chats: [chat('new')], projects: [], trash: [] });
  fs.writeFileSync(j, JSON.stringify([chat('old')]));
  assert.strictEqual(s.load().chats[0].id, 'new'); s.close();
});

test('백업 파일: 잠금 없이도, 비밀번호로도 열린다. 틀린 비밀번호는 거부', () => {
  const data = { chats: [chat('a', 2)], projects: [] };
  const plain = B.pack('poly-backup', data);
  assert.deepStrictEqual(B.peek(plain), { ok: true, encrypted: false });
  assert.strictEqual(B.unpack(plain).data.chats[0].id, 'a');
  const enc = B.pack('poly-backup', data, '비밀번호 123');
  assert.strictEqual(B.peek(enc).encrypted, true);
  assert.ok(!enc.includes(Buffer.from('안녕 0')));          // 내용이 그대로 보이지 않는다
  assert.strictEqual(B.unpack(enc, '비밀번호 123').data.chats[0].messages.length, 2);
  assert.throws(() => B.unpack(enc, '틀림'), (e) => e.code === 'BAD_PASSWORD');
  assert.throws(() => B.unpack(enc), (e) => e.code === 'PASSWORD_NEEDED');
  const hurt = Buffer.from(enc); hurt[hurt.length - 3] ^= 0xff;
  assert.throws(() => B.unpack(hurt, '비밀번호 123'));       // 한 비트만 깨져도 거부
  assert.throws(() => B.unpack(Buffer.from('hello world')), /백업 파일이 아닙니다/);
});

test('가져오기 합치기: 추가·건너뜀·복사본, 지우거나 덮어쓰지 않는다', () => {
  const cur = { chats: [chat('a', 2), chat('b', 1)], projects: [{ path: 'P1' }], trash: [] };
  const inc = { chats: [chat('a', 2), chat('b', 3), chat('c', 1), chat('tmp', 1, { temp: true })], projects: [{ path: 'P1' }, { path: 'P2' }] };
  const m = B.merge(cur, inc);
  assert.strictEqual(m.added, 1); assert.strictEqual(m.skipped, 1); assert.strictEqual(m.copies, 1); assert.strictEqual(m.newProjects, 1);
  assert.strictEqual(m.chats.length, 4);
  assert.strictEqual(m.chats.find((c) => c.id === 'b').messages.length, 1);          // 원래 것 그대로
  assert.ok(m.chats.some((c) => /가져옴/.test(c.title)));
  assert.ok(!m.chats.some((c) => c.id === 'tmp'));
});

test('대화 글 검색: 한국어 낱말 중간부터, 3글자 미만, 지운 대화는 안 나옴, 색인이 비면 열 때 다시 만든다', () => {
  const d = tmp(), f = path.join(d, 'c.db');
  let s = new Store(f);
  s.save({ chats: [{ id: 'a', title: '유니티 코루틴', messages: [{ role: 'user', content: '코루틴이 뭐야? WaitForSeconds 쓰는 법' }] }, { id: 'b', title: '저녁', messages: [{ role: 'user', content: '오늘 저녁 메뉴 추천' }] }], projects: [], trash: [] });
  assert.deepStrictEqual(s.search('waitforseconds'), ['a']);
  assert.deepStrictEqual(s.search('코루틴'), ['a']);
  assert.deepStrictEqual(s.search('메뉴'), ['b']);        // 2글자는 LIKE
  assert.deepStrictEqual(s.search('없는낱말'), []);
  s.save({ chats: [{ id: 'b', title: '저녁', messages: [{ role: 'user', content: '오늘 저녁 메뉴 추천' }] }], projects: [], trash: [] });
  assert.deepStrictEqual(s.search('waitforseconds'), []);   // 지운 대화
  s.db.exec('DELETE FROM chat_fts'); s.close();
  s = new Store(f);
  assert.deepStrictEqual(s.search('저녁 메뉴'), ['b']);
  s.close();
});
