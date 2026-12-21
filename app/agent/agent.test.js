'use strict';
// 모델 없이 가짜 응답으로 확인: node --test app/agent
const test = require('node:test');
const assert = require('node:assert');
const T = require('./tools');
const { runAgent } = require('./loop');

const A = 'public class A {\n    public int F() { return 1; }\n}\n';
const B = 'public class B {\n    public int G() { return 2; }\n    public int H() { return 3; }\n}\n';
const patch = (fn, s, r) => `FILE: ${fn}\n<<<<<<< SEARCH\n${s}\n=======\n${r}\n>>>>>>> REPLACE`;

test('applyPatch: 정확 일치', () => {
  const r = T.applyPatch(patch('A.cs', '    public int F() { return 1; }', '    public int F() { return 10; }'), { 'A.cs': A });
  assert.ok(r.files['A.cs'].includes('return 10;')); assert.equal(r.blocks, 1);
});
test('applyPatch: 공백·들여쓰기 무시 일치', () => {
  const r = T.applyPatch(patch('A.cs', 'public int F() { return 1; }  ', 'public int F() { return 10; }'), { 'A.cs': A });
  assert.ok(r.files['A.cs'].includes('    public int F() { return 10; }'));
});
test('applyPatch: 못 찾으면 앞 2줄을 인용한 실패 메시지', () => {
  const r = T.applyPatch(patch('A.cs', 'public int Nope() {}', 'x'), { 'A.cs': A });
  assert.match(r.error, /SEARCH text not found in A\.cs \(starts with: public int Nope/);
});
test('applyPatch: 여러 곳 일치하면 거부, 고칠 파일이 아니면 거부, 블록 없음', () => {
  assert.match(T.applyPatch(patch('B.cs', 'public int', 'x'), { 'B.cs': B }).error, /matches 2 places/);
  assert.match(T.applyPatch(patch('Z.cs', 'a', 'b'), { 'A.cs': A }).error, /not one of the files to fix/);
  assert.match(T.applyPatch('그냥 설명입니다', { 'A.cs': A }).error, /no valid SEARCH\/REPLACE block/);
});
test('applyPatch: 파일 이름 생략(한 파일), 경로로 지명, 블록 여러 개', () => {
  const ans = '<<<<<<< SEARCH\nreturn 1;\n=======\nreturn 7;\n>>>>>>> REPLACE';
  assert.ok(T.applyPatch(ans, { 'A.cs': A }).files['A.cs'].includes('return 7;'));
  const two = patch('Assets/B.cs', 'return 2;', 'return 20;') + '\n' + patch('B.cs', 'return 3;', 'return 30;');
  const r = T.applyPatch(two, { 'Assets/B.cs': B }); assert.ok(r.files['Assets/B.cs'].includes('return 20;') && r.files['Assets/B.cs'].includes('return 30;'));
});
test('parseFull: JSON, 펜스, 파일 집합 검사', () => {
  const cur = { 'A.cs': A };
  assert.ok(T.parseFull(JSON.stringify({ 'A.cs': 'x' }), ['A.cs'], cur).files);
  assert.ok(T.parseFull('```json\n{"A.cs":"y"}\n```', ['A.cs'], cur).files);
  assert.match(T.parseFull('{"Z.cs":"y"}', ['A.cs'], cur).error, /wrong filenames/);
  assert.match(T.parseFull(JSON.stringify({ 'A.cs': A }), ['A.cs'], cur).error, /unchanged/);
});
test('selectFiles: 요청과 관련 있는 파일을 고르고 예산 안에서 문맥을 채운다', () => {
  const files = { 'Health.cs': 'class Health { void TakeDamage(int d){} }', 'Shop.cs': 'class Shop { void Buy(){} }', 'Util.cs': 'class Util {}' };
  const s = T.selectFiles(files, 'enemy takes no damage when health is hit', { nTargets: 1 });
  assert.deepEqual(s.targets, ['Health.cs']); assert.ok(s.context.includes('Shop.cs'));
  assert.deepEqual(T.selectFiles(files, 'x', { targets: ['Util.cs'] }).targets, ['Util.cs']);
});
test('buildPrompt: 요청은 맨 끝(고정 앞부분 -> 바뀌는 뒷부분)', () => {
  const p = T.buildPrompt({ files: { 'A.cs': A, 'B.cs': B }, targets: ['A.cs'], context: ['B.cs'], request: 'REQ-TEXT', mode: 'patch' });
  assert.ok(p.endsWith('Request: REQ-TEXT')); assert.ok(p.indexOf('// B.cs') < p.lastIndexOf('Files to fix') && p.lastIndexOf('Files to fix') < p.indexOf('Request: REQ'));
});
test('feedback: 컴파일 실패 표기, 변경 안 된 파일, 같은 실패 반복', () => {
  const f = T.feedback({ verdict: 'initial_broken', diag: 'errors only outside GenTest.cs: CS0103 x [A.cs:3]', files: { 'A.cs': A, 'B.cs': 'zz' }, prevDiag: 'errors only outside GenTest.cs: CS0103 x [A.cs:3]', original: { 'A.cs': A, 'B.cs': B } });
  assert.match(f, /does NOT compile/); assert.match(f, /identical to the input.*A\.cs/); assert.match(f, /SAME failure/);
});

// ---- 루프(가짜 모델 + 가짜 검사기) ----
// 검사기: A 에 'FIXA', B 에 'FIXB' 가 모두 있으면 pass, 'BROKEN' 이 있으면 컴파일 실패, 아니면 test_fail
const check = async (files) => {
  const all = Object.values(files).join('\n');
  if (all.includes('BROKEN')) return { verdict: 'initial_broken', diag: 'errors only outside GenTest.cs: CS1002 ; expected [A.cs:2]' };
  const a = (files['A.cs'] || '').includes('FIXA'); const b = (files['B.cs'] || '').includes('FIXB');
  if (a && b) return { verdict: 'pass', diag: '' };
  return { verdict: 'test_fail', diag: 'exception Exception: need ' + (a ? 'B' : 'A') };
};
const fake = (answers, log = []) => { let i = 0; return async (msgs, opts) => { log.push({ msgs, opts }); return { text: answers[Math.min(i++, answers.length - 1)], timings: { prompt_n: 100, cache_n: 50, predicted_n: 20, prompt_ms: 10, predicted_ms: 5 } }; }; };
const project = { 'A.cs': A, 'B.cs': B, 'C.cs': 'class C {}' };

test('loop: 시도마다 수정이 누적된다(3버그형 과제)', async () => {
  const log = [];
  const r = await runAgent({ request: 'fix a and b', project, targets: ['A.cs', 'B.cs'], mode: 'patch', slot: 1,
    callModel: fake([patch('A.cs', 'return 1;', 'return 1; /*FIXA*/'), patch('B.cs', 'return 2;', 'return 2; /*FIXB*/')], log), check });
  assert.equal(r.solved, true); assert.equal(r.attempts.length, 2);
  assert.ok(r.files['A.cs'].includes('FIXA') && r.files['B.cs'].includes('FIXB'));
  // 재시도 메시지에 현재 상태(A.cs 수정본)가 들어가고, 요청은 slot 1 로 고정
  assert.match(log[1].msgs[2].content, /CURRENT state[\s\S]*\/\/ A\.cs[\s\S]*FIXA/); assert.equal(log[1].opts.idSlot, 1);
  assert.equal(r.usage.cachedTokens, 100);
});
test('loop: 컴파일이 깨진 시도는 되돌리고 알려 준다', async () => {
  const log = [];
  const r = await runAgent({ request: 'x', project, targets: ['A.cs', 'B.cs'], mode: 'patch',
    callModel: fake([patch('A.cs', 'return 1;', 'return 1; /*FIXA*/'), patch('A.cs', 'return 1; /*FIXA*/', 'BROKEN'), patch('B.cs', 'return 2;', 'return 2; /*FIXB*/')], log), check });
  assert.equal(r.solved, true); assert.equal(r.attempts[1].accepted, false);
  assert.ok(r.files['A.cs'].includes('FIXA') && !r.files['A.cs'].includes('BROKEN'));
  assert.match(log[2].msgs[2].content, /REJECTED and NOT applied/);
});
test('loop: 적용 실패는 시도 1회로 세고 메시지를 준다 / 3회 후 포기', async () => {
  const log = [];
  const r = await runAgent({ request: 'x', project, targets: ['A.cs'], mode: 'patch', callModel: fake([patch('A.cs', 'nothing here', 'y')], log), check });
  assert.equal(r.solved, false); assert.equal(r.attempts.length, 3); assert.equal(r.attempts[0].verdict, 'patch_fail');
  assert.match(log[1].msgs[2].content, /SEARCH text not found/);
});
test('loop: 후보 3개 중 하나라도 통과하면 채택', async () => {
  const answers = [patch('A.cs', 'return 1;', 'return 9;'), patch('A.cs', 'return 1;', 'return 1; /*FIXA*/'), patch('A.cs', 'return 1;', 'return 8;')];
  const only = { 'A.cs': A, 'B.cs': B.replace('return 2;', 'return 2; /*FIXB*/') };
  const r = await runAgent({ request: 'x', project: only, targets: ['A.cs', 'B.cs'], mode: 'patch', candidates: 3, callModel: fake(answers), check });
  assert.equal(r.solved, true); assert.equal(r.attempts.length, 1); assert.deepEqual(r.attempts[0].candidates, ['test_fail', 'pass']);
});
test('loop: 파일 전체(full) 모드', async () => {
  const ans = JSON.stringify({ 'A.cs': A.replace('return 1;', 'return 1; /*FIXA*/'), 'B.cs': B.replace('return 2;', 'return 2; /*FIXB*/') });
  const r = await runAgent({ request: 'x', project, targets: ['A.cs', 'B.cs'], mode: 'full', callModel: fake([ans]), check });
  assert.equal(r.solved, true); assert.deepEqual(Object.keys(r.changed).sort(), ['A.cs', 'B.cs']);
});
test('writeFiles: Assets/ 밖은 거부, 백업', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pc_t_')); const bk = path.join(d, 'bk');
  fs.mkdirSync(path.join(d, 'Assets')); fs.writeFileSync(path.join(d, 'Assets', 'A.cs'), 'old');
  assert.throws(() => T.writeFiles(d, { '../x.cs': 'a' }), /Assets/); assert.throws(() => T.writeFiles(d, { 'Packages/x.cs': 'a' }), /Assets/);
  T.writeFiles(d, { 'Assets/A.cs': 'new' }, { backupDir: bk });
  assert.equal(fs.readFileSync(path.join(d, 'Assets', 'A.cs'), 'utf8'), 'new'); assert.equal(fs.readFileSync(path.join(bk, 'Assets', 'A.cs'), 'utf8'), 'old');
  fs.rmSync(d, { recursive: true, force: true });
});

// ---- 서비스(미리보기·적용) ----
const { lineDiff, wantsAgent, isUnityProject, createAgent } = require('./service');
test('lineDiff: 추가/삭제 줄 수', () => {
  const d = lineDiff('a\nb\nc', 'a\nB\nc\nd');
  assert.equal(d.added, 2); assert.equal(d.removed, 1);
});
test('wantsAgent: 수정 요청만', () => {
  assert.ok(wantsAgent('Enemy 체력이 안 줄어, 고쳐줘')); assert.ok(wantsAgent('fix the bug'));
  assert.ok(!wantsAgent('코루틴이 뭐야?')); assert.ok(wantsAgent('적이 너무 빨리 공격해서 체력이 바로 0이 돼')); assert.ok(!wantsAgent('Rigidbody와 CharacterController 차이 설명해줘'));
});
test('apply: 적용 전에는 쓰지 않고, 한 번만 쓰며, 백업을 남긴다', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcsvc_'));
  fs.mkdirSync(path.join(root, 'Assets')); fs.writeFileSync(path.join(root, 'Assets', 'A.cs'), 'old');
  assert.ok(isUnityProject(root));
  const svc = createAgent({ base: '', shimDll: '', ensureModel: async () => {} });
  svc.pending.set('x', { root, changed: { 'Assets/A.cs': 'new' }, applied: false });
  assert.equal(fs.readFileSync(path.join(root, 'Assets', 'A.cs'), 'utf8'), 'old');
  const r = svc.apply('x');
  assert.ok(r.ok); assert.equal(fs.readFileSync(path.join(root, 'Assets', 'A.cs'), 'utf8'), 'new');
  assert.equal(fs.readFileSync(path.join(r.backupDir, 'Assets', 'A.cs'), 'utf8'), 'old');
  assert.ok(svc.apply('x').error);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---- 권한 정책 (공통 app/policy.js) ----
const PO = require('../policy');
const ROOT = require('path').resolve('C:/proj');
test('분류: 읽기/되돌릴 수 있는 쓰기/위험, 모르는 작업은 위험', () => {
  for (const o of ['file.read', 'web.search', 'web.read', 'scene.tree', 'console.read']) assert.equal(PO.classify(o), 'read');
  for (const o of ['code.apply', 'object.set', 'play.run']) assert.equal(PO.classify(o), 'reversible');
  for (const o of ['file.delete', 'web.download', 'package.install', 'manifest.write', 'projectsettings.write', 'exec.shell', 'net.upload', 'message.send']) assert.equal(PO.classify(o), 'risky');
  assert.equal(PO.classify('something.new'), 'risky');
});
test('분류 x 모드: 허용/질문 표', () => {
  const exp = { // [ask, delegate, all]
    'web.search': ['allow', 'allow', 'allow'], 'scene.tree': ['allow', 'allow', 'allow'],
    'object.set': ['ask', 'allow', 'allow'], 'play.run': ['ask', 'allow', 'allow'],
    'web.download': ['ask', 'ask', 'allow'], 'package.install': ['ask', 'ask', 'allow'], 'exec.shell': ['ask', 'ask', 'allow'], 'file.delete': ['ask', 'ask', 'allow'],
  };
  for (const [op, row] of Object.entries(exp)) PO.MODES.forEach((m, i) => assert.equal(PO.decide(m, { op }).action, row[i], op + ' / ' + m));
  assert.equal(PO.decide('all', { op: 'file.delete' }).trash, true); // 삭제는 휴지통
  assert.equal(PO.decide('bogus', { op: 'object.set' }).action, 'ask'); // 알 수 없는 모드 = 기본(ask)
});
test('코드 쓰기: 파일 개수는 기준이 아님, 검사 실패는 어느 모드에서도 자동 적용 안 함', () => {
  const three = { 'Assets/A.cs': 'a', 'Assets/B.cs': 'b', 'Assets/C.cs': 'c' };
  assert.equal(PO.decideWrite('ask', { changed: three, verdict: 'pass' }).action, 'ask');
  assert.equal(PO.decideWrite('delegate', { changed: three, verdict: 'pass' }).action, 'allow');
  assert.equal(PO.decideWrite('all', { changed: three, verdict: 'pass' }).action, 'allow');
  for (const m of PO.MODES) assert.equal(PO.decideWrite(m, { changed: three, verdict: 'test_fail' }).action, 'ask');
});
test('금지: 프로젝트 폴더 밖 쓰기·Assets/ 밖 코드·삭제(null)는 모든 모드에서 deny', () => {
  for (const m of PO.MODES) {
    assert.equal(PO.decide(m, { op: 'file.write', root: ROOT, paths: ['../x.cs'] }).action, 'deny');
    assert.equal(PO.decide(m, { op: 'file.write', root: ROOT, paths: ['C:/other/x.cs'] }).action, 'deny');
    assert.notEqual(PO.decide(m, { op: 'file.write', root: ROOT, paths: ['Assets/ok.cs'] }).action, 'deny');
    assert.equal(PO.decide(m, { op: 'file.write', paths: ['Assets/a.cs'] }).action, 'deny'); // 폴더 미선택
    assert.equal(PO.decideWrite(m, { changed: { 'ProjectSettings/x.cs': 'x' }, verdict: 'pass' }).action, 'deny');
    assert.equal(PO.decideWrite(m, { changed: { 'Assets/A.cs': null }, verdict: 'pass' }).action, 'deny');
  }
});
test('되돌리기: 백업으로 복원하고 새 파일은 지우지 않는다', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcrev_')); fs.mkdirSync(path.join(root, 'Assets'));
  fs.writeFileSync(path.join(root, 'Assets', 'A.cs'), 'old');
  const svc = createAgent({ base: '', shimDll: '', ensureModel: async () => {} });
  svc.pending.set('r', { root, changed: { 'Assets/A.cs': 'new', 'Assets/N.cs': 'fresh' }, applied: false });
  svc.apply('r');
  const r = svc.revert('r');
  assert.deepEqual(r.restored, ['Assets/A.cs']); assert.deepEqual(r.keptNewFiles, ['Assets/N.cs']);
  assert.equal(fs.readFileSync(path.join(root, 'Assets', 'A.cs'), 'utf8'), 'old');
  assert.ok(fs.existsSync(path.join(root, 'Assets', 'N.cs')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('kv: 첫 호출 전 restore, 첫 호출 뒤 save 한 번, 모델 경로가 파일 이름에 섞인다', async () => {
  const { httpModel } = require('./loop');
  const calls = []; const realFetch = global.fetch;
  global.fetch = async (u, o = {}) => {
    calls.push(String(u).replace('http://x', '') + (o.body && String(u).includes('/slots/') ? ' ' + JSON.parse(o.body).filename : ''));
    const json = (j, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => j });
    if (String(u).endsWith('/props')) return json({ model_path: 'C:/m/a.gguf' });
    if (String(u).includes('action=restore')) return json({ error: { message: 'not found' } }, false);
    if (String(u).includes('action=save')) return json({ n_saved: 123 });
    return json({ choices: [{ message: { content: 'hi' } }], timings: {} });
  };
  try {
    const ev = []; const call = httpModel({ url: 'http://x', kvKey: 'C:/proj', onKv: (e) => ev.push(e.type) });
    await call([{ role: 'user', content: 'a' }], { idSlot: 0 }); await call([{ role: 'user', content: 'b' }], { idSlot: 0 });
    assert.deepEqual(ev, ['kv-restore-miss', 'kv-save']);
    assert.equal(calls.filter((c) => c.includes('action=save')).length, 1);
    assert.match(calls[1], /action=restore proj-[0-9a-f]{16}\.bin/);
    const other = httpModel({ url: 'http://x', kvKey: 'C:/proj' }); calls.length = 0;
    global.fetch = (u, o) => (String(u).endsWith('/props') ? Promise.resolve({ ok: true, json: async () => ({ model_path: 'C:/m/b.gguf' }) }) : Promise.resolve({ ok: false, status: 404, json: async () => ({}) }));
    await other([{ role: 'user', content: 'a' }]).catch(() => {});
  } finally { global.fetch = realFetch; }
});
