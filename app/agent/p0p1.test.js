'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summaryText } = require('./service');
const { runToolAgent } = require('./toolloop');

test('결과 문구: 문제 → 수정 → 확인, 기계적 안내 문구 없음', () => {
  const t = summaryText({ request: '적 공격이 매 프레임 들어가요', solved: true, final: 'Changed: EnemyAI 쿨다운 조건 수정', files: [], verify: '플레이 Player.Health 100→90' });
  assert.match(t, /^문제: 적 공격이 매 프레임/); assert.match(t, /수정: EnemyAI 쿨다운 조건 수정/); assert.match(t, /확인: 플레이 Player\.Health/);
  assert.doesNotMatch(t, /적용을 누르면|검사를 통과한 수정안/);
  const u = summaryText({ request: 'x', solved: false, files: [{ path: 'Assets/Scripts/A.cs', added: 1, removed: 1 }], verify: '' });
  assert.match(u, /해결을 확인하지 못했습니다/); assert.match(u, /A\.cs \(\+1 −1\)/);
});

const project = { 'Assets/Editor/BuildDemo.cs': 'class B {\n  int x = 1;\n}\n', 'Assets/Scripts/E.cs': 'class E {\n  int hp = 1;\n}\n' };
const scripted = (replies) => { let i = 0; const seen = []; const fn = async (m) => { seen.push(m[m.length - 1].content); return { text: replies[i++] || '{"final":"x"}', timings: {} }; }; fn.seen = seen; return fn; };
const P = (f, a, b) => `FILE: ${f}\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE`;

test('요청과 무관한 Editor 스크립트 수정은 거부된다', async () => {
  let checked = 0; const m = scripted([P('BuildDemo.cs', '  int x = 1;', '  int x = 2;'), P('E.cs', '  int hp = 1;', '  int hp = 2;')]);
  const r = await runToolAgent({ request: '적 체력이 이상해요', project, bridge: null, permission: 'all', check: async () => { checked++; return { verdict: 'pass' }; }, callModel: m, maxSteps: 4 });
  assert.match(m.seen[1], /Editor\/build script unrelated/);
  assert.ok(!Object.keys(r.changed).some((f) => f.includes('Editor')));
  assert.ok(Object.keys(r.changed).includes('Assets/Scripts/E.cs'));
});

test('에디터/빌드를 명시한 요청이면 Editor 스크립트도 수정 가능', async () => {
  const m = scripted([P('BuildDemo.cs', '  int x = 1;', '  int x = 2;')]);
  const r = await runToolAgent({ request: '빌드 스크립트 BuildDemo 값을 바꿔줘', project, bridge: null, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 3 });
  assert.ok(Object.keys(r.changed).some((f) => f.includes('Editor')));
});
