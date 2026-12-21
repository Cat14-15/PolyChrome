'use strict';
const CLEAN_GRAMMAR = String.raw`root ::= [^\x00\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u2600-\u27BF\U0001F000-\U0001FAFF]*`;
// 에이전트 루프: 요청 -> 창고로 관련 파일 선택 -> 모델 호출(KV 재사용 순서, 슬롯 고정) -> 패치 적용 -> 검사 -> 실패 시 최대 N회.
// 모델과 검사기는 주입한다(테스트는 가짜, 앱은 httpModel + tools.shimCheck).
const T = require('./tools');

const RANK = { pass: 0, test_fail: 1, compile_fail: 2, initial_broken: 2, format_fail: 3, patch_fail: 3, runtime_crash: 3, generation_error: 4 };

// llama-server(OpenAI 호환) 호출기. cache_prompt 와 id_slot 으로 같은 과제의 앞부분 KV 를 재사용한다.
// 12-05 프로젝트 KV 저장: kvKey(보통 프로젝트 폴더)를 주면 첫 호출 전에 저장된 슬롯을 불러오고(restore), 첫 호출 뒤에 저장한다(save).
// 서버가 --slot-save-path 로 떠 있어야 하고, 아니면 조용히 건너뛴다. 파일 이름에 모델 경로를 섞어 다른 모델의 KV 를 잘못 쓰지 않게 한다.
// 불러온 KV 는 cache_prompt 가 토큰을 비교해 같은 앞부분만 쓰므로, 프로젝트가 바뀌어도 틀린 결과는 나오지 않는다.
function kvName(modelPath, key) {
  const h = require('crypto').createHash('sha1').update(String(modelPath) + '|' + String(key)).digest('hex').slice(0, 16);
  return 'proj-' + h + '.bin';
}
function httpModel({ url = 'http://127.0.0.1:8800', timeoutMs = 1800000, signal, kvKey, onKv = () => {} } = {}) {
  let kvState = kvKey ? 'new' : 'off'; let kvFile = null;
  async function slotAction(slot, action) {
    const r = await fetch(`${url}/slots/${slot}?action=${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: kvFile }), signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    return j;
  }
  return async function callModel(messages, { temperature = 0.8, seed, idSlot, cachePrompt = true, maxTokens = 1536, thinkBudget } = {}) {
    const slot = idSlot !== undefined && idSlot !== null ? idSlot : 0;
    if (kvState === 'new') {
      kvState = 'restoring';
      try {
        const p = await (await fetch(url + '/props', { signal: AbortSignal.timeout(10000) })).json();
        kvFile = kvName(p.model_path || '', kvKey);
        const t0 = Date.now(); const j = await slotAction(slot, 'restore');
        onKv({ type: 'kv-restore', file: kvFile, tokens: j.n_restored, ms: Date.now() - t0 });
      } catch (e) { onKv({ type: 'kv-restore-miss', file: kvFile, error: String(e.message || e).slice(0, 120) }); }
    }
    const info = require('../appFeatures') + '\n위 내용은 앱 전체의 기능 안내입니다. 프로젝트 작업은 현재 제공된 도구와 권한 안에서만 수행하세요.';
    messages = messages[0]?.role === 'system'
      ? [{ ...messages[0], content: messages[0].content + info }, ...messages.slice(1)]
      : [{ role: 'system', content: info.trim() }, ...messages];
    const body = { messages, temperature, top_p: 0.95, max_tokens: maxTokens + (Number(process.env.POLY_EXTRA_TOKENS) || 0), stream: false, cache_prompt: cachePrompt };
    if (seed !== undefined) body.seed = seed;
    if (thinkBudget) body.thinking_budget_tokens = thinkBudget;
    // 12-07: Q3 모델이 한국어에서 깨진 바이트 조각을 고르는 문제 — 올바른 UTF-8만, 한자·이모지 제외(main.js 와 같은 문법). POLY_NO_CLEAN_GRAMMAR=1 로 끔.
    if (!process.env.POLY_NO_CLEAN_GRAMMAR) body.grammar = CLEAN_GRAMMAR;
    if (idSlot !== undefined && idSlot !== null) body.id_slot = idSlot;
    const ask = () => fetch(url + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
    let r = await ask();
    if (!r.ok) throw new Error('model HTTP ' + r.status);
    let j = await r.json();
    // 12-17 생각만 하다 빈 답이면 생각을 끄고 한 번만 다시 묻는다.
    if (!String(j.choices[0].message.content || '').trim() && !j.choices[0].message.tool_calls) {
      delete body.thinking_budget_tokens; body.chat_template_kwargs = { enable_thinking: false, reasoning_effort: 'off' };
      r = await ask(); if (!r.ok) throw new Error('model HTTP ' + r.status); j = await r.json();
    }
    if (kvState === 'restoring' && kvFile) {
      kvState = 'saved';
      try { const t0 = Date.now(); const s = await slotAction(slot, 'save'); onKv({ type: 'kv-save', file: kvFile, tokens: s.n_saved, ms: Date.now() - t0 }); } catch (e) { onKv({ type: 'kv-save-fail', error: String(e.message || e).slice(0, 120) }); }
    }
    return { text: (j.choices[0].message.content || '').trim(), timings: j.timings || {}, usage: j.usage || {} };
  };
}

/**
 * runAgent({
 *   request, project: {상대경로: 본문}, targets?: [고칠 파일], callModel, check(files)->{verdict,diag},
 *   mode: 'patch'|'full', maxTries=3, candidates=1, slot=0, ctxTokens=10500, seed=1, onEvent?
 * }) -> { solved, verdict, files(현재 상태 중 고친 파일만), changed, attempts[], usage }
 */
async function runAgent(o) {
  const { request, project, callModel, check, mode = 'patch', maxTries = 3, candidates = 1, slot = 0, ctxTokens = 10500, seed = 1, onEvent = () => {} } = o;
  const sel = T.selectFiles(project, request, { targets: o.targets, nTargets: o.nTargets || 3, ctxTokens });
  onEvent({ type: 'select', targets: sel.targets, files: Object.keys(project).length });
  const original = {}; for (const f of sel.targets) original[f] = project[f];
  const prompt = T.buildPrompt({ files: project, targets: sel.targets, context: sel.context, request, mode });
  let cur = { ...original }; let bestRank = 99; let prevDiag = null; let msgs = [{ role: 'user', content: prompt }];
  const attempts = []; const usage = { gens: 0, promptTokens: 0, cachedTokens: 0, genTokens: 0, promptMs: 0, genMs: 0 };
  let solved = false; let lastVerdict = 'none';
  for (let k = 0; k < maxTries; k++) {
    onEvent({ type: 'try', n: k + 1, max: maxTries });
    const cands = [];
    for (let j = 0; j < candidates; j++) {
      let res;
      try { res = await callModel(msgs, { temperature: j === 0 ? 0.8 : 0.7, seed: seed + k * 7919 + j * 104729, idSlot: slot, cachePrompt: true }); }
      catch (e) { cands.push({ verdict: 'generation_error', diag: String(e.message).slice(0, 80), ans: '', files: null }); break; }
      const tm = res.timings || {}; usage.gens++; usage.promptTokens += tm.prompt_n || 0; usage.cachedTokens += tm.cache_n || 0; usage.genTokens += tm.predicted_n || 0; usage.promptMs += tm.prompt_ms || 0; usage.genMs += tm.predicted_ms || 0;
      const r = mode === 'patch' ? T.applyPatch(res.text, cur) : T.parseFull(res.text, sel.targets, cur);
      let verdict; let diag; let files = null;
      if (r.error) { verdict = mode === 'patch' ? 'patch_fail' : 'format_fail'; diag = r.error; }
      else { files = r.files; const c = await check(files); verdict = c.verdict; diag = c.diag || ''; }
      cands.push({ verdict, diag, ans: res.text, files });
      if (verdict === 'pass') break;
    }
    const good = cands.filter((c) => c.verdict !== 'generation_error');
    if (!good.length) { attempts.push({ n: k + 1, verdict: 'generation_error', diag: cands[0] ? cands[0].diag : '' }); lastVerdict = 'generation_error'; break; }
    const best = good.reduce((a, b) => ((RANK[b.verdict] ?? 4) < (RANK[a.verdict] ?? 4) ? b : a));
    // 컴파일되고 실행된(test_fail/pass) 시도만 현재 상태로 채택한다. 더 나빠진 시도는 되돌린다.
    let accepted = false;
    if (best.files && (RANK[best.verdict] ?? 4) <= bestRank) { cur = best.files; bestRank = RANK[best.verdict] ?? 4; accepted = true; }
    attempts.push({ n: k + 1, verdict: best.verdict, diag: best.diag.slice(0, 160), accepted, candidates: cands.map((c) => c.verdict) });
    lastVerdict = best.verdict; onEvent({ type: 'attempt', attempt: attempts[attempts.length - 1] });
    if (best.verdict === 'pass') { solved = true; break; }
    let fb = T.feedback({ verdict: best.verdict, diag: best.diag, files: best.files, prevDiag, original, mode });
    prevDiag = best.diag;
    if (mode === 'patch') {
      const chg = sel.targets.filter((f) => cur[f] !== original[f]);
      if (!accepted) fb += '\nYour last edits were REJECTED and NOT applied; the files are unchanged from before.';
      if (chg.length) fb += '\nCURRENT state of the files after the edits accepted so far (apply new edits to THIS text; other files are still the originals above):\n' + chg.map((f) => '// ' + f + '\n' + cur[f]).join('\n');
    }
    msgs = [msgs[0], { role: 'assistant', content: best.ans.slice(0, 3000) }, { role: 'user', content: fb + '\n' + (mode === 'patch' ? 'Return only the additional edit blocks needed, written against the CURRENT file text.' : 'Return the corrected complete JSON object only.') }];
  }
  const changed = {}; for (const f of Object.keys(cur)) if (cur[f] !== original[f]) changed[f] = cur[f];
  return { solved, verdict: lastVerdict, files: cur, changed, targets: sel.targets, context: sel.context, attempts, usage };
}

module.exports = { runAgent, httpModel, RANK };
