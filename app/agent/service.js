'use strict';
// 앱 쪽 에이전트 서비스: Unity 프로젝트 폴더 + 수정 요청 -> 에이전트 루프 -> 진행 단계 텍스트 -> 패치 미리보기.
// 파일은 사용자가 "적용"을 누를 때(apply)만 쓴다. run() 은 디스크를 건드리지 않는다.
const fs = require('fs');
const path = require('path');
const T = require('./tools');
const { runAgent, httpModel } = require('./loop');
const P = require('../policy');
const { Bridge } = require('./bridge');
const { runToolAgent } = require('./toolloop_v5');
const PA = require('./projectagent');
const { designFiles, parseOptions } = require('../interfaceOptions');

const isUnityProject = (folder) => !!folder && fs.existsSync(path.join(folder, 'Assets')) && fs.statSync(path.join(folder, 'Assets')).isDirectory();

// 코드를 고치거나 만들어 달라는 요청인지(설명·질문은 일반 답변으로 둔다).
const EDIT_RE = /(고쳐|고치|수정|버그|오류|에러|안\s*(돼|되|나|움직)|바꿔|변경|추가|구현|만들어|작성|리팩|fix|bug|error|broken|add |implement|change|modify|refactor|create|write)/i;
// Unity 폴더가 연결돼 있으면 "순수 질문·설명 요청"이 아닌 한 에이전트로 보낸다("체력이 바로 0이 돼" 같은 증상 설명도 수정 요청이다).
const QUESTION_RE = /(뭐야|뭔가요|무엇|설명|알려\s*줘|알려줘|어떻게|왜\s|차이|\?\s*$|what is|what's|explain|how do|how does|why |difference)/i;
const wantsAgent = (text) => { const t = String(text || '').trim(); return !!t && (EDIT_RE.test(t) || !QUESTION_RE.test(t)); };


// 결과 문구: 기계적 안내 대신 "문제 → 수정 → 확인" 2~3줄. 적용 여부는 카드(버튼)가 보여 준다.
function summaryText({ request, solved, final, files = [], sceneEdits = [], verify = '', pending = false, feature = false, created = [] }) {
  const prob = String(request || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const fixBits = [];
  if (final) fixBits.push(String(final).replace(/^(Changed:\s*)/i, '').slice(0, 160));
  else {
    if (files.length) fixBits.push(files.map((f) => f.path.split('/').pop() + ` (+${f.added} −${f.removed})`).join(', '));
    for (const e of sceneEdits) fixBits.push(`${e.path} ${e.changes.map((c) => c.what + ' ' + JSON.stringify(c.from) + '→' + JSON.stringify(c.to)).join(', ')}`);
  }
  const head = solved ? '' : (files.length || sceneEdits.length ? '해결을 확인하지 못했습니다. 아래 변경을 확인해 주세요.\n' : '적용할 수정안을 만들지 못했습니다.\n');
  const lines = [`${feature ? '요청' : '문제'}: ${prob}`];
  if (fixBits.length) lines.push(`${feature ? '추가' : '수정'}: ${fixBits.join(' · ')}`);
  if (feature && created.length) lines.push(`새 파일: ${created.join(', ')}`);
  lines.push(`확인: ${verify || (solved ? '컴파일 검사 통과' : '확인하지 못함')}`);
  if (feature && files.length) lines.push('주의: 키 입력 같은 동작은 자동으로 눌러 볼 수 없어 직접 플레이로 확인해 주세요. 이상하면 [되돌리기]를 누르세요.');
  return head + lines.join('\n');
}

// 줄 단위 LCS diff (미리보기용). 큰 파일은 앞뒤 공통부분을 잘라 비용을 줄인다.
function lineDiff(a, b, context = 3) {
  a = a || ''; const A = a.split('\n'), B = b.split('\n');
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let ea = A.length, eb = B.length; while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const x = A.slice(s, ea), y = B.slice(s, eb);
  const n = x.length, m = y.length; const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const body = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { body.push('  ' + x[i]); i++; j++; }
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { body.push('- ' + x[i]); i++; } // 같으면 지운 줄 먼저
    else { body.push('+ ' + y[j]); j++; }
  }
  const head = A.slice(Math.max(0, s - context), s).map((l) => '  ' + l);
  const tail = A.slice(ea, ea + context).map((l) => '  ' + l);
  const out = [...head, ...body, ...tail];
  return { text: out.join('\n'), added: body.filter((l) => l[0] === '+').length, removed: body.filter((l) => l[0] === '-').length };
}

// 프로젝트가 쓰는 Unity 버전의 에디터 Data 폴더(참조 DLL 위치). 없으면 설치된 것 중 가장 높은 버전.
function findUnityData(folder) {
  const hub = process.env.POLY_UNITY_HUB || 'C:/Program Files/Unity/Hub/Editor';
  let want = null;
  try { want = /m_EditorVersion:\s*(\S+)/.exec(fs.readFileSync(path.join(folder, 'ProjectSettings', 'ProjectVersion.txt'), 'utf8'))[1]; } catch { /* unknown */ }
  const dataOf = (v) => path.join(hub, v, 'Editor', 'Data');
  try {
    if (want && fs.existsSync(path.join(dataOf(want), 'Managed', 'UnityEngine'))) return dataOf(want);
    const vs = fs.readdirSync(hub).filter((v) => fs.existsSync(path.join(dataOf(v), 'Managed', 'UnityEngine'))).sort();
    return vs.length ? dataOf(vs[vs.length - 1]) : null;
  } catch { return null; }
}

// Assets 아래 데이터 에셋(.asset, YAML 텍스트) 경로 목록(최대 40개) — 모델이 값 문제를 에셋에서 찾도록 프롬프트에 넣는다.
function listAssets(folder) {
  const out = [];
  const walk = (dir) => {
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (out.length >= 40) return;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(Library|Packages|Temp)$/.test(e.name)) walk(f); }
      else if (e.name.endsWith('.asset')) out.push(path.relative(folder, f).split(path.sep).join('/'));
    }
  };
  walk(path.join(folder, 'Assets'));
  return out;
}

// 12-05 Unity 문서 창고 위치: 프로젝트의 Unity 설치 Data 폴더 아래 Managed/UnityEngine (API 설명 XML)
function docsDirFor(folder) { try { const d = findUnityData(folder); const x = d && require('./unitydocs').xmlDirOf(d); return x && fs.existsSync(x) ? x : null; } catch { return null; } }

function selectCaptures(lines,results){
  if(!Array.isArray(results))return;
  const shots=lines.filter(x=>x.shot);
  for(const [order,item] of results.entries()){
    if(!Number.isInteger(item?.id))continue;
    const shot=shots[item.id-1];
    if(shot && shot.resultOrder==null){
      shot.resultOrder=order;
      shot.caption=typeof item.caption==='string'?item.caption.trim().slice(0,100):'';
    }
  }
}

function createAgent({ base, shimDll, checkDll, askUser, ensureModel, emit = () => {}, emitStep = null, log = () => {}, userDataDir, kbDoc }) {
  const pending = new Map(); // id -> { root, changed, applied }
  let seq = 0;
  // 12-06 작업 중 끼어들기: 실행 중 사용자가 보낸 말을 모아 두었다가 루프가 다음 단계에서 가져간다.
  let steerBox = null;
  function steer(text) { if (!steerBox) return false; steerBox.push(String(text).slice(0, 2000)); return true; }

  async function run({ folder, request, signal, mode = 'patch', permission = P.DEFAULT_MODE, seed = 1, feature = false, effort, rules, askAmber, vision }) {
    if (!isUnityProject(folder)) throw new Error('Unity 프로젝트 폴더(Assets 포함)가 아닙니다.');
    const unityData = checkDll && fs.existsSync(checkDll) ? findUnityData(folder) : null;
    if (!unityData && !fs.existsSync(shimDll)) throw new Error('검사기를 찾을 수 없습니다(Unity 참조 DLL 또는 Shim.dll)');
    const lines = [];
    // 진행 표시: kind = run(진행 중 단계, 다음 단계가 오면 완료로 바뀜) | ok | warn | err. 이모지는 쓰지 않는다(UI 가 단색 아이콘/스피너로 그린다).
    const say = (t, kind = 'run', extra) => { lines.push({ kind, text: t, ...(extra || {}) }); if (emitStep) emitStep({ kind, text: t, ...(extra || {}) }); else emit(t + '\n\n'); };
    say('프로젝트 읽는 중');
    const project = T.readProject(folder);
    // 시험용: 정답 점검 스크립트(demo 의 DemoChecks.cs 등)를 모델에게 보이지 않게 한다. 예) POLY_HIDE_FILES='Assets/Editor/'
    if (process.env.POLY_HIDE_FILES) { const re = new RegExp(process.env.POLY_HIDE_FILES); for (const f of Object.keys(project)) if (re.test(f)) delete project[f]; }
    if (!Object.keys(project).length && !feature) throw new Error('프로젝트에서 C# 파일을 찾지 못했습니다. 새 기능을 만들어 달라는 요청이라면 "~ 만들어 줘" 처럼 말씀해 주세요.');
    await ensureModel();
    // 실제 Unity 참조로 컴파일 검사(있으면), 없으면 shim 스텁 검사
    const check = async (files) => (unityData ? T.unityCheck({ ...project, ...files }, { checkDll, unityData }) : T.shimCheck(files, { shimDll, allFiles: project }));
    // Unity 에디터가 브리지로 연결돼 있으면 도구 사용형 루프(씬 보기·플레이 확인·값 변경 + 코드 수정), 아니면 파일 기반 루프.
    let bridge = null;
    if (!process.env.POLY_NO_BRIDGE) { const b = new Bridge(folder); if (b.available()) { try { await b.ping(); bridge = b; } catch { bridge = null; } } }
    if (bridge) return runWithTools({ folder, request, signal, permission, project, check, bridge, say, lines, seed, feature, effort, rules, askAmber, vision });
    // 12-05: Unity 가 없어도 버그 수정은 같은 도구 루프로(생각, 큰 프로젝트 모드, code.search/read, 수정 검토). POLY_OLD_NOBRIDGE=1 이면 예전 한 번 고치기.
    if (!feature && process.env.POLY_OLD_NOBRIDGE !== '1') return runWithTools({ folder, request, signal, permission, project, check, bridge: null, say, lines, seed, feature, effort, rules, askAmber });
    if (feature) { say('Unity 에디터가 연결되지 않았습니다', 'warn'); return { text: '새 기능은 만든 뒤 게임을 실행해 확인해야 해서 Unity 연결이 필요합니다. Unity에서 이 프로젝트를 열어 주세요(연결 패키지가 설치돼 있어야 합니다). 열고 나서 같은 요청을 다시 보내 주세요.', agent: { id: null, solved: false, verdict: 'no-bridge', attempts: [], files: [], usage: {}, applied: null, permission }, progress: lines }; }
    const result = await runAgent({
      request, project, mode, callModel: httpModel({ url: base, signal }), check,
      onEvent: (ev) => {
        if (ev.type === 'select') say(`관련 파일 ${ev.targets.length}개 선택: ${ev.targets.join(', ')}`, 'ok');
        else if (ev.type === 'try') say(`수정 중 ${ev.n}/${ev.max}`);
        else if (ev.type === 'attempt') {
          const a = ev.attempt;
          if (a.verdict === 'pass') say(`검사 통과 (${a.n}회차)`, 'ok'); else say(`검사 실패 ${a.n}회차: ${a.verdict}${a.diag ? ' — ' + a.diag.slice(0, 120) : ''}`, 'err');
        }
      },
    });
    const files = Object.keys(result.changed).map((p) => {
      const d = lineDiff(project[p], result.changed[p]);
      return { path: p, diff: d.text, added: d.added, removed: d.removed, why: `요청 "${request.slice(0, 60)}"에 따라 수정 (+${d.added} −${d.removed})` };
    });
    const id = String(++seq) + '-' + Date.now();
    if (files.length) pending.set(id, { root: folder, changed: result.changed, applied: false });
    // 권한 모드: 검사를 통과한 수정만 자동 적용 후보. 나머지는 미리보기 + 사용자 승인.
    const decision = files.length ? P.decideWrite(permission, { changed: result.changed, verdict: result.solved ? 'pass' : result.verdict, root: folder }) : { action: 'ask' };
    let applied = null;
    if (files.length && decision.action === 'allow') { const r = apply(id); if (r.ok) { applied = { written: r.written, backupDir: r.backupDir, auto: true }; say('자동 적용함 (모드: ' + permission + ') · 되돌리기 가능', 'ok'); } }
    else if (files.length && decision.action === 'ask' && permission !== 'ask') say('확인 필요: ' + decision.reason, 'warn');
    const text = summaryText({ request, solved: result.solved, files, verify: result.solved ? '컴파일 검사 통과' : '컴파일 검사 미통과(' + result.verdict + ')' });
    log(`agent run solved=${result.solved} verdict=${result.verdict} files=${files.length} usage=${JSON.stringify(result.usage)}`);
    return { text, agent: { id, solved: result.solved, verdict: result.verdict, attempts: result.attempts, files, usage: result.usage, applied, permission }, progress: lines };
  }


  // ---- 도구 사용형 ----
  const TOOL_SAY = {
    'scene.tree': () => '씬 보는 중', 'object.inspect': (a) => `${a.path || '오브젝트'} 살펴보는 중`, 'console.read': () => '콘솔 확인 중',
    'play.run': (a) => `플레이 확인 ${a.seconds || 4}초`, 'object.set': (a) => `값 변경: ${a.path || ''}`,
  };
  async function runWithTools({ folder, request, signal, permission, project, check, bridge, say, lines, seed, feature, effort, rules, askAmber, vision }) {
    // 12-06 작업 목록: 단계(원인 찾기 -> 수정 -> 컴파일 -> 플레이 확인 -> 마무리)와 기능 계획의 파일들. 바뀔 때마다 UI 에 보낸다.
    const tasks = [{ id: 'find', text: '원인 찾기', state: 'run' }, { id: 'edit', text: feature ? '코드 작성' : '수정', state: 'todo' }, { id: 'compile', text: bridge ? 'Unity 컴파일' : '컴파일 검사', state: 'todo' }, ...(bridge ? [{ id: 'play', text: '플레이로 확인', state: 'todo' }] : []), { id: 'done', text: '마무리', state: 'todo' }];
    const task = (id, st) => { const t = tasks.find((x) => x.id === id); if (!t || t.state === st) return; const order = tasks.indexOf(t); if (st === 'run' || st === 'ok') tasks.forEach((x, i) => { if (i < order && x.state === 'run') x.state = 'ok'; }); t.state = st; if (emitStep) emitStep({ kind: 'tasks', items: tasks.map((x) => ({ text: x.text, state: x.state })) }); };
    if (emitStep) emitStep({ kind: 'tasks', items: tasks.map((x) => ({ text: x.text, state: x.state })) });
    steerBox = [];
    say(bridge ? 'Unity 연결됨' : 'Unity 미연결: 파일만 고치는 모드', bridge ? 'ok' : 'warn'); let verifyText = bridge ? '' : '컴파일 검사 통과';
    const result = await runToolAgent({
      request, project, bridge, check, permission, root: folder, seed, effort, rules, askAmber, ...(vision !== undefined ? { vision: !!vision } : {}), takeSteer: () => (steerBox && steerBox.length ? steerBox.splice(0).join(' / ') : null), assets: listAssets(folder), docsDir: docsDirFor(folder), kbDoc, callModel: httpModel({ url: base, signal, kvKey: process.env.POLY_NO_KV ? undefined : folder, onKv: (e) => { if (e.type === 'kv-restore' && e.tokens) say(`프로젝트 기억 불러옴 (${e.tokens}토큰)`, 'ok'); } }), mode: feature ? 'feature' : 'patch', maxSteps: Number(process.env.POLY_MAX_STEPS) || (feature ? 14 : 10) + ({ medium: 2, high: 6 }[effort || process.env.POLY_EFFORT] || 0),
      approve: askUser ? (req) => askUser({ ...req, root: folder }) : undefined,
      onEvent: (ev, shot) => {
          if(ev.type==='final')selectCaptures(lines,ev.results);
          if(ev.type==='shot' && shot)return say('화면 캡처 확인','ok',{shot});
        if (ev.type === 'patch' || ev.type === 'set') task('edit', 'run');
        else if (ev.type === 'apply' || ev.type === 'check-fail') task('compile', 'run');
        else if (ev.type === 'compiled') task('compile', ev.ok ? 'ok' : 'run');
        else if (ev.type === 'play') task('play', (ev.errors || []).length ? 'run' : 'ok');
        else if (ev.type === 'final') { tasks.forEach((x) => { if (x.state === 'run') x.state = 'ok'; }); task('done', 'ok'); }
        else if (ev.type === 'plan') { (ev.create || []).concat(ev.modify || []).forEach((f) => tasks.splice(tasks.length - 1, 0, { id: 'f:' + f, text: f, state: 'todo' })); task('edit', 'run'); }
        if (ev.type === 'patch') (ev.files || []).forEach((f) => task('f:' + f, 'ok'));
        if (ev.type === 'critic') say(ev.ok ? '검토자 확인: 빠진 문제 없음' : '검토자가 다시 보라고 함: ' + (ev.missing || []).join(' / ').slice(0, 140), ev.ok ? 'ok' : 'warn');
        if (ev.type === 'steer') say('끼어든 지시 반영: ' + String(ev.text).slice(0, 80), 'ok');
        if (ev.type === 'step') say(`생각 중 ${ev.n}회차`, 'run', { step: ev.n, max: ev.max });
        else if (ev.type === 'tool') say((TOOL_SAY[ev.tool] || (() => ev.tool))(ev.args || {}));
        else if (ev.type === 'play') { verifyText = ev.summary; say('플레이 결과: ' + ev.summary, 'ok'); }
        else if (ev.type === 'set') say('변경됨: ' + (ev.changes || []).map((c) => `${c.what} ${JSON.stringify(c.from)}→${JSON.stringify(c.to)}`).join(', '), 'ok');
        else if (ev.type === 'plan') say('계획 승인됨: ' + (ev.summary || ''), 'ok');
        else if (ev.type === 'patch') say((feature ? '코드 작성: ' : '코드 수정: ') + ev.files.join(', '));
        else if (ev.type === 'check-fail') say(`컴파일 검사 실패: ${String(ev.diag).slice(0, 140)}`, 'err');
        else if (ev.type === 'apply') say('Unity에 적용 중');
        else if (ev.type === 'compiled') (ev.ok ? (verifyText = verifyText || 'Unity 컴파일 성공', say('Unity 컴파일 성공', 'ok')) : say('Unity 컴파일 오류 ' + (ev.errors || []).length + '개', 'err'));
        else if (ev.type === 'pending') say('승인 대기: ' + ev.files.join(', '), 'warn');
        else if (ev.type === 'tool-error') say(`${ev.tool} 오류: ${String(ev.message).slice(0, 100)}`, 'warn');
        else if (ev.type === 'final') say('완료: ' + ev.summary, 'ok');
        else if (ev.type === 'unity-dead') say('Unity 가 응답하지 않아 작업을 멈췄습니다. Unity 를 다시 연 뒤 다시 요청해 주세요.', 'err');
      },
    });
    steerBox = null;
    const all = { ...result.changed };
    const files = Object.keys(all).map((p) => {
      const d = lineDiff(project[p], all[p]);
      return { path: p, diff: d.text, added: d.added, removed: d.removed, why: `요청 "${request.slice(0, 60)}"에 따라 수정 (+${d.added} −${d.removed})` };
    });
    const sceneEdits = Object.entries(result.applied).filter(([k]) => k.startsWith('(scene)')).map(([k, v]) => ({ path: k.slice(8), changes: JSON.parse(v) }));
    const appliedCode = Object.keys(result.applied).filter((k) => !k.startsWith('(scene)'));
    const id = String(++seq) + '-' + Date.now();
    const original = {}; const created = []; for (const f of Object.keys(all)) { if (f in project) original[f] = project[f]; else created.push(f); }
    let fileApplied = null;
    if (!bridge) {
      // Unity 없음: 루프 안의 수정은 메모리에서만 했다. 예전 경로처럼 미리보기 + 권한 모드에 따라 파일에 쓴다(백업 포함).
      if (files.length) {
        pending.set(id, { root: folder, changed: all, applied: false });
        const decision = P.decideWrite(permission, { changed: all, verdict: result.solved ? 'pass' : 'unsolved', root: folder });
        if (decision.action === 'allow') { const r = apply(id); if (r.ok) { fileApplied = { written: r.written, backupDir: r.backupDir, auto: true }; say('자동 적용함 (모드: ' + permission + ') · 되돌리기 가능', 'ok'); } }
        else if (decision.action === 'ask' && permission !== 'ask') say('확인 필요: ' + decision.reason, 'warn');
      }
    } else if (result.pending) pending.set(id, { root: folder, changed: result.pending, applied: false, tool: true, bridge, original, created });
    else if (appliedCode.length) pending.set(id, { root: folder, changed: all, applied: true, tool: true, bridge, original, created, written: appliedCode });
    const text = summaryText({ request, solved: result.solved, final: result.final, files, sceneEdits, verify: verifyText, pending: !!result.pending || (!bridge && files.length > 0 && !fileApplied), feature, created });
    for (const e of result.trace) if (e.type === 'check-fail' || e.type === 'patch-fail') log('agent ' + e.type + ': ' + String(e.diag || e.message || '').replace(/\s+/g, ' ').slice(0, 300));
    log(`agent tools solved=${result.solved} steps=${result.trace.filter((e) => e.type === 'step').length} usage=${JSON.stringify(result.usage)} trace=${JSON.stringify(result.trace.map((e) => e.type + (e.tool ? ':' + e.tool : '')))}`);
    return { text, agent: { id, solved: result.solved, verdict: result.solved ? 'pass' : 'unsolved', attempts: [], files, usage: result.usage, applied: !bridge ? fileApplied : appliedCode.length ? { written: appliedCode, backupDir: 'Unity', auto: true } : null, permission, tools: result.trace, sceneEdits }, progress: lines, trace: result.trace, msgs: result.msgs };
  }

  // ---- 12-07 프로젝트 에이전트(웹·일반 폴더): 읽기·찾기·수정·명령(승인)·서버·페이지 확인. 수정은 미리보기 -> 적용 ----
  const PROJ_SAY = { list: (a) => `파일 목록: ${a.dir || '/'}`, read: (a) => `읽는 중: ${a.path || ''}`, search: (a) => `찾는 중: ${a.text || a.query || ''}`, run: (a) => `명령 승인 요청: ${a.command || ''}`, serve: (a) => (a.command ? `개발 서버 승인 요청: ${a.command}` : '로컬 서버 띄우는 중'), check: () => '페이지 열어 확인 중' };
  async function runProject({ folder, request, readOnly=false, design=false, signal, permission = P.DEFAULT_MODE, rules, runCommand, startServer, checkPage, netClosed, maxSteps, mcp, vision }) {
    const lines = [];
    const say = (t, kind = 'run', extra) => { lines.push({ kind, text: t, ...(extra || {}) }); if (emitStep) emitStep({ kind, text: t, ...(extra || {}) }); else emit(t + '\n\n'); };
    const tasks = readOnly ? [{ id:'look', text:'폴더 조사', state:'run' },{ id:'done', text:'정리', state:'todo' }] : [{ id: 'look', text: '살펴보기', state: 'run' }, { id: 'edit', text: '수정', state: 'todo' }, { id: 'verify', text: '확인', state: 'todo' }, { id: 'done', text: '마무리', state: 'todo' }];
    const task = (id, st) => { const t = tasks.find((x) => x.id === id); if (!t || t.state === st) return; const order = tasks.indexOf(t); tasks.forEach((x, i) => { if (i < order && x.state === 'run') x.state = 'ok'; }); t.state = st; if (emitStep) emitStep({ kind: 'tasks', items: tasks.map((x) => ({ text: x.text, state: x.state })) }); };
    if (emitStep) emitStep({ kind: 'tasks', items: tasks.map((x) => ({ text: x.text, state: x.state })) });
    say('프로젝트 읽는 중');
    await ensureModel();
    steerBox = [];
    let result, lastUsage;
    const call = httpModel({ url: base, signal });
    try {
      result = await PA.runProjectAgent({
        folder, request, readOnly, design, signal, rules, netClosed, maxSteps: maxSteps || Number(process.env.POLY_MAX_STEPS) || 16,
        async callModel(messages, options) {
          const response = await call(messages, options);
          const usage = response.usage;
          lastUsage = Number.isFinite(usage?.prompt_tokens) && Number.isFinite(usage?.completion_tokens)
            ? {promptTokens:usage.prompt_tokens, completionTokens:usage.completion_tokens} : undefined;
          if (lastUsage) emitStep?.({kind:'usage', ...lastUsage});
          return response;
        },
        approve: askUser ? (req) => askUser({ ...req, root: folder }) : async () => false,
        runCommand, startServer, checkPage, mcp, vision: !!vision, takeSteer: () => (steerBox && steerBox.length ? steerBox.splice(0).join(' / ') : null),
        onEvent: (ev, shot) => {
          if(ev.type==='final')selectCaptures(lines,ev.results);
          if(ev.type==='shot' && shot)return say('화면 캡처 확인','ok',{shot});
          if (ev.type === 'step') say(`생각 중 ${ev.n}회차`, 'run', { step: ev.n, max: ev.max });
          else if (ev.type === 'tool') say((PROJ_SAY[ev.tool] || (() => ev.tool))(ev.args || {}));
          else if (ev.type === 'patch') { task('edit', 'run'); say((ev.created ? '새 파일: ' : '수정: ') + ev.files.join(', '), 'ok'); }
          else if (ev.type === 'patch-fail') say('수정이 맞지 않아 다시 시도: ' + String(ev.message).slice(0, 120), 'warn');
          else if (ev.type === 'run') say('실행: ' + ev.command);
          else if (ev.type === 'ran') say(`명령 끝남 (코드 ${ev.code})`, ev.code === 0 ? 'ok' : 'warn');
          else if (ev.type === 'serve') say('서버: ' + ev.url, 'ok');
          else if (ev.type === 'mcp') say(`연결된 도구: ${ev.server} · ${ev.name}`, 'ok');
          else if (ev.type === 'check') { task('verify', ev.errors ? 'run' : 'ok'); say(ev.errors ? `페이지 오류 ${ev.errors}개` : '페이지 확인: 콘솔 오류 없음', ev.errors ? 'warn' : 'ok'); }
          else if (ev.type === 'tool-error') say(`${ev.tool} 실패: ${String(ev.message).slice(0, 100)}`, 'warn');
          else if (ev.type === 'steer') say('끼어든 지시 반영: ' + String(ev.text).slice(0, 80), 'ok');
          else if (ev.type === 'final') { tasks.forEach((x) => { if (x.state === 'run') x.state = 'ok'; }); task('done', 'ok'); }
        },
      });
    } finally { steerBox = null; }
    if (design && Object.keys(result.changed).some(file => !designFiles.includes(file))) {
      throw new Error('앱 설정과 지정된 스타일 파일만 수정할 수 있어요.');
    }
    if (design && Object.hasOwn(result.changed,'interface.json')) parseOptions(result.changed['interface.json']);
    const files = Object.keys(result.changed).map((p) => { const d = lineDiff(result.original[p] || '', result.changed[p]); return { path: p, diff: d.text, added: d.added, removed: d.removed, why: result.original[p] == null ? '새 파일' : `요청 "${request.slice(0, 60)}"에 따라 수정 (+${d.added} −${d.removed})` }; });
    const id = String(++seq) + '-' + Date.now();
    let applied = null;
    if (files.length) {
      pending.set(id, { root: folder, changed: result.changed, applied: false, project: true, design, original: result.original });
      const decision = P.decideWrite(permission, { changed: result.changed, verdict: result.solved ? 'pass' : 'unsolved', root: folder, project: true });
      if (!design && decision.action === 'allow') { const r = apply(id); if (r.ok) { applied = { written: r.written, backupDir: r.backupDir, auto: true }; say('자동 적용함 (모드: ' + permission + ') · 되돌리기 가능', 'ok'); } }
    }
    const created = files.filter((f) => result.original[f.path] == null).map((f) => f.path);
    const head = files.length ? '' : (result.final ? '' : '끝까지 마치지 못했습니다.\n');
    const text = head + (result.final || (files.length ? '수정안을 만들었지만 끝내기 전에 단계가 다 됐습니다. 아래 변경을 확인해 주세요.' : '바꾼 파일이 없습니다.')) +
      (files.length ? `\n바뀐 파일: ${files.map((f) => f.path + (created.includes(f.path) ? ' (새 파일)' : ` (+${f.added} −${f.removed})`)).join(', ')}` : '') +
      (files.length && !applied ? '\n아직 파일에 쓰지 않았습니다. [적용]을 누르면 씁니다.' + (result.servedUrl ? ' 미리 보기에는 적용 전 모습이 이미 보입니다.' : '') : '');
    log(`project agent solved=${result.solved} files=${files.length} usage=${JSON.stringify(result.usage)} trace=${JSON.stringify(result.trace.map((e) => e.type + (e.tool ? ':' + e.tool : '')))}`);
    return { text, lastUsage, agent: { id, design, solved: result.solved, verdict: result.solved ? 'pass' : 'unsolved', attempts: [], files, usage: result.usage, applied, permission, tools: result.trace }, progress: lines, servedUrl: result.servedUrl, changed: result.changed };
  }

  // 사용자가 적용을 눌렀을 때만 호출된다. 같은 수정안을 두 번 쓰지 않는다.
  function apply(id) {
    const p = pending.get(id);
    if (!p) return { error: '적용할 수정안이 없습니다(이미 적용했거나 앱을 다시 시작했습니다).' };
    if (p.applied) return { error: '이미 적용했습니다.' };
    if (p.design) {
      for (const file of Object.keys(p.changed)) {
        const target = path.join(p.root, file);
        if (fs.lstatSync(target).isSymbolicLink() || fs.readFileSync(target, 'utf8') !== p.original[file]) {
          return {error:'디자인 파일이 변경됐어요. 최신 파일로 다시 요청해 주세요.'};
        }
      }
    }
    const safe = P.decideManualApply(p.changed, { project: !!p.project }); if (!safe.ok) return { error: safe.reason };
    if (p.tool) return p.bridge.codeApply(p.changed).then((a) => { p.applied = true; p.written = Object.keys(p.changed); return { ok: true, written: p.written, backupDir: 'Unity(' + (a.ok ? '컴파일 성공' : '컴파일 오류 ' + a.errors.length + '개') + ')' }; }).catch((e) => ({ error: e.message }));
    const backupDir = path.join(p.root, '.polychrome_backup', new Date().toISOString().replace(/[:.]/g, '-'));
    const written = p.project ? PA.writeProjectFiles(p.root, p.changed, { backupDir }) : T.writeFiles(p.root, p.changed, { backupDir });
    p.applied = true; p.backupDir = backupDir; p.written = written;
    return { ok: true, written, backupDir };
  }

  // 되돌리기: 백업해 둔 원본으로 복원한다. 새로 만든 파일(백업 없음)은 삭제하지 않고 알려만 준다.
  function revert(id) {
    const p = pending.get(id);
    if (!p || !p.applied) return { error: '되돌릴 적용 기록이 없습니다.' };
    if (p.tool) {
      const moved = [];
      const dir = path.join(p.root, '.polychrome_backup', 'created-' + Date.now());
      for (const rel of p.created || []) { const f = path.join(p.root, rel); if (fs.existsSync(f)) { const to = path.join(dir, rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(f, to); try { if (fs.existsSync(f + '.meta')) fs.renameSync(f + '.meta', to + '.meta'); } catch { /* ignore */ } moved.push(rel); } }
      const back = Object.keys(p.original).length ? p.bridge.codeApply(p.original) : Promise.resolve({});
      return back.then(() => { p.applied = false; return { ok: true, restored: Object.keys(p.original), keptNewFiles: moved.length ? ['새 파일 ' + moved.length + '개는 .polychrome_backup 로 옮김'] : [] }; }).catch((e) => ({ error: e.message }));
    }
    const restored = [], kept = [];
    for (const rel of p.written) {
      const b = path.join(p.backupDir, rel);
      if (fs.existsSync(b)) { fs.copyFileSync(b, path.join(p.root, rel)); restored.push(rel); } else kept.push(rel);
    }
    p.applied = false;
    return { ok: true, restored, keptNewFiles: kept };
  }

  const discard = (id) => pending.delete(id);
  return { run, runProject, apply, revert, discard, pending, steer };
}

module.exports = { summaryText, findUnityData, docsDirFor, createAgent, isUnityProject, wantsAgent, lineDiff };
