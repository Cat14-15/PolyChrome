'use strict';
// 도구 사용형 에이전트 루프: 모델이 매 턴 "도구 호출(JSON) / 코드 수정 블록 / 종료(final)" 중 하나를 고르고, 결과를 받아 다시 고른다.
// 코드 수정은 기존 방식: 패치 적용 -> 컴파일 검사(check) -> Unity 에 code.apply(컴파일 대기) -> 필요하면 play.run 으로 확인.
// 모든 도구 호출·쓰기는 공통 권한 정책(policy.js)을 거친다.
const T = require('./tools');
const UD = require('./unitydocs');
const P = require('../policy');
const { summarizePlay } = require('./bridge');

const TOOL_INSTR =
  'You are a Unity assistant connected to a live Unity Editor. Fix the problem described in the request.\n' +
  'Each turn reply with EXACTLY ONE action and nothing else:\n' +
  'A) A tool call, one JSON object on one line, e.g. {"tool":"scene.tree","args":{}}\n' +
  '   Tools:\n' +
  '   scene.tree {}                      - list scene objects: path, tag, layer, active, components\n' +
  '   object.inspect {"path":"Player"}   - serialized values of every component on one object (path from scene.tree)\n' +
  '   console.read {}                    - recent console messages and errors\n' +
  '   play.run {"seconds":4,"watch":[{"path":"Player","component":"Health","member":"Current"}]}\n' +
  '                                      - run the game for N seconds; reports watched values (member = field or property name, private is fine) over time and console errors\n' +
  '   object.set {"path":"Player","tag":"Player"}   - change a scene value (also "layer", "active", or "component"+"property"+"value" for a serialized field); undoable\n' +
  '       component fields: {"path":"Enemy1","component":"EnemyAI","property":"attackDamage","value":10}; enable/disable a component: "property":"m_Enabled","value":true; collider flag: "property":"m_IsTrigger"\n' +
  '       reference fields (null/empty references): "value":"Player" (scene object path) or "Assets/Prefabs/Enemy.prefab" (asset); "" clears. Prefab assets work in object.inspect/object.set too: "path":"Assets/Prefabs/Enemy.prefab"\n' +
  '       data assets (ScriptableObject .asset files): object.inspect {"path":"Assets/Data/Coin.asset"} lists its values; object.set {"path":"Assets/Data/Coin.asset","property":"value","value":5} changes one (a backup copy is kept). Use it when the symptom is a wrong data value rather than code.\n' +
  '   settings.get {}                    - project physics settings: layer names, which layer pairs do NOT collide, gravity\n' +
  '   settings.set {"what":"layer_collision","a":"Player","b":"Pickup","collide":true}  - turn collision between two layers on/off (also {"what":"gravity","value":[0,-9.81,0]}); changes ProjectSettings so the user is asked first. Use when objects pass through each other / triggers never fire although colliders, triggers and scripts look right.\n' +
  'B) Code edit blocks (use this to change C# scripts):\n' +
  'FILE: <filename>\n<<<<<<< SEARCH\n<a few original lines, copied exactly>\n=======\n<the replacement lines>\n>>>>>>> REPLACE\n' +
  '   SEARCH must match the current file text exactly (changed lines plus 1-2 lines of context). Your edit is compiled automatically and you get the result.\n' +
  'C) When the problem is fixed and verified, reply {"final":"one sentence about what you fixed"}.\n' +
  'Guidance: FIRST read the script code shown below: many bugs are visible right there (a wrong comparison, a missing line, a wrong value) - if you can see the cause, edit it immediately without calling tools. If the symptom might come from scene setup (a tag, a missing component, a wrong value) check the scene or console first. ' +
  'If the cause is in a script, edit it. After a fix, verify with play.run when the behaviour can be observed. Prefer the smallest change. Do not use a tool twice with the same arguments.\n';

// 기능 만들기 모드(mode:'feature'): 계획 -> (승인) -> 새 파일 생성/기존 파일 수정 -> 컴파일 -> play.run 확인.
const FEATURE_INSTR =
  'FEATURE MODE: the user asks for a NEW feature. Work in this order, one action per turn:\n' +
  '1) PLAN: reply {"plan":{"summary":"one sentence","create":["Assets/Scripts/X.cs"],"modify":["Assets/Scripts/Y.cs"]}} listing every file you will create or modify. Keep it small.\n' +
  '2) CREATE a new script with a NEWFILE block (full file content):\n' +
  'NEWFILE: Assets/Scripts/X.cs\n<<<<<<< CONTENT\n<full C# file>\n>>>>>>> END\n' +
  '   Modify existing scripts with the usual SEARCH/REPLACE blocks.\n' +
  '3) You cannot add components or objects to the scene. Make a new script bootstrap itself at runtime, e.g. a static method with [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)] that creates its GameObject (or finds and extends existing objects). UI: use OnGUI or a runtime-created canvas.\n' +
  '   Cover EVERY part of the request before finishing: if it asks for a menu/UI/message, draw something visible (OnGUI with GUI.Box/GUI.Button/GUI.Label is simplest); if it says "again"/"back", implement the reverse action too; keep all existing behavior unchanged (change existing lines only when unavoidable, and never drop an existing axis/term).\n' +
  '   The result must work the moment the game starts WITHOUT any scene editing: whatever new thing you define (item, enemy, UI, manager) must also be created at runtime from a [RuntimeInitializeOnLoadMethod(AfterSceneLoad)] static method, e.g. spawn an item with GameObject.CreatePrimitive near the player (FindFirstObjectByType<PlayerController>().transform.position + offset) and add your component to it.\n' +
  '   Example bootstrap inside the same MonoBehaviour class (copy this shape): [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)] static void Spawn() { var go = GameObject.CreatePrimitive(PrimitiveType.Sphere); go.name = "Pickup"; go.GetComponent<Collider>().isTrigger = true; go.AddComponent<MyClass>(); var pl = Object.FindFirstObjectByType<PlayerController>(); go.transform.position = (pl != null ? pl.transform.position : Vector3.zero) + new Vector3(3f, 0.5f, 0f); }  Trigger events need a Rigidbody on one side (the player has one).\n' +
  '   Ground checks: Physics.CheckSphere/Raycast from the player can hit the players own collider; use a short Raycast down from slightly above the feet, or OnCollisionStay.\n' +
  '4) After it compiles, verify with play.run (watch relevant values, check no console errors), then reply {"final":"..."}.\n';

// ---- 큰 프로젝트 모드(12-05): 파일을 통째로 넣지 않고 '목차 + 관련 조각'을 보여 주고, 모델이 code.search / code.read 로 직접 찾아 읽는다.
const BIG_INSTR =
  'LARGE PROJECT: only an outline and some relevant code pieces are shown below, not whole files. Two more tools read code (no Unity needed):\n' +
  '   code.search {"query":"Capacity"}            - find lines containing the text in all scripts (case-insensitive); search English identifiers, not Korean\n' +
  '   code.read {"path":"FishGame.cs","line":120}  - show 80 lines of a script starting near that line (add "lines":N up to 160)\n' +
  '   Before editing, make sure you have seen the exact current text (in a piece below or via code.read). SEARCH text must be copied exactly from what you saw, without line numbers.\n';
const DECL = /^\s{0,8}(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|sealed|readonly|const|override|abstract|virtual|partial|async|unsafe|new)\s+)*(?:class|struct|enum|interface|void|bool|int|long|float|double|string|object|var|[A-Z][A-Za-z0-9_]*(?:<[^>]*>)?(?:\[\])?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(|=>|\{|;|=)/;
const CTRL = /^\s*(if|for|foreach|while|switch|return|else|case|using|namespace|catch|try|throw|new|do)\b/;
function outlineOf(text) {
  const out = []; const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) { const ln = lines[i]; if (CTRL.test(ln)) continue; const m = DECL.exec(ln); if (m && !out.some((x) => x.n === m[1])) out.push({ n: m[1], l: i + 1 }); }
  return out;
}
function chunksOf(files, size = 40) {
  const ch = [];
  for (const [f, txt] of Object.entries(files)) {
    const L = String(txt).split('\n');
    for (let i = 0; i < L.length; i += size) ch.push({ f, from: i + 1, to: Math.min(L.length, i + size), text: L.slice(i, i + size).join('\n') });
  }
  return ch;
}
function buildBigPrompt({ files, request, assets, budget = 7000, feature }) {
  const ol = Object.entries(files).map(([f, t]) => '// ' + f + ' (' + String(t).split('\n').length + ' lines): ' + outlineOf(t).map((x) => x.n + ':' + x.l).join(' ')).join('\n');
  const ch = chunksOf(files); const idx = T.makeIndex(Object.fromEntries(ch.map((c, i) => [String(i), c.text])));
  const q = T.expandQuery ? T.expandQuery(request) : request;
  const ranked = ch.map((c, i) => [i, T.bm25(idx, q, String(i))]).sort((a, b) => b[1] - a[1]);
  const pick = []; let used = 0;
  for (const [i, sc] of ranked) { if (sc <= 0) break; const c = ch[i]; const t = T.tok(c.text); if (used + t > budget) continue; pick.push(c); used += t; if (used > budget * 0.95) break; }
  pick.sort((a, b) => (a.f === b.f ? a.from - b.from : a.f < b.f ? -1 : 1));
  const pieces = pick.map((c) => '// ' + c.f + ' lines ' + c.from + '-' + c.to + '\n' + c.text).join('\n');
  const as = assets && assets.length ? '\n\nData asset files (ScriptableObject etc., use object.inspect/object.set with this path): ' + assets.join(', ') : '';
  return TOOL_INSTR + BIG_INSTR + (feature ? FEATURE_INSTR : '') + as + '\n\nOutline (file: member:line ...):\n' + ol + '\n\nRelevant code pieces (by keyword match, may miss the bug; use code.search/code.read):\n' + pieces + '\n\nRequest: ' + request;
}
function codeSearch(files, query) {
  const q = String(query || '').trim().toLowerCase(); if (q.length < 2) return 'Give a longer query.';
  const out = [];
  for (const [f, txt] of Object.entries(files)) String(txt).split('\n').forEach((ln, i) => { if (out.length < 30 && ln.toLowerCase().includes(q)) out.push(f + ':' + (i + 1) + ': ' + ln.trim().slice(0, 180)); });
  return out.length ? out.join('\n') : 'No line contains "' + query + '".';
}
function codeRead(files, args, target) {
  const f = target(String(args.path || args.file || '')); if (!f) return 'No such script: ' + (args.path || '') + '. Paths are in the outline.';
  const L = String(files[f]).split('\n'); const n = Math.max(10, Math.min(160, Number(args.lines) || 80));
  let start = Math.max(1, Number(args.line) || 1);
  if (args.symbol) { const sym = String(args.symbol).replace(/[^A-Za-z0-9_]/g, ''); const k = L.findIndex((ln) => ln.includes(sym) && DECL.test(ln)); if (k >= 0) start = Math.max(1, k + 1 - 5); }
  const end = Math.min(L.length, start + n - 1);
  return '// ' + f + ' lines ' + start + '-' + end + ' of ' + L.length + '\n' + L.slice(start - 1, end).map((ln, i) => String(start + i).padStart(4) + '| ' + ln).join('\n') + '\n(Line numbers are for reference only; do not put them in SEARCH.)';
}

// 바뀐 줄만 간단히(- 원래 / + 새 줄). 파일마다 최대 40줄.
function diffLines(original, cur) {
  const out = [];
  for (const f of Object.keys(cur)) {
    if (cur[f] === original[f]) continue;
    const a = String(original[f] || '').split('\n'), b = String(cur[f]).split('\n');
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let ea = a.length - 1, eb = b.length - 1; while (ea >= i && eb >= i && a[ea] === b[eb]) { ea--; eb--; }
    const ctxFrom = Math.max(0, i - 3); const lines = [];
    for (let k = ctxFrom; k < i; k++) lines.push('  ' + a[k]);
    for (let k = i; k <= ea; k++) lines.push('- ' + a[k]);
    for (let k = i; k <= eb; k++) lines.push('+ ' + b[k]);
    for (let k = eb + 1; k < Math.min(b.length, eb + 4); k++) lines.push('  ' + b[k]);
    out.push('// ' + f + (lines.length > 40 ? ' (first 40 lines of the change)' : '') + '\n' + lines.slice(0, 40).join('\n'));
  }
  return out.join('\n');
}

// 12-05 Unity 문서 창고(unity.doc): 켜졌을 때만 도구 목록에 붙인다.
const DOCS_INSTR = '   unity.doc {"query":"Rigidbody.AddForce"}  - Unity API reference (signature, what it does, requirements); works without Unity. Use it when unsure how a Unity API or message (OnTriggerEnter, ...) behaves.\n';
const ASK_INSTR = '   ask.amber {"question":"..."}  - ask Amber, a research helper with web access, about a Unity/C# API, an error message or a fact you are unsure of; returns a short answer with sources. Use at most 2 times, only when the code shown is not enough.\n';
// 12-06 g6 실패 4개 중 3개: 씬 설정(꺼진 컴포넌트, 비어 있는 LayerMask, 트리거 아닌 콜라이더)이 원인인데 코드로 우회했다.
const SCENE_RULE = '   SCENE SETTINGS RULE: when a symptom comes from a scene/prefab value (a disabled component, a LayerMask that is Nothing/0, a collider that should be a trigger, a missing reference, a zero speed), fix that value with object.set. Do NOT add code that works around or ignores a serialized setting (no "mask == 0 ? ~0", no forcing isTrigger in Awake, no extra branches that skip the field). Do not change values the request did not mention.' + String.fromCharCode(10);
function withSceneRule(prompt, on) { return on ? prompt.replace('B) Code edit blocks', SCENE_RULE + 'B) Code edit blocks') : prompt; }
function withAsk(prompt, on) { return on ? prompt.replace('B) Code edit blocks', ASK_INSTR + 'B) Code edit blocks') : prompt; }
function withDocs(prompt, on) { return on ? prompt.replace('B) Code edit blocks', DOCS_INSTR + 'B) Code edit blocks') : prompt; }
function buildToolPrompt({ files, targets, context, request, feature, assets }) {
  const ctx = context.length ? '\n\nOther project files (reference):\n' + context.map((f) => '// ' + f + '\n' + files[f]).join('\n') : '';
  const tg = targets.map((f) => '// ' + f + '\n' + files[f]).join('\n');
  const as = assets && assets.length ? '\n\nData asset files (ScriptableObject etc., use object.inspect/object.set with this path): ' + assets.join(', ') : '';
  return TOOL_INSTR + (feature ? FEATURE_INSTR : '') + as + ctx + '\n\nMain files (you may edit these and any other file shown above):\n' + tg + '\n\nRequest: ' + request;
}

// 응답에서 JSON 객체 하나를 꺼낸다(코드 펜스·앞뒤 설명 허용).
function extractJsonAt(text, s) {
  let depth = 0, inStr = false, esc = false;
  for (let i = s; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { try { return JSON.parse(text.slice(s, i + 1)); } catch { return null; } }
  }
  return null;
}
function extractJson(text) {
  // 첫 '{' 만 보면 설명 글 속 코드({ ... })에 막힌다: 모든 '{' 후보를 훑어 tool/final 이 있는 첫 JSON 을 쓴다(없으면 첫 JSON).
  let first = null;
  for (let s = text.indexOf('{'); s >= 0; s = text.indexOf('{', s + 1)) {
    const j = extractJsonAt(text, s);
    if (j && typeof j === 'object') { if (typeof j.tool === 'string' || typeof j.final === 'string') return j; if (!first) first = j; }
  }
  return first;
}
const TOOL_NAMES = ['scene.tree', 'object.inspect', 'console.read', 'play.run', 'object.set', 'settings.get', 'settings.set'];
function parseNewFiles(text) {
  const out = {}; const re = /NEWFILE:\s*(\S+)\s*\n<<<<<<< CONTENT\n([\s\S]*?)\n?>>>>>>> END/g; let m;
  while ((m = re.exec(text))) out[m[1].trim()] = m[2].replace(/\s+$/, '') + '\n';
  return out;
}
function parseAction(text) {
  const nf = text.includes('NEWFILE:') ? parseNewFiles(text) : null;
  if (nf && Object.keys(nf).length) return { kind: 'create', files: nf, text };
  { const j0 = text.includes('"plan"') ? extractJson(text) : null; if (j0 && j0.plan && typeof j0.plan === 'object') return { kind: 'plan', plan: j0.plan }; }
  if (text.includes('<<<<<<< SEARCH')) return { kind: 'patch', text };
  const j = extractJson(text);
  if (j && typeof j.final === 'string') return { kind: 'final', summary: j.final, ...(Array.isArray(j.results)?{results:j.results}:{}) };
  if (j && typeof j.tool === 'string') return { kind: 'tool', tool: j.tool, args: j.args && typeof j.args === 'object' ? j.args : {} };
  // 도구 이름 + 인자 JSON 만 쓴 경우: play.run {"seconds":5}  /  console.read
  const m = /^\s*`{0,3}\s*(scene\.tree|object\.inspect|console\.read|play\.run|object\.set)\b\s*(\{[\s\S]*)?/.exec(text);
  if (m) { const args = m[2] ? extractJsonAt(m[2], 0) : null; return { kind: 'tool', tool: m[1], args: args && typeof args === 'object' ? args : {} }; }
  return { kind: 'invalid' };
}

// ---- 관찰 결과를 모델에 줄 짧은 글로 ----
const clip = (s, n = 3500) => (s.length > n ? s.slice(0, n) + '\n…(잘림)' : s);
function fmtTree(r) {
  const out = []; const walk = (n, d) => { out.push(`${'  '.repeat(d)}${n.path} [tag=${n.tag}, layer=${n.layer_name || n.layer}${n.active ? '' : ', INACTIVE'}] ${(n.components || []).join(', ')}`); (n.children || []).forEach((c) => walk(c, d + 1)); };
  (r.roots || []).forEach((n) => walk(n, 0)); return `scene ${r.scene}${r.truncated ? ' (truncated)' : ''}\n` + out.join('\n');
}
function fmtInspect(r) {
  const lines = [`${r.path} tag=${r.tag} layer=${r.layer} active=${r.activeSelf}`];
  for (const c of r.components || []) {
    const props = Object.entries(c.properties || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
    lines.push(`- ${c.type}${c.enabled === false ? ' (disabled)' : ''}${c.isTrigger ? ' (trigger)' : ''}: ${props}`);
  }
  return lines.join('\n');
}
function fmtConsole(r) { return (r.entries || []).length ? r.entries.map((e) => `[${e.level}] ${e.message}${e.level === 'error' ? ' | ' + (e.stack || '').split('\n').slice(0, 2).join(' / ') : ''}`).join('\n') : '(콘솔이 비어 있음)'; }
function fmtPlay(st) {
  const s = st.samples || []; const rows = s.map((x) => `t=${x.t}: ` + Object.entries(x.values || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', '));
  const pick = rows.length > 8 ? [...rows.slice(0, 3), '…', ...rows.slice(-4)] : rows;
  return `play result — ${summarizePlay(st)}\n` + pick.join('\n') + ((st.errors || []).length ? '\nerrors:\n' + st.errors.join('\n') : '');
}

/**
 * runToolAgent({
 *   request, project, bridge, callModel, check(files)->{verdict,diag}, permission, approve?(req)->Promise<bool>,
 *   maxSteps=10, slot=0, seed=1, ctxTokens=10500, targets?, onEvent?
 * }) -> { solved, final, steps, trace[], applied: {file:text}, pending: {file:text}|null, usage }
 *  - 코드 수정이 policy 상 'ask' 인데 approve 가 없으면 pending 으로 돌려주고 멈춘다(앱이 미리보기로 보여 줌).
 */
function ledgerText(items, focus) {
  const NL = String.fromCharCode(10);
  return 'PROBLEM LIST (fix them ONE AT A TIME; the system tracks progress):' + NL + items.map((x, i) => (i < focus ? '[done] ' : i === focus ? '[NOW]  ' : '[todo] ') + (i + 1) + ') ' + x).join(NL) +
    NL + 'Work only on the [NOW] problem. When it is fixed and verified, reply {"final":"..."}; the system will then give you the next problem.';
}
// ---- 12-05 기억 압축 ----
// 모델에게 요약을 시키지 않고(느리고 작은 모델은 빠뜨린다) 실제 기록(trace)과 현재 파일 상태로 '작업 기록'을 만든다.
// 남기는 것: 첫 질문(프로젝트·요청), 작업 기록, 바뀐 파일의 현재 본문, 최근 2왕복. 버리는 것: 오래된 관찰 원문, 오래된 화면.
const msgTok = (m) => (Array.isArray(m.content) ? m.content.reduce((n, c) => n + (c.type === 'text' ? T.tok(c.text) : 400), 0) : T.tok(String(m.content || '')));
function workLog(trace, cur, original) {
  const L = [];
  for (const e of trace) {
    if (e.type === 'tool') L.push('- looked: ' + e.tool + ' ' + JSON.stringify(e.args || {}).slice(0, 80));
    else if (e.type === 'patch') L.push('- edited: ' + (e.files || []).join(', '));
    else if (e.type === 'compiled') L.push(e.ok ? '  compiled OK' : '  compile FAILED: ' + String((e.errors || [])[0] || '').slice(0, 120));
    else if (e.type === 'patch-fail') L.push('- edit rejected: ' + String(e.message || '').slice(0, 120));
    else if (e.type === 'set') L.push('- set ' + e.path + ': ' + (e.changes || []).map((c) => (c.what || c.member || '') + ' ' + JSON.stringify(c.from) + '->' + JSON.stringify(c.to)).join(', ').slice(0, 160));
    else if (e.type === 'play') L.push('- play: ' + String(e.summary || '').slice(0, 200));
    else if (e.type === 'plan') L.push('- plan: ' + String(e.summary || '').slice(0, 160));
    else if (e.type === 'tool-error') L.push('- tool error ' + e.tool + ': ' + String(e.message || '').slice(0, 100));
  }
  const ch = Object.keys(cur).filter((f) => cur[f] !== original[f]);
  return 'WORK LOG (older steps were compressed to save memory; this is what already happened):\n' + L.slice(-40).join('\n') +
    (ch.length ? '\n\nCURRENT text of files you changed (edit against THIS text):\n' + ch.map((f) => '// ' + f + '\n' + clip(String(cur[f]), 6000)).join('\n') : '');
}
function compactMsgs(msgs, { limit, trace, cur, original, step, ev = () => {} }) {
  const total = msgs.reduce((n, m) => n + msgTok(m), 0);
  if (total <= limit || msgs.length < 6) return msgs;
  let k = msgs.length - 4; if (msgs[k].role !== 'assistant') k++;          // 꼬리는 assistant 로 시작(역할 번갈아)
  const head = typeof msgs[0].content === 'string' ? msgs[0].content.replace(/\n\nWORK LOG \(older steps[\s\S]*$/, '') : msgs[0].content;
  const out = [{ role: 'user', content: head + '\n\n' + workLog(trace, cur, original) }, ...msgs.slice(k)];
  ev({ type: 'compact', step, before: total, after: out.reduce((n, m) => n + msgTok(m), 0) });
  return out;
}

async function runToolAgent(o) {
  const { request, project, bridge, callModel, check, permission = 'ask', approve, maxSteps = 10, slot = 0, seed = 1, ctxTokens = 10500, onEvent = () => {} } = o;
  const sel = T.selectFiles(project, request, { targets: o.targets, nTargets: o.nTargets || 3, ctxTokens });
  const original = { ...project }; let cur = { ...project };           // 수정은 전체 프로젝트 상태에 누적
  const projTok = Object.values(project).reduce((n, t) => n + T.tok(String(t)), 0);
  const BIG = o.big !== undefined ? !!o.big : (process.env.POLY_BIG === '0' ? false : process.env.POLY_BIG === '1' || projTok > (Number(process.env.POLY_BIG_TOK) || 14000));
  const DOCS = (o.docsDir || typeof o.kbDoc === 'function') && (o.docs !== undefined ? !!o.docs : process.env.POLY_DOCS === '1');
  // 12-07 unity.doc = Unity 설치 폴더 XML(+메시지 표) 이름 찾기 + 자료 창고(kb) 찾기를 합쳐서 돌려준다
  const docLookup = (q) => { const a = o.docsDir ? UD.search(o.docsDir, q) : ''; let b = ''; try { b = typeof o.kbDoc === 'function' ? o.kbDoc(String(q || '')) : ''; } catch { /* 창고 없음 */ } return [a, b && 'From the knowledge store:\n' + b].filter(Boolean).join('\n\n') || 'Unity API docs are not available on this computer.'; };
  const ASK = typeof o.askAmber === 'function'; let asks = 0;
  const SCENE = o.sceneRule !== undefined ? !!o.sceneRule : process.env.POLY_SCENERULE !== '0'; // 12-06 g6 s8001: 12/16 -> 14/16 (기본 켬)
  let msgs = [{ role: 'user', content: withSceneRule(withAsk(withDocs(BIG ? buildBigPrompt({ files: project, request, assets: o.assets, feature: o.mode === 'feature' }) : buildToolPrompt({ files: project, targets: sel.targets, context: sel.context, request, feature: o.mode === 'feature', assets: o.assets }), DOCS), ASK), SCENE && !!o.bridge) }];
  let codeReads = 0;
  const NLC = String.fromCharCode(10); const trace = []; const usage = { gens: 0, genTokens: 0, promptTokens: 0, cachedTokens: 0 };
  const seen = new Set(); let applied = {}; let pending = null; let final = null; let lastPatchOk = false; let verified = false;
  let planned = false; let idle = 0; let inv = 0; let verifyNags = 0; let bootNags = 0; let noChangeNags = 0; let lastDiag = null; const regressSeen = new Set(); let playSeq = -1; let changeSeq = 0; let lastPlay = null; const failed = new Map(); const summaryBits = [];
  const ev = (e, shot) => { trace.push(e); try { onEvent(e, shot); } catch { /* ui error */ } };
  const whyOf = (t) => String(t || '').replace(/```[\s\S]*?```/g, '').replace(/<<<<<<<[\s\S]*/, '').replace(/\{[\s\S]*\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const target = (f) => (f in cur ? f : Object.keys(cur).find((k) => k.endsWith('/' + f) || k === f));
  // 12-05 생각 길이 자동 조절(POLY_ADAPTIVE_THINK="짧게,길게" 예 "192,768"): 첫 단계와 실패 직후에는 길게, 평범한 도구 단계는 짧게.
  const AT = String(o.adaptiveThink || process.env.POLY_ADAPTIVE_THINK || '').split(',').map(Number).filter((x) => x > 0);
  const FAILRE = /fail|error|not compile|no valid|not found|do not finish|unchanged|exception|wrong|mismatch|still|cannot|does not|did not/i;
  let lastObs = '';
  // 12-05 생각 난이도(앱의 낮음/중간/높음, o.effort 또는 POLY_EFFORT). 속도용으로 줄이는 것은 효과가 없었고(적응형 실험),
  // 정확도용으로 '중요한 순간'에만 생각을 늘린다. 중요한 순간 = 첫 단계, 아직 아무것도 못 고친 진단 중(높음만),
  // 바로 앞 단계에서 실패(수정 거부, 컴파일 실패, 검사 실패, 플레이 오류, 도구 오류), 수정 뒤 확인 전(끝내기 직전 점검).
  const EFFORT = String(o.effort || process.env.POLY_EFFORT || 'low');
  // 12-06 밤 3단계 재설계: 예전 '중간(점검표만)'은 효과가 없어 없앴다.
  //   중간 = 예전 높음(중요 순간 생각 1536 + 끝내기 전 점검표, 거짓 완료 0 확인). 높음 = 중간 + 생각 더 + 새 눈 검토자(critic) + 단계 더(service.js).
  const EB = { medium: { key: 1536, base: 768 }, high: { key: 2048, base: 1024 } }[EFFORT];
  // 높음 전용 검토자: 끝내려 할 때 대화 기록 없이 '요청 + 바뀐 것 + 마지막 실행 결과'만 보고 빠진 문제를 찾는다(같은 대화 안 점검표는 자기 확신에 묶임).
  let criticNags = 0; let lastPlaySum = '';
  const runCritic = async () => {
    try {
      const scene = Object.keys(applied).filter((k) => k.startsWith('(scene)')).map((k) => k.slice(8) + ': ' + applied[k]).join(NLC).slice(0, 1500);
      const prompt = 'You are reviewing a Unity bug fix made by another developer. Be strict but fair.' + NLC +
        'Bug report: ' + request.slice(0, 1500) + NLC +
        'Code changes (diff):' + NLC + clip(diffLines(original, cur) || '(none)', 5000) + NLC +
        'Scene/settings value changes:' + NLC + (scene || '(none)') + NLC +
        'Last play test result:' + NLC + clip(lastPlaySum || '(not run)', 1500) + NLC +
        'For EACH problem in the bug report decide whether these changes really fix it the way the report expects (right cause, right value). ' +
        'Count as NOT fixed: a problem with no matching change; a scene/inspector value (disabled component, empty mask, wrong flag) worked around in code instead of set; a fix that changes a different value than the report describes.' + NLC +
        'Reply ONLY JSON: {"ok":true} or {"ok":false,"missing":["short description of each unfixed problem"]}';
      const r = await callModel([{ role: 'user', content: prompt }], { temperature: 0.2, seed: seed + 31337, idSlot: slot, cachePrompt: false, maxTokens: 1600, thinkBudget: 1024 });
      const t = String(r.text || '').replace(/<think>[\s\S]*?<\/think>/g, '');
      const m = /\{[\s\S]*\}/.exec(t); const j = m ? JSON.parse(m[0]) : null;
      if (!j || j.ok !== false) { ev({ type: 'critic', ok: true }); return { ok: true }; }
      const missing = (Array.isArray(j.missing) ? j.missing : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 200)).slice(0, 5);
      ev({ type: 'critic', ok: !missing.length, missing });
      return missing.length ? { ok: false, missing } : { ok: true };
    } catch (e) { ev({ type: 'critic', ok: true, error: e.message }); return { ok: true }; }
  };
  const failedSince = (n) => { for (let i = trace.length - 1; i >= 0 && !(trace[i].type === 'step' && trace[i].n === n); i--) { const e = trace[i]; if (e.type === 'patch-fail' || e.type === 'checklist-nag' || e.type === 'check-fail' || e.type === 'tool-error' || (e.type === 'compiled' && !e.ok) || (e.type === 'play' && (e.errors || []).length)) return true; } return false; };
  const effortBudget = (step) => {
    if (!EB) return undefined;
    const key = step === 1 || failedSince(step - 1) || (EFFORT === 'high' && changeSeq === 0) || (changeSeq > 0 && playSeq !== changeSeq && step >= maxSteps - 2);
    return key ? EB.key : (EB.base || undefined);
  };
  // 12-05 화면 보기(POLY_VISION=1, 서버에 --mmproj 필요): play.run 끝에 게임 카메라 화면을 찍어 다음 메시지에 붙인다. 최근 1장만 남긴다.
  const VISION = o.vision !== undefined ? !!o.vision : process.env.POLY_VISION === '1'; let pendingImage = null;
  // 12-05 기억 압축: 대화가 서버 창(POLY_CTX)의 약 70%를 넘으면 오래된 단계를 '작업 기록'으로 줄인다(compactMsgs).
  const COMPACT = o.compact !== undefined ? !!o.compact : process.env.POLY_COMPACT === '1';
  const CTX_LIMIT = Math.floor((Number(o.ctxLimit || process.env.POLY_CTX) || 20480) * 0.7) - 2200;
  const DEADRE = /bridge unreachable|did not become idle|compile wait timed out|play run timed out/; let deadRun = 0; let unityDead = false;
  let checkNags = 0; let reviewNags = 0; const REVIEW = o.review !== undefined ? !!o.review : process.env.POLY_REVIEW !== '0';
  // 12-05 미리 보기(POLY_PREFETCH=1): 첫 질문에 장면 목록과 콘솔 오류를 미리 붙여 조사 단계 1~2개를 아낀다(단계당 모델 약 10초).
  const PREFETCH = o.prefetch !== undefined ? !!o.prefetch : process.env.POLY_PREFETCH === '1';
  if (PREFETCH && bridge) {
    const extra = [];
    try { extra.push('Scene objects (scene.tree, already fetched for you):' + NLC + clip(fmtTree(await bridge.call('scene.tree', {})), 5000)); seen.add('scene.tree{}'); } catch { /* no unity */ }
    try { const c = fmtConsole(await bridge.call('console.read', { max: 20, level: 'all' })); extra.push('Console (console.read, already fetched):' + NLC + clip(c, 1500)); } catch { /* no unity */ }
    if (extra.length) { msgs[0].content += NLC + NLC + extra.join(NLC + NLC); ev({ type: 'prefetch', n: extra.length }); }
  }

  // 12-06 문제 장부(POLY_LEDGER=1): 요청을 문제 목록으로 쪼개고, 한 번에 하나씩(문제마다 새 문맥 + 작업 기록) 고치게 한다.
  // 거짓 완료의 대부분이 '여러 버그 중 하나를 빠뜨림'이었고, 작은 모델은 긴 대화에서 초점을 잃는다. final 은 '지금 문제 끝'으로 받고 다음 문제를 준다.
  const LEDGER = o.ledger !== undefined ? !!o.ledger : process.env.POLY_LEDGER === '1';
  let items = []; let focus = 0; let itemStartSeq = 0; let itemNoChange = 0;
  if (LEDGER) {
    try {
      const r = await callModel([{ role: 'user', content: 'Split this game bug report into the separate problems it describes. Reply ONLY a JSON array of short English strings, one per problem, keeping every expected value (numbers) from the report.' + NLC + 'Report: ' + request }], { temperature: 0.2, seed, idSlot: slot, cachePrompt: false, maxTokens: 400 });
      const m = /\[[\s\S]*\]/.exec(String(r.text || '').replace(/<think>[\s\S]*?<\/think>/g, ''));
      const arr = m ? JSON.parse(m[0]) : [];
      if (Array.isArray(arr)) items = arr.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 200)).slice(0, 8);
    } catch { items = []; }
    if (items.length >= 2) { msgs[0].content += NLC + NLC + ledgerText(items, 0); ev({ type: 'ledger', items }); } else items = [];
  }

  // 12-06 프로젝트 규칙(POLYCHROME.md 등): 첫 질문에 붙인다.
  if (o.rules) msgs[0].content += NLC + NLC + 'PROJECT RULES (from the project rules file; follow them):' + NLC + String(o.rules).slice(0, 4000);
  for (let step = 1; step <= maxSteps; step++) {
    ev({ type: 'step', n: step, max: maxSteps });
    // 12-06 작업 중 끼어들기: 사용자가 실행 중에 보낸 말을 다음 모델 호출 직전에 끼워 넣는다(처음부터 다시 하지 않음).
    const note = o.takeSteer ? o.takeSteer() : null;
    if (note) { const last = msgs[msgs.length - 1]; const add = NLC + 'USER NOTE (the user sent this while you were working; follow it from now on): ' + note; if (typeof last.content === 'string') last.content += add; else if (Array.isArray(last.content)) last.content[0].text += add; ev({ type: 'steer', text: note }); }
    let res;
    const thinkBudget = AT.length === 2 ? (step === 1 || FAILRE.test(lastObs) ? AT[1] : AT[0]) : effortBudget(step);
    if (thinkBudget) ev({ type: 'think-budget', n: thinkBudget });
    try { res = await callModel(msgs, { temperature: 0.6, seed: seed + step * 7919, idSlot: slot, cachePrompt: true, maxTokens: 900 + Math.max(0, (thinkBudget || 0) - 512), thinkBudget }); }
    catch (e) { ev({ type: 'error', message: 'model: ' + e.message }); break; }
    const tm = res.timings || {}; usage.gens++; usage.genTokens += tm.predicted_n || 0; usage.promptTokens += tm.prompt_n || 0; usage.cachedTokens += tm.cache_n || 0;
    const act = parseAction(res.text);
    msgs.push({ role: 'assistant', content: res.text.slice(0, 2500) });
    let obs; let crit = null;

    const newFiles = Object.keys(cur).filter((f) => !(f in original));
    if (act.kind === 'final' && o.mode === 'feature' && !Object.keys(cur).some((f) => cur[f] !== original[f]) && noChangeNags < 2 && step < maxSteps) {
      // 기능 모드: 아무 파일도 만들거나 고치지 않았는데 끝났다고 하면 거짓 완료다. 실제로 만들게 한다.
      noChangeNags++; ev({ type: 'nochange-nag', n: noChangeNags });
      obs = 'Do not finish yet: nothing has been created or modified, so the feature does not exist. Create the new script with a NEWFILE block (or edit an existing one with SEARCH/REPLACE) now.';
    } else if (act.kind === 'final' && o.mode === 'feature' && newFiles.length && bootNags < 2 && step < maxSteps && !Object.values(cur).some((t, i) => !(Object.keys(cur)[i] in original) && /RuntimeInitializeOnLoadMethod/.test(t))) {
      // 기능 모드: 새 스크립트가 아무 데서도 만들어지지 않으면 게임에서 아무 일도 안 한다. 실행 시 자동 생성을 요구한다.
      bootNags++; ev({ type: 'boot-nag', n: bootNags });
      obs = 'Do not finish yet: ' + newFiles.join(', ') + ' is never created in the running game, so nothing will happen. Add a static method with [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)] that creates the object (e.g. GameObject.CreatePrimitive near the player) and adds your component, then verify with play.run.';
    } else if (act.kind === 'final' && o.mode !== 'feature' && changeSeq === 0 && !Object.keys(cur).some((f) => cur[f] !== original[f]) && !Object.keys(applied).some((k) => k.startsWith('(scene)')) && noChangeNags < 1 && step < maxSteps) {
      // v5c(12-04): 버그 수정 모드에서도 아무것도 고치지 않고 "고쳤다"고 끝내면 거짓 완료다(Qwen4 held-out 에서 3건). 한 번만 되묻고, 그래도 끝내면(정말 고칠 게 없음) 받아들인다.
      noChangeNags++; ev({ type: 'nochange-nag', n: noChangeNags });
      obs = 'Do not finish yet: you have not changed anything, so the bug is still there. Saying it is fixed does not fix it. Reply now with an edit block (SEARCH/REPLACE) for the script bug, or an object.set call for a scene/prefab value.';
    } else if (act.kind === 'final' && bridge && changeSeq > 0 && !(verified && playSeq === changeSeq) && verifyNags < 2 && step < maxSteps) {
      // v5(b): 수정 뒤 아직 깨끗한 play.run 으로 확인하지 않았으면 마무리를 보류하고 확인을 요구한다.
      verifyNags++; ev({ type: 'verify-nag', n: verifyNags });
      obs = 'Do not finish yet: you have not verified the change by running the game. Reply with a play.run call (watch the value that the symptom is about). If the result still shows the symptom or errors, fix it again.';
    } else if (act.kind === 'final' && items.length && focus < items.length - 1 && changeSeq === itemStartSeq && itemNoChange < 1 && step < maxSteps) {
      itemNoChange++; ev({ type: 'ledger-nochange', n: focus + 1 });
      obs = 'You have not changed anything for problem ' + (focus + 1) + ' (' + items[focus] + '). If an earlier change already fixed it, reply {"final":"..."} again with the proof; otherwise fix it now.';
    } else if (act.kind === 'final' && items.length && focus < items.length - 1 && step < maxSteps) {
      ev({ type: 'ledger-done', n: focus + 1, note: String(act.summary || '').slice(0, 160) });
      summaryBits.push('problem ' + (focus + 1) + ' done');
      focus++; itemStartSeq = changeSeq; itemNoChange = 0; verifyNags = 0; inv = 0;
      const head = typeof msgs[0].content === 'string' ? msgs[0].content.replace(/\n\nWORK LOG \(older steps[\s\S]*$/, '').replace(/\n\nPROBLEM LIST[\s\S]*$/, '') : msgs[0].content;
      msgs = [{ role: 'user', content: head + NLC + NLC + ledgerText(items, focus) + NLC + NLC + workLog(trace, cur, original) }, { role: 'assistant', content: res.text.slice(0, 600) }];
      obs = 'Problem ' + focus + ' recorded as done. Now work ONLY on problem ' + (focus + 1) + ': ' + items[focus] + NLC + 'Find its cause, fix it, verify it with play.run, then reply {"final":"..."}.';
    } else if (act.kind === 'final' && !bridge && REVIEW && changeSeq > 0 && reviewNags < 1 && step < maxSteps) {
      // 12-05: Unity 가 없으면 게임으로 확인할 수 없다(앱 E2E bug1: 컴파일만 통과하고 동작은 틀림). 바꾼 줄을 보여 주고 한 번 검토시킨다.
      reviewNags++; ev({ type: 'review-nag', n: reviewNags });
      obs = 'Unity is not connected, so the change cannot be tested by running the game. Review your change once before finishing:\n' + diffLines(original, cur) + '\nTrace it by hand: does it make the game behave exactly as the request says (check the timing/condition step by step for a few frames), and did you add anything the request did not ask for? If it is correct reply {"final":"..."} again; otherwise fix it with an edit block.';
    } else if (act.kind === 'final' && bridge && EB && changeSeq > 0 && checkNags < 1 && step < maxSteps) {
      // 12-05 끝내기 전 점검표(생각 난이도 중간/높음): 거짓 완료 47건 대부분이 '버그 여러 개 중 하나를 빠뜨림'(점프·부활 등)이었다.
      checkNags++; ev({ type: 'checklist-nag', n: checkNags });
      obs = 'Before finishing, check every problem in the request one by one. For each: which edit or object.set fixed it, and what play.run value proves it (a passive play with no errors does NOT prove input-driven behavior like jumping, or respawn/pickup events). Request: ' + request.slice(0, 600) + NLC + 'Changes so far: ' + (summaryBits.join('; ') || 'see edits').slice(0, 600) + NLC + 'If any problem is not fixed or not proven, fix or test it now: play.run can move objects right after start with "setup":[{"path":"Player","position":[x,y,z]}] (e.g. put the Player on a checkpoint, coin or hazard to trigger it) and watch the values; for input-driven code (jump, move) re-read the code path carefully. If all are fixed, reply {"final":"..."} again.';
    } else if (act.kind === 'final' && bridge && EFFORT === 'high' && changeSeq > 0 && criticNags < 2 && step < maxSteps && !(crit = await runCritic()).ok) {
      criticNags++;
      obs = 'A reviewer who checked your changes says these problems are NOT fixed yet:' + NLC + crit.missing.map((x) => '- ' + x).join(NLC) + NLC +
        'Look again at each one. If the reviewer is right, fix it (edit block or object.set) and verify with play.run. If you are sure it is already fixed, prove it with a play.run that shows the value, then reply {"final":"..."}.';
    } else if (act.kind === 'final') { final = act.summary; ev({ type: 'final', summary: final, results:act.results }); break; }
    else if (act.kind === 'plan') {
      const pl = act.plan; const list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
      const create = list(pl.create), modify = list(pl.modify);
      if (o.mode !== 'feature') obs = 'Planning is only used for new features. Fix the problem with a tool call or an edit block.';
      else if (!create.length && !modify.length) obs = 'The plan lists no files. Name every file you will create or modify.';
      else {
        const dec = P.decide(permission, { op: 'plan.review' });
        let go = dec.action === 'allow';
        if (dec.action === 'ask') go = approve ? !!(await approve({ op: 'plan.review', args: { summary: String(pl.summary || '') }, files: [...create.map((f) => '+ ' + f), ...modify.map((f) => '~ ' + f)], reason: dec.reason, why: String(pl.summary || '') })) : false;
        if (go) { planned = true; ev({ type: 'plan', summary: String(pl.summary || ''), create, modify }); obs = 'Plan approved. Now create/modify the files (NEWFILE blocks / SEARCH-REPLACE), one action per turn.'; }
        else obs = 'The plan was NOT approved by the user. Reply {"final":"cancelled"} or propose a smaller plan.';
      }
    }
    else if (act.kind === 'invalid') { ev({ type: 'invalid', text: res.text.slice(0, 200) }); obs = 'Format error: reply with exactly one action: a JSON tool call, edit blocks, or {"final":"..."}.'; }
    else if (act.kind === 'tool') {
      const key = act.tool + JSON.stringify(act.args);
      const dec = P.decideUnity(permission, act.tool);
      const known = ['scene.tree', 'object.inspect', 'console.read', 'play.run', 'object.set', 'settings.get', 'settings.set', 'code.search', 'code.read', ...(DOCS ? ['unity.doc'] : []), ...(ASK ? ['ask.amber'] : [])].includes(act.tool);
      const isCode = act.tool === 'code.search' || act.tool === 'code.read' || act.tool === 'unity.doc';
      if (!known) obs = `Unknown tool: ${act.tool}. Use scene.tree, object.inspect, console.read, play.run object.set, settings.get or settings.set.`;
      else if (act.tool === 'ask.amber') {
        const q = String(act.args.question || act.args.query || act.args.q || '');
        if (asks >= 2) obs = 'Amber question limit reached. Continue with what you know.';
        else if (seen.has(key)) obs = 'You already asked that.';
        else { seen.add(key); asks++; ev({ type: 'tool', tool: act.tool, args: { question: q.slice(0, 120) } });
          try { obs = 'Amber answer:\n' + await o.askAmber(q); } catch (e) { obs = 'Amber could not answer (' + String(e.message || e).slice(0, 80) + '). Continue with what you know.'; } }
      }
      else if (isCode && seen.has(key)) obs = 'You already read that; use what you saw or read a different place.';
      else if (isCode && codeReads >= 10) obs = 'Code reading limit reached. Edit the code now with what you have seen.';
      else if (isCode) { seen.add(key); codeReads++; ev({ type: 'tool', tool: act.tool, args: act.args }); obs = act.tool === 'code.search' ? codeSearch(cur, act.args.query || act.args.q) : act.tool === 'unity.doc' ? docLookup(act.args.query || act.args.q || act.args.name) : codeRead(cur, act.args, target); }
      else if (!bridge) obs = 'Unity is not connected, tools are unavailable. Fix the code with edit blocks.';
      else if (changeSeq === 0 && inv >= 5 && ['scene.tree', 'object.inspect', 'console.read', 'settings.get'].includes(act.tool)) obs = 'Investigation tools are disabled now (too many look-only turns). Reply with an edit block or an object.set call.';
      else if (failed.has(key)) obs = 'That exact call already failed (' + failed.get(key) + '). Do not repeat it; choose a different action or finish with final.';
      else if (seen.has(key) && act.tool !== 'play.run') obs = 'You already called this tool with the same arguments; use a different action.';
      else {
        let allowed = dec.action === 'allow';
        if (dec.action === 'ask') allowed = approve ? !!(await approve({ op: act.tool, args: act.args, reason: dec.reason, why: whyOf(res.text) })) : false;
        if (!allowed) obs = `Not allowed: ${act.tool} needs the user's approval (${dec.reason}). Choose another action.`;
        else {
          seen.add(key); ev({ type: 'tool', tool: act.tool, args: act.args });
          try {
            if (act.tool === 'scene.tree') obs = fmtTree(await bridge.call('scene.tree', act.args));
            else if (act.tool === 'object.inspect') obs = fmtInspect(await bridge.call('object.inspect', act.args));
            else if (act.tool === 'console.read') obs = fmtConsole(await bridge.call('console.read', { max: 40, level: 'all', ...act.args }));
            else if (act.tool === 'play.run') {
              const st = await bridge.playRun({ seconds: Math.min(Number(act.args.seconds) || 4, 15), watch: act.args.watch || [], setup: act.args.setup || [], ...(VISION ? { shot: true } : {}) });
              const clean = !(st.errors || []).length; const sm = summarizePlay(st); const sig = JSON.stringify([(st.samples || []).slice(-1).map((x) => x.values), st.errors || []]);
              verified = clean; if (clean) playSeq = changeSeq; lastPlaySum = sm + ((st.errors || []).length ? NLC + 'errors: ' + (st.errors || []).slice(0, 3).join(' | ') : ''); ev({ type: 'play', summary: sm, errors: st.errors || [] });
              const shots = VISION ? (st.shots || []) : [];
              for(const shot of shots){
                pendingImage='data:image/png;base64,'+shot.png;
                ev({type:'shot',t:shot.t},pendingImage);
              }
              if (clean && changeSeq > 0 && lastPlay && lastPlay.seq === changeSeq && lastPlay.sig === sig) {
                // 같은 상태에서 같은 관찰이 반복됨: 루프가 직접 마무리한다(모델에 맡기지 않음).
                final = 'Changed: ' + (summaryBits.join('; ') || 'see edits') + '. Verified by play run: ' + sm;
                ev({ type: 'final', summary: final, auto: true }); obs = null; break;
              }
              lastPlay = { seq: changeSeq, sig };
              obs = (shots.length ? 'A screenshot of the game camera at the end of the run is attached (UI overlay not included); use it to check what is visible.\n' : '') + fmtPlay(st) + (clean ? (lastPlay && changeSeq > 0 ? '\nNo console errors and the observed values are as above. This is verified; reply {"final":"..."} now unless you still see a problem.' : '\nNo console errors during play. If the problem is fixed, reply {"final":"..."} now.') : '');
            } else if (act.tool === 'settings.get') {
              const r = await bridge.call('settings.get', act.args);
              obs = 'Project settings: layers=' + JSON.stringify(r.layers) + '; layer pairs that do NOT collide (3d)=' + JSON.stringify(r.ignored3d) + '; (2d)=' + JSON.stringify(r.ignored2d) + '; gravity3d=' + JSON.stringify(r.gravity3d) + '; gravity2d=' + JSON.stringify(r.gravity2d) + '. Compare with the layers of the objects involved (scene.tree).';
            } else if (act.tool === 'settings.set') {
              const r = await bridge.call('settings.set', act.args);
              obs = 'settings.set OK: ' + (r.changes || []).map((c) => `${c.what}: ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`).join('; ') + '. Verify with play.run if useful, otherwise finish with {"final":"..."}.';
              applied['(scene) ProjectSettings'] = JSON.stringify(r.changes); ev({ type: 'set', path: 'ProjectSettings', changes: r.changes }); verified = false; changeSeq++; summaryBits.push('project settings ' + (r.changes || []).map((c) => c.what + ' ' + JSON.stringify(c.from) + '->' + JSON.stringify(c.to)).join(', '));
            } else if (act.tool === 'object.set') {
              const r = await bridge.call('object.set', act.args);
              obs = 'object.set OK: ' + (r.changes || []).map((c) => `${c.what}: ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`).join('; ') + (r.saved ? ' (scene saved)' : '') + '. Verify with play.run if useful, otherwise finish with {"final":"..."}.';
              applied['(scene) ' + act.args.path] = JSON.stringify(r.changes); ev({ type: 'set', path: act.args.path, changes: r.changes }); verified = false; changeSeq++; summaryBits.push('scene ' + act.args.path + ' ' + (r.changes || []).map((c) => c.what + ' ' + JSON.stringify(c.from) + '->' + JSON.stringify(c.to)).join(', '));
            }
          } catch (e) { obs = `Tool error: ${e.message}. Do not repeat the same call; use the other tools to find the cause or edit the code.`; failed.set(key, String(e.message).slice(0, 80)); ev({ type: 'tool-error', tool: act.tool, message: e.message }); }
        }
      }
    } else if (act.kind === 'patch' || act.kind === 'create') {
      const names = Object.keys(cur);
      let r;
      if (act.kind === 'create') {
        const bad = Object.keys(act.files).find((f) => !f.startsWith('Assets/') || f.includes('..') || !f.endsWith('.cs'));
        if (o.mode !== 'feature') r = { error: 'NEWFILE is only for feature requests. Use SEARCH/REPLACE edit blocks to fix existing scripts.' };
        else if (Object.keys(act.files).some((f) => f in original)) r = { error: 'NEWFILE cannot replace an existing project file: edit it with SEARCH/REPLACE blocks.' };
        else if (bad) r = { error: 'New files must be Assets/**/*.cs inside the project: ' + bad };
        else if (!planned) r = { error: 'Reply with the plan first: {"plan":{"summary":"...","create":[...],"modify":[...]}}.' };
        else r = { files: { ...cur, ...act.files } };
      } else r = T.applyPatch(act.text, cur);
      if (r.error) { obs = 'Edit failed: ' + r.error + ' Re-read the CURRENT file text and try again.'; ev({ type: 'patch-fail', message: r.error }); }
      else {
        const next = r.files;                                            // 전체 상태(applyPatch 는 바뀐 파일을 반영한 전체 맵)
        const changed = {}; for (const f of Object.keys(next)) if (next[f] !== cur[f]) changed[f] = next[f];
        ev({ type: 'patch', files: Object.keys(changed) });
        // 요청과 관계없는 Editor 스크립트(빌드·점검 도구 등)는 수정 근거가 없으면 건드리지 않는다.
        const editorWanted = /에디터|editor|빌드|build|inspector|인스펙터/i.test(request);
        const outOfScope = editorWanted ? [] : Object.keys(changed).filter((f) => f.startsWith('Assets/Editor/') || f.includes('/Editor/'));
        // 기능 모드 회귀 방지(코드로 강제): 이미 있던 줄을 바꾸거나 지우는 패치는 거부한다(추가만 허용). 같은 수정을 한 번 더 보내면 필요한 변경으로 보고 통과시킨다.
        const lost = [];
        if (o.mode === 'feature' && !outOfScope.length) for (const f of Object.keys(changed)) if (f in original && f in cur) { const nl = new Set(changed[f].split(NLC)); for (const l of cur[f].split(NLC)) if (l.trim().length > 3 && !nl.has(l)) lost.push(f.split('/').pop() + ': ' + l.trim()); }
        // 바뀐 줄에서 사라진 식별자(예: velocity.z)가 새 파일 어디에도 없으면 재전송·이유와 무관하게 항상 거부(기존 기능의 항을 떨어뜨린 것). 그 외 변경은 REASON: 한 줄이 있는 재전송만 통과.
        const dropped = [];
        if (lost.length) for (const f of Object.keys(changed)) if (f in original && f in cur) {
          const newLines = changed[f].split(NLC);
          for (const l of cur[f].split(NLC)) if (l.trim().length > 3 && !newLines.includes(l)) for (const t of (l.match(/[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/g) || [])) {
            if (t.length >= 4 && !dropped.includes(t) && !new RegExp('(^|[^A-Za-z0-9_])' + t.replace(/\./g, '\\.') + '([^A-Za-z0-9_]|$)').test(changed[f])) dropped.push(t);
          }
        }
        const hasReason = /REASON:/i.test(res.text || '');
        const regSig = lost.join('|'); const resend = regressSeen.has(regSig);
        const regress = lost.length > 0 && (dropped.length > 0 || !resend || !hasReason);
        if (lost.length) regressSeen.add(regSig);
        const junk = o.mode === 'feature' && !/테스트|test/i.test(request) ? Object.keys(changed).filter((f) => !(f in cur) && /(^|\/)[A-Za-z0-9_]*(test|debug|tmp|temp|sample)[A-Za-z0-9_]*\.cs$/i.test(f)) : [];
        const chk = outOfScope.length ? { verdict: 'scope' } : junk.length ? { verdict: 'junk' } : regress ? { verdict: 'regress' } : Object.keys(changed).length ? await check({ ...Object.fromEntries(Object.entries(cur).filter(([f, t]) => t !== original[f])), ...changed }) : { verdict: 'noop' }; // 12-17 앞에서 이미 고친 파일도 함께 검사(전에는 고치기 전 파일로 검사해 맞는 수정을 돌려보냈다)
        if (chk.verdict === 'scope') {
          obs = 'Edit REJECTED: ' + outOfScope.join(', ') + ' is an Editor/build script unrelated to the request. Fix the problem in the game scripts, scene or prefab instead; files are unchanged.';
          ev({ type: 'patch-fail', message: 'out of scope: ' + outOfScope.join(', ') });
        } else if (chk.verdict === 'junk') {
          obs = 'Edit REJECTED: do not create test/debug/temporary scripts (' + junk.join(', ') + '). Put only the requested feature into the project; verify with play.run instead. Files are unchanged.';
          ev({ type: 'patch-fail', message: 'junk file: ' + junk.join(', ') });
        } else if (chk.verdict === 'regress') {
          obs = 'Edit REJECTED: it changes or deletes existing lines: ' + lost.slice(0, 4).join(' | ') + '. A new feature must not change existing behavior. Make a PURELY ADDITIVE edit (insert new lines/methods/fields; keep every existing line exactly as it is).' + (dropped.length ? ' It also DROPS existing term(s) ' + dropped.slice(0, 4).join(', ') + ' (never allowed: keep them).' : ' If changing an existing line is truly required for the requested feature, send the same edit again with a line "REASON: <why this existing line must change>".') + ' Files are unchanged.';
          ev({ type: 'patch-fail', message: 'regression guard: ' + lost.slice(0, 3).join(' | ') });
        } else if (chk.verdict === 'noop') {
          obs = 'That edit changes nothing (SEARCH and REPLACE are identical or the file already has this text). If the script already looks correct, the cause is probably in the scene or a prefab: use object.inspect (look for "(disabled)" components, null references, wrong numbers) and fix it with object.set.';
        } else if (chk.verdict !== 'pass') {
          obs = T.feedback({ verdict: chk.verdict, diag: chk.diag, files: null, original: {}, mode: 'patch' }) + '\nThe edit was REJECTED and NOT applied; files are unchanged. Edit blocks are matched against the CURRENT text.';
          if (o.mode === 'feature' && chk.diag && chk.diag === lastDiag) obs += ' You sent a edit with the SAME compile error again. Do not repeat it: rewrite the whole new script with one NEWFILE block (full content) that fixes exactly this error. Reminder: OnCollisionEnter(Collision c) has no GetComponent on c (use c.gameObject.GetComponent<T>()); OnTriggerEnter(Collider o) allows o.GetComponent<T>().';
          lastDiag = chk.diag;
          ev({ type: 'check-fail', verdict: chk.verdict, diag: chk.diag });
        } else {
          const dec = P.decideWrite(permission, { changed, verdict: 'pass', root: o.root });
          let go = dec.action === 'allow';
          if (dec.action === 'deny') obs = 'Not allowed: ' + dec.reason;
          else {
            if (dec.action === 'ask') go = approve ? !!(await approve({ op: 'code.apply', files: Object.keys(changed), reason: dec.reason, why: whyOf(res.text) })) : false;
            if (!go) { pending = { ...(pending || {}), ...changed }; cur = { ...cur, ...changed }; obs = 'The edit passed the compile check and is waiting for the user\'s approval. Continue; further edits build on it.'; ev({ type: 'pending', files: Object.keys(changed) }); }
            else if (!bridge) { cur = { ...cur, ...changed }; applied = { ...applied, ...changed }; obs = 'Edit accepted (compile check passed).'; lastPatchOk = true; }
            else {
              ev({ type: 'apply', files: Object.keys(changed) });
              try {
                const a = await bridge.codeApply(changed);
                cur = { ...cur, ...changed }; applied = { ...applied, ...changed };
                if (a.ok) { obs = 'Edit applied; Unity compiled with no errors.';
                  if (o.mode === 'feature') {
                    const lost = []; for (const f of Object.keys(changed)) if (f in original) { const nl = new Set(changed[f].split(NLC)); for (const l of original[f].split(NLC)) if (l.trim().length > 3 && !nl.has(l)) lost.push(l.trim()); }
                    if (lost.length) obs += ' WARNING: you changed/removed existing lines: ' + lost.slice(0, 4).join(' | ') + '. Existing behavior must stay the same: if this was not required for the feature (for example an input axis or term was dropped), restore the original line with another edit.';
                  } lastPatchOk = true; verified = false; changeSeq++; summaryBits.push('code ' + Object.keys(changed).join(', ')); ev({ type: 'compiled', ok: true }); }
                else { obs = 'Edit applied but Unity reports compile errors: ' + a.errors.slice(0, 5).map((e) => `${e.file}(${e.line}): ${e.message}`).join(' | '); ev({ type: 'compiled', ok: false, errors: a.errors }); }
              } catch (e) { obs = 'Unity apply failed: ' + e.message; ev({ type: 'tool-error', tool: 'code.apply', message: e.message }); }
            }
          }
        }
      }
    }
    // 조사만 반복하고 수정하지 않으면 코드를 직접 고치라고 재촉한다(3턴 연속 진전 없음).
    const progressed = (act.kind === 'patch' || act.kind === 'create') ? !/REJECTED|failed|Not allowed/i.test(obs || '') : act.kind === 'tool' && ['object.set', 'settings.set', 'play.run'].includes(act.tool) && !/^(Tool error|Not allowed|That exact)/.test(obs || '');
    const investigating = act.kind === 'tool' && ['scene.tree', 'object.inspect', 'console.read', 'settings.get'].includes(act.tool);
    inv = (act.kind === 'patch' || act.kind === 'create' || (act.kind === 'tool' && ['object.set', 'settings.set'].includes(act.tool))) ? 0 : investigating ? inv + 1 : inv;
    idle = progressed ? 0 : (act.kind === 'tool' && (act.tool === 'code.search' || act.tool === 'code.read' || act.tool === 'unity.doc' || act.tool === 'ask.amber')) ? idle : idle + 1;
    if (idle >= 3 && !final) obs = (obs || '') + '\nYou have spent several turns without changing anything. Stop investigating: re-read the code above, pick the most likely cause and reply with an edit block now (or {"final":"..."} if it is already fixed).';
    // v5(a): 조사만 길어지면 가설을 세워 수정하도록 강제한다(4회: 강한 재촉, 6회 이상: 조사 도구 차단).
    if (!final && changeSeq === 0 && (inv >= 4 || step >= maxSteps - 3)) obs = (obs || '') + '\nINVESTIGATION BUDGET USED. State your single most likely cause from what you have seen and reply NOW with an edit block (script bug) or an object.set call (scene/prefab value). Do not call scene.tree, object.inspect or console.read again.';
    // 12-05 Unity 멈춤 감지: 연결 끊김/바쁨이 2단계 연속이면 더 시도하지 않고 멈춘다(실험에서 멈춘 에디터에 16분을 썼다).
    { let dead = false; for (let i = trace.length - 1; i >= 0 && trace[i].type !== 'step'; i--) if (trace[i].type === 'tool-error' && DEADRE.test(trace[i].message || '')) dead = true;
      deadRun = dead ? deadRun + 1 : 0;
      if (deadRun >= 2) { unityDead = true; ev({ type: 'unity-dead' }); break; } }
    obs = clip(obs || '(no result)'); lastObs = obs;
    if (pendingImage) {
      obs += '\nCapture #'+trace.filter(e=>e.type==='shot').length+'. In final JSON add "results":[{"id":1,"caption":"짧은 설명"}] using actual capture numbers only for useful final results. Include multiple distinct views when helpful. Omit interim, obsolete or irrelevant shots; [] if none.';
      for (const m of msgs) if (Array.isArray(m.content)) m.content = m.content.filter((c) => c.type === 'text').map((c) => c.text).join('') + ' (older screenshot removed)';
      msgs.push({ role: 'user', content: [{ type: 'text', text: 'RESULT:\n' + obs + '\nNext action?' }, { type: 'image_url', image_url: { url: pendingImage } }] });
      pendingImage = null;
    } else msgs.push({ role: 'user', content: 'RESULT:\n' + obs + '\nNext action?' });
    if (COMPACT) msgs = compactMsgs(msgs, { limit: CTX_LIMIT, trace, cur, original, step, ev });
  }
  const changedFiles = {}; for (const f of Object.keys(cur)) if (cur[f] !== original[f]) changedFiles[f] = cur[f];
  const sceneEdits = Object.keys(applied).filter((k) => k.startsWith('(scene)'));
  return { unityDead, solved: !unityDead && !pending && (final !== null || verified) && (lastPatchOk || sceneEdits.length > 0), final, trace, applied, changed: changedFiles, pending, verified, usage, msgs, targets: sel.targets, context: sel.context };
}

module.exports = { diffLines, buildBigPrompt, outlineOf, codeSearch, codeRead, FEATURE_INSTR, parseNewFiles, runToolAgent, parseAction, extractJson, buildToolPrompt, TOOL_INSTR, fmtTree, fmtInspect, fmtConsole, fmtPlay };
