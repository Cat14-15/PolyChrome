'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runToolAgent } = require('./toolloop_v5');

const project = { 'Assets/Scripts/Enemy.cs': 'class Enemy {\n  int hp = 10;\n}\n' };
const scripted = (replies) => { let i = 0; const seen = []; const fn = async (msgs) => { seen.push(msgs[msgs.length - 1].content); return { text: replies[i++] || '{"final":"done"}', timings: {} }; }; fn.seen = seen; return fn; };
const fakeBridge = (playErrors = []) => { const calls = []; return { calls, call: async (t, a) => { calls.push([t, a]); if (t === 'scene.tree') return { scene: 'S', roots: [] }; if (t === 'console.read') return { entries: [] }; if (t === 'object.inspect') return { path: a.path, tag: 'x', layer: 0, activeSelf: true, components: [] }; if (t === 'object.set') return { changes: [{ what: 'v', from: 1, to: 2 }], saved: true }; return {}; }, codeApply: async () => ({ ok: true, errors: [] }), playRun: async () => ({ samples: [{ t: 0, values: { 'A.B.C': 1 } }], errors: playErrors }) }; };
const PATCH = 'FILE: Enemy.cs\n<<<<<<< SEARCH\n  int hp = 10;\n=======\n  int hp = 20;\n>>>>>>> REPLACE';
const insp = (n) => `{"tool":"object.inspect","args":{"path":"O${n}"}}`;

test('v5(a): 조사만 4회 하면 강한 재촉, 6회째 이후 조사 도구는 차단', async () => {
  const b = fakeBridge(); const m = scripted([insp(1), insp(2), insp(3), insp(4), insp(5), insp(6), PATCH]);
  const r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 12 });
  assert.match(m.seen[4], /INVESTIGATION BUDGET USED/);          // 4번째 조사 결과 뒤
  assert.match(m.seen[6], /Investigation tools are disabled/);   // 6번째 호출은 실행되지 않음
  assert.equal(b.calls.filter((c) => c[0] === 'object.inspect').length, 5);
  assert.ok(r.trace.some((e) => e.type === 'patch'));
});

test('v5(b): 수정 뒤 play.run 없이 final 하면 보류하고 확인을 요구한다', async () => {
  const b = fakeBridge(); const m = scripted([PATCH, '{"final":"fixed"}', '{"tool":"play.run","args":{"seconds":2}}', '{"final":"fixed"}']);
  const r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 8 });
  assert.match(m.seen[2], /Do not finish yet/);
  assert.equal(r.final !== null, true); assert.equal(r.solved, true);
  assert.ok(r.trace.some((e) => e.type === 'play'));
});

test('v5(b): 확인용 play.run 이 오류를 내면 오류를 보고 다시 고칠 수 있다(오류 상태로는 verified 아님)', async () => {
  const b = fakeBridge(['NullReferenceException: x']); const m = scripted([PATCH, '{"tool":"play.run","args":{}}', '{"final":"x"}', '{"final":"x"}']);
  const r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 8 });
  assert.match(m.seen[2], /NullReferenceException/);
  assert.ok(r.trace.filter((e) => e.type === 'verify-nag').length >= 1);
});

test('v5c: 수정 없이 final 하면 한 번 되묻고, 다시 final 하면 받아들인다(verify-nag 없음)', async () => {
  const b = fakeBridge(); const m = scripted(['{"final":"nothing to fix"}', '{"final":"nothing to fix"}']);
  const r = await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m });
  assert.equal(r.final, 'nothing to fix');
  assert.match(m.seen[1], /you have not changed anything/);
  assert.equal(r.trace.filter((e) => e.type === 'nochange-nag').length, 1);
  assert.equal(r.trace.some((e) => e.type === 'verify-nag'), false);
});

test('big: 큰 프로젝트 모드는 목차+조각을 보여 주고 code.search/code.read 는 Unity 없이 동작한다', async () => {
  const big = { 'Assets/Scripts/Enemy.cs': project['Assets/Scripts/Enemy.cs'], 'Assets/Scripts/Shop.cs': 'class Shop {\n  int Capacity => 2 + level;\n  int level;\n}\n' };
  const m = scripted(['{"tool":"code.search","args":{"query":"capacity"}}', '{"tool":"code.read","args":{"path":"Shop.cs","line":1}}', 'FILE: Shop.cs\n<<<<<<< SEARCH\n  int Capacity => 2 + level;\n=======\n  int Capacity => 3 + level;\n>>>>>>> REPLACE', '{"final":"x"}']);
  const r = await runToolAgent({ request: 'r', project: big, bridge: null, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 6, big: true });
  assert.match(m.seen[0], /LARGE PROJECT/); assert.match(m.seen[0], /Shop\.cs \(5 lines\): Shop:1 Capacity:2/);
  assert.match(m.seen[1], /Shop\.cs:2: int Capacity => 2 \+ level;/);
  assert.match(m.seen[2], /   2\|   int Capacity/);
  assert.ok(r.trace.some((e) => e.type === 'patch'));
});

// ---- F3: 기능 만들기 모드 ----
const PLAN = '{"plan":{"summary":"add pause","create":["Assets/Scripts/Pause.cs"],"modify":[]}}';
const NEWF = 'NEWFILE: Assets/Scripts/Pause.cs\n<<<<<<< CONTENT\nusing UnityEngine;\npublic class Pause : MonoBehaviour {}\n>>>>>>> END';

test('F3: parseAction 이 NEWFILE/plan 을 알아본다', () => {
  const { parseAction } = require('./toolloop_v5');
  const a = parseAction(NEWF); assert.equal(a.kind, 'create'); assert.ok(a.files['Assets/Scripts/Pause.cs'].includes('class Pause'));
  assert.equal(parseAction(PLAN).kind, 'plan');
});

test('F3: 계획 승인 -> 새 파일 생성 -> 확인 -> final', async () => {
  const b = fakeBridge(); const asked = [];
  const m = scripted([PLAN, NEWF, '{"tool":"play.run","args":{"seconds":2}}', '{"final":"added"}']);
  const r = await runToolAgent({ request: '일시정지 메뉴 만들어줘', mode: 'feature', project, bridge: b, permission: 'ask', approve: async (q) => { asked.push(q.op); return true; }, check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 8 });
  assert.ok(asked.includes('plan.review'));
  assert.ok(r.trace.some((e) => e.type === 'plan'));
  assert.ok(r.trace.some((e) => e.type === 'patch' && e.files.includes('Assets/Scripts/Pause.cs')));
});

test('F3: 계획 없이 NEWFILE 이면 거부, 일반(수정) 모드에서는 NEWFILE 금지', async () => {
  const b = fakeBridge();
  let m = scripted([NEWF, '{"final":"x"}']);
  await runToolAgent({ request: 'r', mode: 'feature', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 4 });
  assert.match(m.seen[1], /plan first/);
  m = scripted([NEWF, '{"final":"x"}']);
  await runToolAgent({ request: 'r', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 4 });
  assert.match(m.seen[1], /only for feature/);
});

test('F3: 새 스크립트가 런타임에 만들어지지 않으면 final 을 보류한다(boot-nag)', async () => {
  const b = fakeBridge();
  const BOOT = NEWF.replace('public class Pause : MonoBehaviour {}', 'public class Pause : MonoBehaviour { [RuntimeInitializeOnLoadMethod] static void I(){} }');
  const m = scripted([PLAN, NEWF, '{"final":"done"}', BOOT, '{"tool":"play.run","args":{"seconds":2}}', '{"final":"ok"}']);
  const r = await runToolAgent({ request: 'r', mode: 'feature', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 10 });
  assert.match(m.seen[3], /never created in the running game/);
  assert.ok(r.trace.some((e) => e.type === 'boot-nag'));
  assert.equal(r.solved, true);
});

test('F3: 기능 모드에서 기존 줄을 바꾸는 패치는 거부, 같은 수정을 다시 보내면 통과(+경고)', async () => {
  const b = fakeBridge();
  const m = scripted([PLAN, PATCH, PATCH, PATCH + String.fromCharCode(10) + 'REASON: hp must change for the feature', '{"final":"x"}']);
  const r = await runToolAgent({ request: 'r', mode: 'feature', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 8 });
  assert.match(m.seen[2], /REJECTED.*changes or deletes existing lines/);
  assert.match(m.seen[3], /REJECTED/);                       // 이유(REASON:) 없는 재전송은 계속 거부
  assert.match(m.seen[4], /changed\/removed existing lines/); // 이유가 있는 재전송은 통과(+경고)
  assert.equal(r.trace.filter((e) => e.type === 'patch-fail').length, 2);
});

test('F3: 기존 줄의 항(velocity.z)을 떨어뜨리는 수정은 이유·재전송과 무관하게 항상 거부', async () => {
  const NLX = String.fromCharCode(10);
  const proj = { 'Assets/Scripts/Mover.cs': ['class M {', '  void F() { body.v = new V(velocity.x, velocity.z); }', '}', ''].join(NLX) };
  const P2 = ['FILE: Mover.cs', '<<<<<<< SEARCH', '  void F() { body.v = new V(velocity.x, velocity.z); }', '=======', '  void F() { body.v = new V(velocity.x, body.v.z); }', '>>>>>>> REPLACE'].join(NLX);
  const m = scripted([PLAN, P2, P2 + NLX + 'REASON: jumping', P2 + NLX + 'REASON: jumping', '{"final":"x"}']);
  const r = await runToolAgent({ request: 'r', mode: 'feature', project: proj, bridge: fakeBridge(), permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 8 });
  assert.match(m.seen[2], /DROPS existing term\(s\) velocity\.z/);
  assert.match(m.seen[4], /DROPS existing term/);
  assert.equal(r.trace.filter((e) => e.type === 'patch').length >= 0, true);
  assert.equal(r.trace.some((e) => e.type === 'compiled'), false);
});

test('F3: 추가만 하는 패치는 통과, 테스트/임시 스크립트 생성은 거부', async () => {
  const b = fakeBridge();
  const ADD = ['FILE: Enemy.cs', '<<<<<<< SEARCH', '  int hp = 10;', '=======', '  int hp = 10;', '  int mana = 5;', '>>>>>>> REPLACE'].join(String.fromCharCode(10));
  let m = scripted([PLAN, ADD, '{"final":"x"}']);
  await runToolAgent({ request: 'r', mode: 'feature', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 6 });
  assert.doesNotMatch(m.seen[2], /REJECTED/);
  const JUNK = NEWF.replace('Pause.cs', 'JumpTest.cs');
  const PLAN2 = '{"plan":{"summary":"x","create":["Assets/Scripts/JumpTest.cs"],"modify":[]}}';
  m = scripted([PLAN2, JUNK, '{"final":"x"}']);
  await runToolAgent({ request: 'r', mode: 'feature', project, bridge: b, permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 6 });
  assert.match(m.seen[2], /do not create test\/debug/);
});

test('F3: 아무것도 만들지 않고 final 하면 거짓 완료로 보고 보류한다', async () => {
  const m = scripted([PLAN, '{"final":"done"}', NEWF, '{"final":"x"}']);
  const r = await runToolAgent({ request: 'r', mode: 'feature', project, bridge: fakeBridge(), permission: 'all', check: async () => ({ verdict: 'pass' }), callModel: m, maxSteps: 8 });
  assert.match(m.seen[2], /nothing has been created/);
  assert.ok(r.trace.some((e) => e.type === 'nochange-nag'));
});

test('unity.doc: 문서 창고가 켜지면 도구 목록에 보이고 Unity 없이도 답한다', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud_'));
  fs.writeFileSync(path.join(dir, 'UnityEngine.PhysicsModule.xml'), '<doc><members><member name="P:UnityEngine.Collider.isTrigger"><summary><para>Specify if this collider is configured as a trigger.</para></summary></member></members></doc>');
  const model = scripted(['{"tool":"unity.doc","args":{"query":"Collider.isTrigger"}}', PATCH, '{"final":"ok"}']);
  let first = '';
  const wrapped = async (msgs, opt) => { if (!first) first = msgs[0].content; return model(msgs, opt); };
  await runToolAgent({ request: 'fix', project, bridge: null, callModel: wrapped, check: async () => ({ verdict: 'pass' }), docsDir: dir, docs: true, review: false });
  assert.match(first, /unity\.doc \{"query"/);
  assert.match(model.seen[1], /Collider\.isTrigger - Specify if this collider is configured as a trigger/);
  // 꺼져 있으면 목록에 없다
  let first2 = ''; const m2 = scripted(['{"final":"x"}']);
  await runToolAgent({ request: 'fix', project, bridge: null, callModel: async (msgs, o) => { if (!first2) first2 = msgs[0].content; return m2(msgs, o); }, check: async () => ({ verdict: 'pass' }), docsDir: dir, docs: false });
  assert.doesNotMatch(first2, /unity\.doc/);
});

test('unity.doc: 자료 창고(kbDoc)가 있으면 XML 결과 뒤에 창고 결과를 붙이고, XML 없이 창고만 있어도 켜진다', async () => {
  const model = scripted(['{"tool":"unity.doc","args":{"query":"Collider.isTrigger"}}', PATCH, '{"final":"ok"}']);
  const asked = [];
  await runToolAgent({ request: 'fix', project, bridge: null, callModel: model, check: async () => ({ verdict: 'pass' }), kbDoc: (q) => { asked.push(q); return '[Unity API · UnityEngine.Collider]\nisTrigger [속성]'; }, docs: true, review: false });
  assert.deepEqual(asked, ['Collider.isTrigger']);
  assert.match(model.seen[1], /From the knowledge store:\n\[Unity API · UnityEngine.Collider\]/);
});

test('vision: play.run 화면을 다음 메시지에 붙이고, 새 화면이 오면 예전 화면은 지운다', async () => {
  const br = fakeBridge(); const asked = [];
  br.playRun = async (a) => { asked.push(a); return { samples: [{ t: 0, values: { 'A.B.C': asked.length } }], errors: [], shots: [{ t: 4, png: 'AAA' + asked.length }] }; };
  const play = (n) => `{"tool":"play.run","args":{"seconds":${n},"watch":[{"path":"A","component":"B","member":"C"}]}}`;
  let last = null;
  const model = scripted([play(3), play(4), '{"final":"ok"}']);
  await runToolAgent({ request: 'fix', project, bridge: br, callModel: async (msgs, o) => { last = msgs; return model(msgs, o); }, check: async () => ({ verdict: 'pass' }), vision: true, review: false, permission: 'all' });
  assert.equal(asked[0].shot, true);
  const imgs = last.filter((m) => Array.isArray(m.content));
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].content[1].image_url.url, 'data:image/png;base64,AAA2');
  assert.ok(last.some((m) => typeof m.content === 'string' && m.content.includes('(older screenshot removed)')));
});

test('prefetch: 첫 질문에 장면 목록과 콘솔을 미리 붙이고, scene.tree 재호출은 막는다', async () => {
  const br = fakeBridge();
  let first = ''; const model = scripted(['{"tool":"scene.tree","args":{}}', '{"final":"ok"}']);
  await runToolAgent({ request: 'fix', project, bridge: br, callModel: async (msgs, o) => { if (!first) first = msgs[0].content; return model(msgs, o); }, check: async () => ({ verdict: 'pass' }), prefetch: true, review: false, permission: 'all' });
  assert.match(first, /Scene objects \(scene\.tree, already fetched/);
  assert.match(first, /Console \(console\.read, already fetched/);
  assert.match(model.seen[1], /already called this tool/);
});

test('compact: 대화가 한도를 넘으면 오래된 단계를 작업 기록으로 줄이고 최근 왕복은 남긴다', async () => {
  const br = fakeBridge(); br.call = async (t) => (t === 'object.inspect' ? { path: 'A', tag: 'x', layer: 0, activeSelf: true, components: [{ type: 'T', properties: { big: 'z'.repeat(3000) } }] } : { roots: [], scene: 's' });
  const insp = (n) => `{"tool":"object.inspect","args":{"path":"P${n}"}}`;
  const evs = []; let last = null;
  const model = scripted([insp(1), insp(2), insp(3), insp(4), insp(5), '{"final":"ok"}']);
  await runToolAgent({ request: 'fix', project, bridge: br, callModel: async (msgs, o) => { last = msgs; return model(msgs, o); }, check: async () => ({ verdict: 'pass' }), compact: true, ctxLimit: 7000, review: false, permission: 'all', onEvent: (e) => evs.push(e) });
  const c = evs.filter((e) => e.type === 'compact');
  assert.ok(c.length >= 1 && c[0].after < c[0].before);
  assert.match(last[0].content, /WORK LOG \(older steps[\s\S]*looked: object\.inspect \{"path":"P1"\}/);
  assert.equal((last[0].content.match(/WORK LOG/g) || []).length, 1);
  assert.equal(last[1].role, 'assistant');
});

test('effort: 중간·높음은 중요 순간 생각을 늘리고, 낮음은 건드리지 않는다', async () => {
  const run = async (effort) => {
    const budgets = []; const model = scripted(['{"tool":"scene.tree","args":{}}', '{"tool":"console.read","args":{}}', PATCH, '{"final":"ok"}']);
    await runToolAgent({ request: 'fix', project, bridge: fakeBridge(), callModel: async (msgs, o) => { budgets.push([o.thinkBudget, o.maxTokens]); return model(msgs, o); }, check: async () => ({ verdict: 'pass' }), effort, review: false, permission: 'all' });
    return budgets;
  };
  const low = await run('low'); assert.ok(low.every(([b, m]) => b === undefined && m === 900));
  const med = await run('medium'); assert.deepEqual(med.slice(0, 3).map((x) => x[0]), [1536, 768, 768]); assert.equal(med[0][1], 900 + 1024);
  const high = await run('high'); assert.deepEqual(high.slice(0, 3).map((x) => x[0]), [2048, 2048, 2048]); assert.equal(high[0][1], 900 + 1536);
});

test('critic: 높음은 끝내기 전 새 눈 검토자를 부르고, 빠진 문제가 있으면 돌려보낸다', async () => {
  const PLAY = '{"tool":"play.run","args":{"seconds":3}}';
  const main = scripted([PATCH, PLAY, '{"final":"done"}', '{"final":"done2"}', '{"tool":"object.set","args":{"path":"Player","component":"Jump","property":"height","value":2}}', PLAY, '{"final":"done3"}']);
  let critics = 0; const evs = [];
  const callModel = async (msgs, o) => {
    if (o.cachePrompt === false && /reviewing a Unity bug fix/.test(msgs[0].content)) { critics++; return { text: critics === 1 ? '{"ok":false,"missing":["jump height not fixed"]}' : '{"ok":true}', timings: {} }; }
    return main(msgs, o);
  };
  const r = await runToolAgent({ request: 'fix two bugs', project, bridge: fakeBridge(), callModel, check: async () => ({ verdict: 'pass' }), effort: 'high', review: false, permission: 'all', onEvent: (e) => evs.push(e) });
  assert.equal(evs.filter((e) => e.type === 'checklist-nag').length, 1);
  assert.equal(critics, 2);
  assert.ok(main.seen.some((x) => /reviewer who checked your changes[\s\S]*jump height not fixed/.test(x)));
  assert.equal(r.final, 'done3');
  // 중간에는 검토자가 없다
  let c2 = 0; const m2 = scripted([PATCH, PLAY, '{"final":"a"}', '{"final":"b"}']);
  const r2 = await runToolAgent({ request: 'fix', project, bridge: fakeBridge(), callModel: async (msgs, o) => { if (o.cachePrompt === false) c2++; return m2(msgs, o); }, check: async () => ({ verdict: 'pass' }), effort: 'medium', review: false, permission: 'all' });
  assert.equal(c2, 0); assert.equal(r2.final, 'b');
});

test('checklist: 중간/높음에서 첫 final 은 점검표로 한 번 돌려보내고, 두 번째 final 에서 끝낸다', async () => {
  const model = scripted([PATCH, '{"tool":"play.run","args":{"seconds":3}}', '{"final":"done"}', '{"final":"done2"}']);
  const evs = [];
  const r = await runToolAgent({ request: 'fix two bugs', project, bridge: fakeBridge(), callModel: model, check: async () => ({ verdict: 'pass' }), effort: 'medium', review: false, permission: 'all', onEvent: (e) => evs.push(e) });
  assert.equal(evs.filter((e) => e.type === 'checklist-nag').length, 1);
  assert.match(model.seen[3], /check every problem in the request one by one/);
  assert.equal(r.final, 'done2');
  const m2 = scripted([PATCH, '{"tool":"play.run","args":{"seconds":3}}', '{"final":"done"}']);
  const r2 = await runToolAgent({ request: 'fix', project, bridge: fakeBridge(), callModel: m2, check: async () => ({ verdict: 'pass' }), review: false, permission: 'all' });
  assert.equal(r2.final, 'done');
});

test('unity-dead: Unity 연결 끊김이 2단계 연속이면 멈추고 해결로 치지 않는다', async () => {
  const br = fakeBridge(); br.call = async () => { throw new Error('bridge unreachable: editor busy'); };
  const model = scripted([insp(1), insp(2), insp(3), insp(4)]); const evs = [];
  const r = await runToolAgent({ request: 'fix', project, bridge: br, callModel: model, check: async () => ({ verdict: 'pass' }), review: false, permission: 'all', onEvent: (e) => evs.push(e) });
  assert.equal(r.unityDead, true); assert.equal(r.solved, false);
  assert.equal(model.seen.length, 2);
});

test('ledger: 요청을 문제 목록으로 쪼개고, final 마다 다음 문제로 넘기며 문맥을 새로 만든다', async () => {
  const PLAY = '{"tool":"play.run","args":{"seconds":3}}';
  const PATCH2 = 'FILE: Enemy.cs\n<<<<<<< SEARCH\n  int hp = 20;\n=======\n  int hp = 30;\n>>>>>>> REPLACE';
  const model = scripted(['["coin gives 0, should be 5", "door opens without key"]', PATCH, PLAY, '{"final":"coin fixed"}', PATCH2, PLAY, '{"final":"door fixed"}']);
  const evs = []; let last = null;
  const r = await runToolAgent({ request: 'coin and door bugs', project, bridge: fakeBridge(), callModel: async (m, o) => { last = m; return model(m, o); }, check: async () => ({ verdict: 'pass' }), ledger: true, review: false, permission: 'all', maxSteps: 12, onEvent: (e) => evs.push(e) });
  assert.deepEqual(evs.find((e) => e.type === 'ledger').items, ['coin gives 0, should be 5', 'door opens without key']);
  assert.match(model.seen[1], /\[NOW\]  1\) coin gives 0/);
  assert.equal(evs.filter((e) => e.type === 'ledger-done').length, 1);
  assert.match(last[0].content, /\[done\] 1\)[\s\S]*\[NOW\]  2\) door[\s\S]*WORK LOG/);
  assert.ok(last.length <= 8);
  assert.equal(r.final, 'door fixed');
});
