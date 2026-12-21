'use strict';
// 도구 사용형 에이전트 루프: 모델이 매 턴 "도구 호출(JSON) / 코드 수정 블록 / 종료(final)" 중 하나를 고르고, 결과를 받아 다시 고른다.
// 코드 수정은 기존 방식: 패치 적용 -> 컴파일 검사(check) -> Unity 에 code.apply(컴파일 대기) -> 필요하면 play.run 으로 확인.
// 모든 도구 호출·쓰기는 공통 권한 정책(policy.js)을 거친다.
const T = require('./tools');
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
  'B) Code edit blocks (use this to change C# scripts):\n' +
  'FILE: <filename>\n<<<<<<< SEARCH\n<a few original lines, copied exactly>\n=======\n<the replacement lines>\n>>>>>>> REPLACE\n' +
  '   SEARCH must match the current file text exactly (changed lines plus 1-2 lines of context). Your edit is compiled automatically and you get the result.\n' +
  'C) When the problem is fixed and verified, reply {"final":"one sentence about what you fixed"}.\n' +
  'Guidance: FIRST read the script code shown below: many bugs are visible right there (a wrong comparison, a missing line, a wrong value) - if you can see the cause, edit it immediately without calling tools. If the symptom might come from scene setup (a tag, a missing component, a wrong value) check the scene or console first. ' +
  'If the cause is in a script, edit it. After a fix, verify with play.run when the behaviour can be observed. Prefer the smallest change. Do not use a tool twice with the same arguments.\n';

function buildToolPrompt({ files, targets, context, request }) {
  const ctx = context.length ? '\n\nOther project files (reference):\n' + context.map((f) => '// ' + f + '\n' + files[f]).join('\n') : '';
  const tg = targets.map((f) => '// ' + f + '\n' + files[f]).join('\n');
  return TOOL_INSTR + ctx + '\n\nMain files (you may edit these and any other file shown above):\n' + tg + '\n\nRequest: ' + request;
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
const TOOL_NAMES = ['scene.tree', 'object.inspect', 'console.read', 'play.run', 'object.set'];
function parseAction(text) {
  if (text.includes('<<<<<<< SEARCH')) return { kind: 'patch', text };
  const j = extractJson(text);
  if (j && typeof j.final === 'string') return { kind: 'final', summary: j.final };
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
async function runToolAgent(o) {
  const { request, project, bridge, callModel, check, permission = 'ask', approve, maxSteps = 10, slot = 0, seed = 1, ctxTokens = 10500, onEvent = () => {} } = o;
  const sel = T.selectFiles(project, request, { targets: o.targets, nTargets: o.nTargets || 3, ctxTokens });
  const original = { ...project }; let cur = { ...project };           // 수정은 전체 프로젝트 상태에 누적
  let msgs = [{ role: 'user', content: buildToolPrompt({ files: project, targets: sel.targets, context: sel.context, request }) }];
  const trace = []; const usage = { gens: 0, genTokens: 0, promptTokens: 0, cachedTokens: 0 };
  const seen = new Set(); let applied = {}; let pending = null; let final = null; let lastPatchOk = false; let verified = false;
  let idle = 0; let changeSeq = 0; let lastPlay = null; const failed = new Map(); const summaryBits = [];
  const ev = (e) => { trace.push(e); try { onEvent(e); } catch { /* ui error */ } };
  const whyOf = (t) => String(t || '').replace(/```[\s\S]*?```/g, '').replace(/<<<<<<<[\s\S]*/, '').replace(/\{[\s\S]*\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const target = (f) => (f in cur ? f : Object.keys(cur).find((k) => k.endsWith('/' + f) || k === f));

  for (let step = 1; step <= maxSteps; step++) {
    ev({ type: 'step', n: step, max: maxSteps });
    let res;
    try { res = await callModel(msgs, { temperature: 0.6, seed: seed + step * 7919, idSlot: slot, cachePrompt: true, maxTokens: 900 }); }
    catch (e) { ev({ type: 'error', message: 'model: ' + e.message }); break; }
    const tm = res.timings || {}; usage.gens++; usage.genTokens += tm.predicted_n || 0; usage.promptTokens += tm.prompt_n || 0; usage.cachedTokens += tm.cache_n || 0;
    const act = parseAction(res.text);
    msgs.push({ role: 'assistant', content: res.text.slice(0, 2500) });
    let obs;

    if (act.kind === 'final') { final = act.summary; ev({ type: 'final', summary: final }); break; }
    else if (act.kind === 'invalid') { ev({ type: 'invalid', text: res.text.slice(0, 200) }); obs = 'Format error: reply with exactly one action: a JSON tool call, edit blocks, or {"final":"..."}.'; }
    else if (act.kind === 'tool') {
      const key = act.tool + JSON.stringify(act.args);
      const dec = P.decideUnity(permission, act.tool);
      const known = ['scene.tree', 'object.inspect', 'console.read', 'play.run', 'object.set'].includes(act.tool);
      if (!known) obs = `Unknown tool: ${act.tool}. Use scene.tree, object.inspect, console.read, play.run or object.set.`;
      else if (!bridge) obs = 'Unity is not connected, tools are unavailable. Fix the code with edit blocks.';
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
              const st = await bridge.playRun({ seconds: Math.min(Number(act.args.seconds) || 4, 15), watch: act.args.watch || [], setup: act.args.setup || [] });
              const clean = !(st.errors || []).length; const sm = summarizePlay(st); const sig = JSON.stringify([(st.samples || []).slice(-1).map((x) => x.values), st.errors || []]);
              verified = clean; ev({ type: 'play', summary: sm, errors: st.errors || [] });
              if (clean && changeSeq > 0 && lastPlay && lastPlay.seq === changeSeq && lastPlay.sig === sig) {
                // 같은 상태에서 같은 관찰이 반복됨: 루프가 직접 마무리한다(모델에 맡기지 않음).
                final = 'Changed: ' + (summaryBits.join('; ') || 'see edits') + '. Verified by play run: ' + sm;
                ev({ type: 'final', summary: final, auto: true }); obs = null; break;
              }
              lastPlay = { seq: changeSeq, sig };
              obs = fmtPlay(st) + (clean ? (lastPlay && changeSeq > 0 ? '\nNo console errors and the observed values are as above. This is verified; reply {"final":"..."} now unless you still see a problem.' : '\nNo console errors during play. If the problem is fixed, reply {"final":"..."} now.') : '');
            } else if (act.tool === 'object.set') {
              const r = await bridge.call('object.set', act.args);
              obs = 'object.set OK: ' + (r.changes || []).map((c) => `${c.what}: ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`).join('; ') + (r.saved ? ' (scene saved)' : '') + '. Verify with play.run if useful, otherwise finish with {"final":"..."}.';
              applied['(scene) ' + act.args.path] = JSON.stringify(r.changes); ev({ type: 'set', path: act.args.path, changes: r.changes }); verified = false; changeSeq++; summaryBits.push('scene ' + act.args.path + ' ' + (r.changes || []).map((c) => c.what + ' ' + JSON.stringify(c.from) + '->' + JSON.stringify(c.to)).join(', '));
            }
          } catch (e) { obs = `Tool error: ${e.message}. Do not repeat the same call; use the other tools to find the cause or edit the code.`; failed.set(key, String(e.message).slice(0, 80)); ev({ type: 'tool-error', tool: act.tool, message: e.message }); }
        }
      }
    } else if (act.kind === 'patch') {
      const names = Object.keys(cur);
      const r = T.applyPatch(act.text, cur);
      if (r.error) { obs = 'Edit failed: ' + r.error + ' Re-read the CURRENT file text and try again.'; ev({ type: 'patch-fail', message: r.error }); }
      else {
        const next = r.files;                                            // 전체 상태(applyPatch 는 바뀐 파일을 반영한 전체 맵)
        const changed = {}; for (const f of Object.keys(next)) if (next[f] !== cur[f]) changed[f] = next[f];
        ev({ type: 'patch', files: Object.keys(changed) });
        // 요청과 관계없는 Editor 스크립트(빌드·점검 도구 등)는 수정 근거가 없으면 건드리지 않는다.
        const editorWanted = /에디터|editor|빌드|build|inspector|인스펙터/i.test(request);
        const outOfScope = editorWanted ? [] : Object.keys(changed).filter((f) => f.startsWith('Assets/Editor/') || f.includes('/Editor/'));
        const chk = outOfScope.length ? { verdict: 'scope' } : Object.keys(changed).length ? await check(changed) : { verdict: 'noop' };
        if (chk.verdict === 'scope') {
          obs = 'Edit REJECTED: ' + outOfScope.join(', ') + ' is an Editor/build script unrelated to the request. Fix the problem in the game scripts, scene or prefab instead; files are unchanged.';
          ev({ type: 'patch-fail', message: 'out of scope: ' + outOfScope.join(', ') });
        } else if (chk.verdict === 'noop') {
          obs = 'That edit changes nothing (SEARCH and REPLACE are identical or the file already has this text). If the script already looks correct, the cause is probably in the scene or a prefab: use object.inspect (look for "(disabled)" components, null references, wrong numbers) and fix it with object.set.';
        } else if (chk.verdict !== 'pass') {
          obs = T.feedback({ verdict: chk.verdict, diag: chk.diag, files: null, original: {}, mode: 'patch' }) + '\nThe edit was REJECTED and NOT applied; files are unchanged. Edit blocks are matched against the CURRENT text.';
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
                if (a.ok) { obs = 'Edit applied; Unity compiled with no errors.'; lastPatchOk = true; verified = false; changeSeq++; summaryBits.push('code ' + Object.keys(changed).join(', ')); ev({ type: 'compiled', ok: true }); }
                else { obs = 'Edit applied but Unity reports compile errors: ' + a.errors.slice(0, 5).map((e) => `${e.file}(${e.line}): ${e.message}`).join(' | '); ev({ type: 'compiled', ok: false, errors: a.errors }); }
              } catch (e) { obs = 'Unity apply failed: ' + e.message; ev({ type: 'tool-error', tool: 'code.apply', message: e.message }); }
            }
          }
        }
      }
    }
    // 조사만 반복하고 수정하지 않으면 코드를 직접 고치라고 재촉한다(3턴 연속 진전 없음).
    const progressed = act.kind === 'patch' ? !/REJECTED|failed|Not allowed/i.test(obs || '') : act.kind === 'tool' && ['object.set', 'play.run'].includes(act.tool) && !/^(Tool error|Not allowed|That exact)/.test(obs || '');
    idle = progressed ? 0 : idle + 1;
    if (idle >= 3 && !final) obs = (obs || '') + '\nYou have spent several turns without changing anything. Stop investigating: re-read the code above, pick the most likely cause and reply with an edit block now (or {"final":"..."} if it is already fixed).';
    obs = clip(obs || '(no result)');
    msgs.push({ role: 'user', content: 'RESULT:\n' + obs + '\nNext action?' });
  }
  const changedFiles = {}; for (const f of Object.keys(cur)) if (cur[f] !== original[f]) changedFiles[f] = cur[f];
  const sceneEdits = Object.keys(applied).filter((k) => k.startsWith('(scene)'));
  return { solved: !pending && (final !== null || verified) && (lastPatchOk || sceneEdits.length > 0), final, trace, applied, changed: changedFiles, pending, verified, usage, msgs, targets: sel.targets, context: sel.context };
}

module.exports = { runToolAgent, parseAction, extractJson, buildToolPrompt, TOOL_INSTR, fmtTree, fmtInspect, fmtConsole, fmtPlay };
