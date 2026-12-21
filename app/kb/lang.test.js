const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { guessLang } = require('./lang');

test('언어 짐작: 질문 안의 확실한 낱말로 하나를 고른다', () => {
  assert.strictEqual(guessLang('Python asyncio gather').cat, '개발/Python');
  assert.strictEqual(guessLang('Rust 소유권이 뭐야').cat, '개발/Rust');
  assert.strictEqual(guessLang('std::vector push_back').cat, '개발/C++');
  assert.strictEqual(guessLang('SQLite JOIN syntax').cat, '개발/SQL');
  assert.strictEqual(guessLang('fetch API 로 JSON 보내기').cat, '개발/웹');
});
test('언어 짐작: 단서가 없거나 헷갈리면 null (일반 영어 낱말은 단서가 아님)', () => {
  for (const q of ['오늘 점심 뭐 먹지', 'go to the store', 'swift reply please', 'async await 사용법']) assert.strictEqual(guessLang(q), null, q);
  assert.strictEqual(guessLang('Python 과 Rust 의 차이'), null);      // 견주는 질문은 좁히지 않는다
  assert.strictEqual(guessLang('Python 이랑 Rust 같이 쓰는 법'), null); // 두 언어가 섞임
});
test('언어 짐작: 짧은 이어 말하기는 앞 말을, 아니면 프로젝트 폴더를 본다', () => {
  assert.deepStrictEqual(guessLang('그거 비동기로 바꿔줘', { prevText: '파이썬 requests 쓰는 법' }), { cat: '개발/Python', via: 'previous' });
  assert.strictEqual(guessLang('완전히 새로운 긴 질문입니다 '.repeat(5), { prevText: '파이썬' }), null);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'poly-lang-')); fs.writeFileSync(path.join(d, 'Cargo.toml'), '');
  assert.deepStrictEqual(guessLang('에러 처리 어떻게 해', { folder: d }), { cat: '개발/Rust', via: 'folder' });
  assert.strictEqual(guessLang('에러 처리 어떻게 해', { folder: path.join(d, '없는폴더') }), null);
});

test('언어 짐작: 한 언어 안의 "차이" 질문과 대문자 Go + 조사·버전은 Go 로 읽고, 영어 문장의 Go 는 아니다', () => {
  assert.strictEqual(guessLang('Rust 에서 String 과 &str 의 차이는?').cat, '개발/Rust');
  assert.strictEqual(guessLang('Go 에서 defer 는 언제 실행돼?').cat, '개발/Go');
  assert.strictEqual(guessLang('Go 1.22 에서 for 루프 변수 동작이 어떻게 바뀌었어?').cat, '개발/Go');
  assert.strictEqual(guessLang('Go to the store please'), null);
  assert.strictEqual(guessLang('Rust와 Go 비교'), null);
});

test('붙이기: prefer 분류에서 못 찾으면 전체로 다시 찾고, preferOnly 면 다른 언어로 번지지 않는다', () => {
  const { buildContext } = require('./attach');
  const calls = [];
  const hit = { pack: 'p', id: 1, doc: 'd', heading: 'asyncio gather', title: 'asyncio', packName: 'P', score: -5 };
  const store = {
    search: (q, o) => { calls.push(o.categories.join(',')); return o.categories[0] === '개발/Python' ? [] : [hit]; },
    read: () => ({ text: 'asyncio gather runs awaitables concurrently' }),
  };
  const q = 'asyncio gather 쓰는 법';
  const r1 = buildContext(store, q, { head: 'amber', extra: ['asyncio', 'gather'], prefer: '개발/Python' });
  assert.ok(r1.text && calls.length >= 2, '못 찾으면 전체로 다시 찾는다');
  calls.length = 0;
  const r2 = buildContext(store, q, { head: 'amber', extra: ['asyncio', 'gather'], prefer: '개발/Python', preferOnly: true });
  assert.strictEqual(r2.text, ''); assert.strictEqual(calls.length, 1);
});
