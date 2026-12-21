const test = require('node:test');
const assert = require('node:assert');
const S = require('./suggest.js');

test('추천 문구: 25개 이상이고 서로 다르다', () => {
  const all = S.ALL();
  assert.ok(all.length >= 25);
  assert.strictEqual(new Set(all).size, all.length);
});

test('추천 문구: 세 개를 일반·코딩·게임에서 하나씩, 겹치지 않게 뽑는다', () => {
  for (let i = 0; i < 200; i++) {
    const t = S.pickThree();
    assert.strictEqual(t.length, 3);
    assert.strictEqual(new Set(t).size, 3);
    assert.ok(t.some((x) => S.POOL.gen.includes(x)) && t.some((x) => S.POOL.code.includes(x)) && t.some((x) => S.POOL.game.includes(x)));
  }
});

test('추천 문구: 여러 번 열면 서로 다른 조합이 나온다', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(S.pickThree().slice().sort().join('|'));
  assert.ok(seen.size > 10);
});

test('다음 할 일: 사용자 마지막 메시지면 비어 있다', () => {
  assert.strictEqual(S.nextStep({ messages: [{ role: 'user', content: '안녕' }] }, 'prism'), '');
  assert.strictEqual(S.nextStep({ messages: [] }, 'prism'), '');
});

test('다음 할 일: 코드 블록과 헤드에 맞춰 고른다', () => {
  const m = (c, meta) => ({ messages: [{ role: 'user', content: '질문' }, { role: 'assistant', content: c, meta }] });
  const cs = S.nextStep(m('설명입니다.\n```cs\nclass A {}\n```', {}), 'cyan');
  assert.match(cs, /오브젝트|Inspector/);
  const py = S.nextStep(m('이렇게 하면 됩니다.\n```python\nprint(1)\n```', {}), 'amber');
  assert.ok(py.length > 5);
  const files = S.nextStep(m('고쳤습니다. 확인해 주세요.', { agent: { files: [{ path: 'a.js' }] } }), 'amber');
  assert.match(files, /바꾼|바꿨|코드/);
});

test('다음 할 일: 모델이 준 글은 한글 위주 한 줄만 받는다', () => {
  assert.strictEqual(S.cleanModelLine('이 코드를 한 줄씩 설명해줘'), '이 코드를 한 줄씩 설명해줘');
  assert.strictEqual(S.cleanModelLine('1. "더 쉽게 다시 설명해줘"\n둘째 줄'), '더 쉽게 다시 설명해줘');
  assert.strictEqual(S.cleanModelLine('Sure, here is a suggestion for you'), '');
  assert.strictEqual(S.cleanModelLine('네'), '');
  assert.strictEqual(S.cleanModelLine('가'.repeat(60)), '');
});
