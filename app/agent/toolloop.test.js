'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runToolAgent, parseAction, extractJson } = require('./toolloop');

const project = { 'Assets/Scripts/Enemy.cs': 'class Enemy {\n  int hp = 10;\n}\n', 'Assets/Scripts/Player.cs': 'class Player { }\n' };
const scripted = (replies) => { let i = 0; const seen = []; const fn = async (msgs) => { seen.push(msgs[msgs.length - 1].content); return { text: replies[i++] || '{"final":"done"}', timings: {} }; }; fn.seen = seen; return fn; };
const fakeBridge = () => { const calls = []; return { calls, call: async (t, a) => { calls.push([t, a]); if (t === 'scene.tree') return { scene: 'S', roots: [{ path: 'Player', tag: 'Untagged', layer: 0, active: true, components: ['Transform'] }] }; if (t === 'object.set') return { changes: [{ what: 'tag', from: 'Untagged', to: 'Player' }], saved: true }; return {}; }, codeApply: async (f) => { calls.push(['code.apply', Object.keys(f)]); return { ok: true, errors: [] }; }, playRun: async () => ({ samples: [{ t: 0, values: { 'A.B.C': 1 } }, { t: 1, values: { 'A.B.C': 2 } }], errors: [] }) }; };
const PATCH = 'FILE: Enemy.cs\n<<<<<<< SEARCH\n  int hp = 10;\n=======\n  int hp = 20;\n>>>>>>> REPLACE';

test('parseAction: 도구/패치/final/무효', () => {
  assert.equal(parseAction('```json\n{"tool":"scene.tree","args":{}}\n```').kind, 'tool');
  assert.equal(parseAction(PATCH).kind, 'patch');
  assert.equal(parseAction('{"final":"ok"}').kind, 'final');
  assert.equal(parseAction('그냥 설명').kind, 'invalid');
  assert.deepEqual(extractJson('앞 {"a":{"b":"}"}} 뒤'), { a: { b: '}' } });
});

test('delegate: 씬 도구 -> object.set -> final, 해결로 판정', async () => {
  const b = fakeBridge();
  const r = await runToolAgent({ request: 'enemy cannot find player', project, bridge: b, permission: 'delegate', check: async () => ({ verdict: 'pass' }),
    callModel: scripted(['{"tool":"scene.tree","args":{}}', '{"tool":"object.set","args":{"path":"Player","tag":"Player"}}', '{"final":"tag fixed"}']) });
  assert.deepEqual(b.calls.map((c) => c[0]), ['scene.tree', 'object.set']);
  assert.equal(r.solved, true); assert.equal(r.final, 'tag fixed');
});

test('ask: Unity 조작은 승인 없으면 실행하지 않는다 / 승인하면 실행', async () => {
  let b = fakeBridge();
  let m = scripted(['{"tool":"object.set","args":{"path":"Player","tag":"Player"}}', '{"final":"x"}']);
  let r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'ask', check: async () => ({ verdict: 'pass' }), callModel: m });
  assert.equal(b.calls.length, 0); assert.match(m.seen[1], /Not allowed/); assert.equal(r.solved, false);
  b = fakeBridge();
  r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'ask', approve: async () => true, check: async () => ({ verdict: 'pass' }), callModel: scripted(['{"tool":"object.set","args":{"path":"Player","tag":"Player"}}', '{"final":"x"}']) });
  assert.equal(b.calls.length, 1);
});

test('코드 수정: 검사 실패는 적용 안 됨, 통과하면 code.apply, ask 모드는 pending 으로 멈춘다', async () => {
  let b = fakeBridge(); let n = 0;
  let r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => (n++ === 0 ? { verdict: 'initial_broken', diag: 'CS1002 [Enemy.cs:3]' } : { verdict: 'pass' }), callModel: scripted([PATCH, PATCH, '{"final":"ok"}']) });
  assert.equal(b.calls.filter((c) => c[0] === 'code.apply').length, 1);
  assert.equal(r.solved, true); assert.match(r.changed['Assets/Scripts/Enemy.cs'], /hp = 20/);
  b = fakeBridge();
  r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'ask', check: async () => ({ verdict: 'pass' }), callModel: scripted([PATCH, '{"final":"ok"}']) });
  assert.equal(b.calls.filter((c) => c[0] === 'code.apply').length, 0);
  assert.ok(r.pending && r.pending['Assets/Scripts/Enemy.cs']); assert.equal(r.solved, false);
});

test('Unity 없이(bridge 없음): 도구는 쓸 수 없다고 알리고 패치는 컴파일 검사만으로 수용', async () => {
  const m = scripted(['{"tool":"scene.tree","args":{}}', PATCH, '{"final":"ok"}']);
  const r = await runToolAgent({ request: 'r', project, bridge: null, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m });
  assert.match(m.seen[1], /not connected/); assert.equal(r.solved, true);
});

test('같은 도구를 같은 인자로 반복하면 거절', async () => {
  const b = fakeBridge(); const m = scripted(['{"tool":"scene.tree","args":{}}', '{"tool":"scene.tree","args":{}}', '{"final":"x"}']);
  await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m });
  assert.equal(b.calls.length, 1); assert.match(m.seen[2], /already called/);
});

test('수정 뒤 같은 play.run 관찰이 반복되면 루프가 직접 final 을 만든다', async () => {
  const b = fakeBridge(); const play = '{"tool":"play.run","args":{"seconds":3,"watch":[{"path":"A","component":"B","member":"C"}]}}';
  const r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: scripted([PATCH, play, play, play, play]) });
  assert.equal(b.calls.filter((c) => c[0] === 'play.run').length, 0); // fakeBridge.playRun 은 call 이 아니라 별도 메서드
  assert.ok(r.final && /Verified by play run/.test(r.final)); assert.equal(r.solved, true);
  assert.ok(r.trace.filter((e) => e.type === 'step').length <= 4);
  assert.ok(r.trace.some((e) => e.type === 'final' && e.auto));
});

test('실패한 도구 호출을 같은 인자로 반복하면 이유와 함께 거절', async () => {
  const b = fakeBridge(); const orig = b.call; b.call = async (t, a) => { if (t === 'object.set') throw new Error('object not found: Nope'); return orig(t, a); };
  const set = '{"tool":"object.set","args":{"path":"Nope","tag":"Player"}}'; const m = scripted([set, set, '{"final":"x"}']);
  await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m });
  assert.match(m.seen[1], /Do not repeat/); assert.match(m.seen[2], /already failed/);
});

test('parseAction: 도구 이름만/설명 속 중괄호가 있어도 도구 호출로 읽는다(v4)', () => {
  const { parseAction } = require('./toolloop');
  assert.deepStrictEqual(parseAction('play.run {"seconds":5}'), { kind: 'tool', tool: 'play.run', args: { seconds: 5 } });
  assert.deepStrictEqual(parseAction('console.read'), { kind: 'tool', tool: 'console.read', args: {} });
  assert.strictEqual(parseAction('void Start() { x } then {"tool":"scene.tree","args":{}}').tool, 'scene.tree');
  assert.strictEqual(parseAction('그냥 생각 중').kind, 'invalid');
});
