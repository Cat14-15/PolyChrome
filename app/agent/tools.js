'use strict';
// 에이전트의 "손": 프로젝트 읽기, 관련 파일 고르기(창고), 패치 형식, 패치 적용기, shim 검사, 실패 문구.
// 실험(experiments/round43/v2/e21_patch.py, e21_run.py, e19 fb)의 로직을 그대로 옮겼다. 모델·UI에 의존하지 않는다.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

// ---------- 프로젝트 읽기 ----------
const SKIP_DIRS = new Set(['.polychrome_backup', 'Library', 'Temp', 'obj', 'Logs', 'node_modules', '.git', 'Packages']);
function readProject(root, { maxFiles = 400, maxBytes = 200000 } = {}) {
  const files = {};
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (Object.keys(files).length >= maxFiles) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); }
      else if (e.name.endsWith('.cs')) {
        if (fs.statSync(p).size <= maxBytes) files[path.relative(root, p).split(path.sep).join('/')] = fs.readFileSync(p, 'utf8');
      }
    }
  })(root);
  return files;
}

// 쓰기는 Assets/ 아래만, 원본 백업(.polychrome_backup)
function writeFiles(root, changed, { backupDir } = {}) {
  const written = [];
  for (const [rel, text] of Object.entries(changed)) {
    const norm = path.posix.normalize(rel.split(path.sep).join('/'));
    if (norm.startsWith('..') || !norm.startsWith('Assets/')) throw new Error('쓰기는 Assets/ 아래만 허용: ' + rel);
    const p = path.join(root, norm);
    if (backupDir && fs.existsSync(p)) {
      const b = path.join(backupDir, norm); fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(p, b);
    }
    fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, 'utf8'); written.push(norm);
  }
  return written;
}

// ---------- 창고(관련 파일 고르기): BM25 ----------
const tok = (s) => Math.floor(s.length / 3.3);
function words(s) {
  const t = s.replace(/([a-z])([A-Z])/g, '$1 $2');
  return (t.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g) || []).map((w) => w.toLowerCase());
}
function makeIndex(files) {
  const docs = {}; const df = new Map(); let total = 0;
  for (const [fn, src] of Object.entries(files)) {
    const c = new Map(); for (const w of words(src + ' ' + fn)) c.set(w, (c.get(w) || 0) + 1);
    docs[fn] = c; total += [...c.values()].reduce((a, b) => a + b, 0);
    for (const w of c.keys()) df.set(w, (df.get(w) || 0) + 1);
  }
  const n = Object.keys(docs).length || 1;
  return { docs, df, avg: total / n, n };
}
function bm25(idx, query, fn, k1 = 1.5, b = 0.75) {
  const c = idx.docs[fn]; const len = [...c.values()].reduce((a, b2) => a + b2, 0); let s = 0;
  for (const w of new Set(words(query))) if (c.has(w)) {
    const d = idx.df.get(w);
    s += Math.log(1 + (idx.n - d + 0.5) / (d + 0.5)) * c.get(w) * (k1 + 1) / (c.get(w) + k1 * (1 - b + b * len / idx.avg));
  }
  return s;
}
// 요청에서 고칠 파일 후보(targets)와 읽기 전용 문맥(context)을 고른다. targets 를 직접 주면 그것을 쓴다.
// 한국어 요청에는 영문 식별자가 없어 BM25 가 0점이 되므로, 자주 쓰는 게임 용어를 영문으로 덧붙여 검색한다.
const GLOSSARY = [[/적|몬스터|좀비/, 'enemy ai monster'], [/플레이어|주인공|캐릭터/, 'player character'], [/체력|hp|생명|피/, 'health hp damage'], [/공격|때리|타격|데미지|피해/, 'attack damage hit'],
  [/이동|움직|걷|달리/, 'move movement controller speed'], [/점프/, 'jump'], [/카메라/, 'camera'], [/점수|스코어/, 'score'], [/쿨다운|쿨타임|간격|속도/, 'cooldown interval speed'],
  [/총알|발사|탄/, 'bullet projectile shoot'], [/태그/, 'tag'], [/충돌|콜라이더/, 'collider collision trigger'], [/매니저|게임\s*오버|승리|패배/, 'manager game over win'],
  // 12-05: 일반 게임 용어(사전 번역) 추가 — 큰 프로젝트에서 한국어 요청으로 영어 코드를 찾을 때
  [/코인|돈|골드|재화/, 'coin coins money gold currency'], [/가격|비용|비싸|싸/, 'cost price'], [/업그레이드|강화|레벨/, 'upgrade level'], [/환불|되돌려/, 'refund'],
  [/판매|팔/, 'sell sale price'], [/구매|사도|살 때|상점/, 'buy shop purchase'], [/날씨/, 'weather'], [/수심|깊이|깊/, 'depth deep'], [/추천/, 'recommend'],
  [/보스/, 'boss'], [/트로피|업적/, 'achievement trophy'], [/바구니|가방|인벤토리|칸/, 'basket inventory slot capacity'], [/저장|세이브/, 'save load'], [/물고기/, 'fish'], [/낚싯줄|줄/, 'line']];
const expandQuery = (q) => q + ' ' + GLOSSARY.filter(([re]) => re.test(q)).map(([, w]) => w).join(' ');
function selectFiles(files, request, { targets, nTargets = 3, ctxTokens = 10500 } = {}) {
  request = expandQuery(request);
  const idx = makeIndex(files);
  const ranked = Object.keys(files).sort((a, b) => bm25(idx, request, b) - bm25(idx, request, a));
  const tg = (targets && targets.length ? targets : ranked.slice(0, nTargets)).filter((f) => f in files);
  const ctx = []; let used = 0;
  const q = request + ' ' + tg.map((f) => files[f]).join(' ');
  for (const fn of Object.keys(files).filter((f) => !tg.includes(f)).sort((a, b) => bm25(idx, q, b) - bm25(idx, q, a))) {
    const c = tok('// ' + fn + '\n' + files[fn]);
    if (used + c > ctxTokens) continue;
    ctx.push(fn); used += c;
  }
  return { targets: tg, context: ctx };
}

// ---------- 프롬프트 ----------
const PATCH_INSTR =
  'Fix the C# code for the request. Output ONLY edit blocks, with no explanations and no full files.\n' +
  'Format (several blocks are allowed, also several per file):\n' +
  'FILE: <filename>\n<<<<<<< SEARCH\n<a few original lines, copied exactly>\n=======\n<the replacement lines>\n>>>>>>> REPLACE\n' +
  'Rules: SEARCH must match the ORIGINAL file text exactly (the changed lines plus 1-2 lines of context, keep it short and unique). ' +
  "Edits are applied to the files shown below (on later turns you get their current text); edit only the files listed under 'Files to fix'. " +
  'Preserve public APIs and unrelated code.\n' +
  'Example answer:\nFILE: Counter.cs\n<<<<<<< SEARCH\n    public int Next() { return count++; }\n=======\n    public int Next() { count++; return count; }\n>>>>>>> REPLACE\n';
const FULL_INSTR = 'Fix the supplied C# files for the request. Preserve public APIs and unrelated code. Return only one valid JSON object mapping every supplied filename to its complete corrected source.\n';

// 바뀌지 않는 앞부분(지시 + 문맥 파일 + 고칠 파일 원문) -> 바뀌는 뒷부분(요청). 같은 과제의 재시도에서 KV 캐시가 앞부분을 재사용한다.
function buildPrompt({ files, targets, context, request, mode = 'patch' }) {
  const ctx = context.length ? '\n\nOther project files (read-only reference, do NOT return them):\n' + context.map((f) => '// ' + f + '\n' + files[f]).join('\n') : '';
  const tg = targets.map((f) => '// ' + f + '\n' + files[f]).join('\n');
  return (mode === 'patch' ? PATCH_INSTR : FULL_INSTR) + ctx + '\n\nFiles to fix (edit these):\n' + tg + '\n\nRequest: ' + request;
}

// ---------- 패치 파서·적용기 ----------
const BLOCK = /(?:^|\n)[ \t]*(?:FILE:[ \t]*([^\n]+?)[ \t]*\n)?[ \t]*(?:```[a-z#]*[ \t]*\n)?[ \t]*<<<<<<<[ \t]*SEARCH[ \t]*\n([\s\S]*?)\n[ \t]*=======[ \t]*\n([\s\S]*?)\n?[ \t]*>>>>>>>[ \t]*REPLACE/g;
function parsePatch(ans, names) {
  const out = []; let last = names.length === 1 ? names[0] : null; BLOCK.lastIndex = 0; let m;
  while ((m = BLOCK.exec(ans))) {
    let fn = m[1];
    if (fn) { fn = fn.trim().replace(/^[`*#\s]+|[`*#\s]+$/g, ''); fn = fn.split('/').pop().split('\\').pop(); last = fn; } else fn = last;
    out.push([fn, m[2], m[3]]);
  }
  return out;
}
// 이름이 경로(Assets/..)일 수도 있어 파일명만으로 대응한다.
function resolveName(fn, names) {
  if (names.includes(fn)) return fn;
  const hit = names.filter((n) => n.split('/').pop() === fn);
  return hit.length === 1 ? hit[0] : null;
}
function applyOne(src, search, rep) {
  if (!search.trim()) return { err: 'empty SEARCH' };
  const parts = src.split(search); const n = parts.length - 1;
  if (n === 1) return { text: parts[0] + rep + parts[1] };
  if (n > 1) return { err: `SEARCH matches ${n} places in the file; include more context lines to make it unique` };
  const sl = src.split('\n'); let pl = search.split('\n').map((l) => l.trim());
  while (pl.length && !pl[0]) pl.shift(); while (pl.length && !pl[pl.length - 1]) pl.pop();
  if (!pl.length) return { err: 'empty SEARCH' };
  const cands = [];
  for (let i = 0; i + pl.length <= sl.length; i++) { let ok = true; for (let k = 0; k < pl.length; k++) if (sl[i + k].trim() !== pl[k]) { ok = false; break; } if (ok) cands.push(i); }
  if (cands.length === 1) {
    const i = cands[0]; let rl = rep.split('\n'); const ind = sl[i].match(/^[ \t]*/)[0];
    if (rl.length && rl[0] && !/^\s/.test(rl[0]) && ind) rl = rl.map((x) => (x.trim() ? ind + x : x));
    return { text: [...sl.slice(0, i), ...rl, ...sl.slice(i + pl.length)].join('\n') };
  }
  if (cands.length > 1) return { err: `SEARCH matches ${cands.length} places in the file (ignoring whitespace); include more context lines` };
  return { notFound: true };
}
// returns { files, error, blocks }. files = 현재 상태에 패치를 적용한 전체(고칠 파일 이름 -> 본문)
function applyPatch(ans, current) {
  const names = Object.keys(current); const blocks = parsePatch(ans, names);
  if (!blocks.length) return { error: 'no valid SEARCH/REPLACE block found; answer with FILE: / <<<<<<< SEARCH / ======= / >>>>>>> REPLACE blocks only', blocks: 0 };
  const files = { ...current };
  for (const [fn0, s, r] of blocks) {
    const fn = fn0 && resolveName(fn0, names);
    if (!fn) return { error: `FILE '${fn0}' is not one of the files to fix. The bug is in these files, edit only them: ${names.join(', ')}`, blocks: blocks.length };
    const res = applyOne(files[fn], s, r);
    if (res.text === undefined) {
      let err;
      if (res.notFound) { const first = s.split('\n').filter((l) => l.trim()).slice(0, 2); err = `Patch failed to apply: SEARCH text not found in ${fn} (starts with: ${first.map((x) => x.trim().slice(0, 80)).join(' / ')})`; }
      else err = `Patch failed to apply in ${fn}: ${res.err}`;
      return { error: err, blocks: blocks.length };
    }
    files[fn] = res.text;
  }
  return { files, blocks: blocks.length };
}
// 전체 파일 JSON 형식
function parseFull(ans, names, current) {
  let files;
  try { files = JSON.parse(ans); } catch (_) {
    const fence = ans.match(/```(?:json)?\s*\n([\s\S]*?)```/);
    try { files = JSON.parse(fence ? fence[1] : ans.slice(ans.indexOf('{'), ans.lastIndexOf('}') + 1)); } catch (e) { return { error: 'format: ' + String(e.message).slice(0, 100) }; }
  }
  if (!files || typeof files !== 'object' || Object.keys(files).sort().join() !== [...names].sort().join() || !Object.values(files).every((x) => typeof x === 'string')) return { error: 'wrong filenames or format' };
  if (names.every((n) => files[n] === current[n])) return { error: 'unchanged patch' };
  return { files };
}

// ---------- shim 검사 (컴파일 + 선택적 시험) ----------
const TRIVIAL_TEST = 'public static class GenTest { public static bool Run() { return true; } }';
// shimDll: Shim.dll 경로(SHIM_DETAIL 문구를 쓰는 bin_e19 판 권장). genTest 가 없으면 컴파일만 본다.
function shimCheck(files, { shimDll, genTest, timeoutMs = 60000, allFiles } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc_shim_'));
  const inp = path.join(dir, 'in.json'); const out = path.join(dir, 'out.json');
  fs.writeFileSync(inp, JSON.stringify([{ id: 'check', key: 'k', files: { ...(allFiles || {}), ...files, 'GenTest.cs': genTest || TRIVIAL_TEST }, checks: 'gen' }]));
  const r = spawnSync('dotnet', [shimDll, inp, out], { env: { ...process.env, SHIM_DETAIL: '1' }, timeout: timeoutMs, encoding: 'utf8' });
  try {
    if (r.status !== 0) throw new Error('exit ' + r.status);
    const res = JSON.parse(fs.readFileSync(out, 'utf8')).results.find((x) => x.key === 'k');
    return { verdict: res.verdict, diag: String(res.diag || '').slice(0, 300) };
  } catch (e) {
    return { verdict: 'runtime_crash', diag: 'shim process crashed or timed out: candidate recursed/looped without end' };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
}


// ---------- 실제 Unity 참조 어셈블리로 컴파일 검사 (UnityCheck.dll, 실행 없음) ----------
// 실제 프로젝트는 RequireComponent/SerializeField/Physics 등 shim 의 제한된 스텁에 없는 API 를 쓰므로, 에디터 설치의 참조 DLL 로 컴파일만 본다.
function unityCheck(files, { checkDll, unityData, extraRefDirs = [], timeoutMs = 60000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc_uc_'));
  const inp = path.join(dir, 'in.json'); const out = path.join(dir, 'out.json');
  fs.writeFileSync(inp, JSON.stringify({ files }));
  const r = spawnSync('dotnet', [checkDll, inp, out, unityData, ...extraRefDirs], { timeout: timeoutMs, encoding: 'utf8' });
  try {
    if (r.status !== 0) throw new Error('exit ' + r.status);
    const res = JSON.parse(fs.readFileSync(out, 'utf8'));
    if (res.ok) return { verdict: 'pass', diag: '' };
    return { verdict: 'initial_broken', diag: 'errors only outside GenTest.cs: ' + res.errors.slice(0, 5).map((e) => `${e.id} ${e.msg} [${e.file}:${e.line}]`).join(' | ').slice(0, 500) };
  } catch (e) {
    return { verdict: 'runtime_crash', diag: 'compile checker failed: ' + e.message };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
}

// ---------- 실패 문구 (E19 fb) ----------
function feedback({ verdict, diag, files, prevDiag, original, mode }) {
  let fb;
  if (verdict === 'initial_broken') fb = 'Your patched code does NOT compile (locations are [file:line] in your answer): ' + diag.replace('errors only outside GenTest.cs: ', '').slice(0, 500);
  else if (verdict === 'compile_fail') fb = 'Your patch compiles but breaks how the code is used (the test calls the original public API; do not rename or change signatures): ' + diag.slice(0, 400);
  else if (verdict === 'patch_fail') fb = diag.slice(0, 400);
  else fb = 'That answer failed the check: ' + diag.slice(0, 400);
  if (files) {
    const same = Object.keys(original).filter((f) => files[f] === original[f]);
    if (same.length) fb += '\nThese files in your answer are identical to the input, so nothing was fixed in them: ' + same.join(', ') + '.';
  }
  if (prevDiag != null && diag === prevDiag) fb += '\nThis is the SAME failure as your previous attempt, so your previous change did not fix it. Re-read the request and try a different change instead of repeating it.';
  return fb;
}

module.exports = { expandQuery, readProject, writeFiles, selectFiles, buildPrompt, parsePatch, applyPatch, applyOne, parseFull, shimCheck, unityCheck, feedback, PATCH_INSTR, FULL_INSTR, words, makeIndex, bm25, tok };
