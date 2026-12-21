'use strict';
// 플라이휠 러너: 시나리오마다 (프로젝트 복사 -> Unity 에디터(GUI)+브리지 -> 에이전트(도구 사용형 루프) -> Unity 종료 -> check_scenario 판정).
// 판정에 통과한 기록만 verified.jsonl 에 쌓는다(요청, 도구 호출 기록, 바뀐 파일/씬 변경, 시간).
// 사용: node run_scenarios.js [--names a,b,c] [--set orig|auto|all] [--perm delegate] [--tries 1] [--out DIR] [--limit N]
// 우리가 띄운 llama-server(포트 8810)와 Unity PID 만 종료한다. 다른 Unity/Dalmaru 프로세스는 건드리지 않는다.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');
const DEMO = path.join(ROOT, 'demo');
const { createAgent } = require(path.join(ROOT, 'app', 'agent', 'service'));
const { HEADS } = require(path.join(ROOT, 'app', 'heads'));

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', path.join(__dirname, 'run_' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)));
const PERM = arg('perm', 'delegate'); const TRIES = Number(arg('tries', '1')); const SET = arg('set', 'all'); const LIMIT = Number(arg('limit', '1000'));
// 루프 버전 표기: 에이전트 코드 파일들의 해시(결과마다 기록). --ver 로 사람이 읽는 이름도 붙인다.
const crypto = require('crypto');
const LOOP_HASH = crypto.createHash('sha1').update(['agent/toolloop.js', 'agent/service.js', 'agent/tools.js', 'policy.js'].map((f) => fs.readFileSync(path.join(ROOT, 'app', f))).join('')).digest('hex').slice(0, 10);
const VER = arg('ver', path.basename(OUT).replace(/^run_/, ''));
const HELD = SET === 'g3' || SET === 'g4' || SET === 'g5' || SET === 'g6' || SET === 'ta' || process.argv.includes('--heldout');   // held-out 세트의 기록은 학습/imatrix 데이터(convos/verified)에 섞지 않는다
const PORT = 8810; const BASE = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });
const logf = (...a) => { const l = new Date().toISOString() + ' ' + a.join(' '); console.log(l); fs.appendFileSync(path.join(OUT, 'run.log'), l + '\n'); };
const py = (script, args, opt = {}) => spawnSync('python', [path.join(DEMO, script), ...args], { encoding: 'utf8', ...opt });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function listScenarios() {
  const out = [];
  const orig = path.join(DEMO, 'scenarios'); const auto = path.join(DEMO, 'scenarios_auto');
  if (SET === 'orig' || SET === 'all') for (const n of fs.readdirSync(orig)) { const f = path.join(orig, n, 'scenario.json'); if (fs.existsSync(f)) out.push({ name: n, auto: false, meta: JSON.parse(fs.readFileSync(f, 'utf8')) }); }
  if (SET === 'auto' || SET === 'all') {
    const vp = path.join(auto, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, meta: JSON.parse(fs.readFileSync(path.join(auto, n, 'scenario.json'), 'utf8')) });
  }
  if (SET === 'g2') {
    const g2 = path.join(DEMO, 'scenarios2_auto'); const vp = path.join(g2, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, g2: true, meta: JSON.parse(fs.readFileSync(path.join(g2, n, 'scenario.json'), 'utf8')) });
  }
  if (SET === 'g3') {
    const g3 = path.join(DEMO, 'scenarios3'); const vp = path.join(g3, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, g3: true, meta: JSON.parse(fs.readFileSync(path.join(g3, n, 'scenario.json'), 'utf8')) });
  }
  if (SET === 'g4') {
    const g4 = path.join(DEMO, 'scenarios4'); const vp = path.join(g4, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, g4: true, meta: JSON.parse(fs.readFileSync(path.join(g4, n, 'scenario.json'), 'utf8')) });
  }
  if (SET === 'g5') {
    const g5 = path.join(DEMO, 'scenarios5'); const vp = path.join(g5, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, g5: true, meta: JSON.parse(fs.readFileSync(path.join(g5, n, 'scenario.json'), 'utf8')) });
  }
  if (SET === 'g6') {
    const g6 = path.join(DEMO, 'scenarios6'); const vp = path.join(g6, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, g6: true, meta: JSON.parse(fs.readFileSync(path.join(g6, n, 'scenario.json'), 'utf8')) });
  }
  if (SET === 'ta') {
    const ta = path.join(DEMO, 'scenarios_ta'); const vp = path.join(ta, 'validated.json'); const val = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : {};
    for (const n of Object.keys(val).sort()) if (val[n].valid) out.push({ name: n, auto: true, ta: true, meta: JSON.parse(fs.readFileSync(path.join(ta, n, 'scenario.json'), 'utf8')) });
  }
  const names = arg('names', null);
  const skip = arg('skip', '').split(',').filter(Boolean);
  return (names ? out.filter((s) => names.split(',').includes(s.name)) : out).filter((s) => !skip.includes(s.name)).slice(0, LIMIT);
}

async function startLlama() {
  const h = HEADS.violet; const M = (f) => path.join(ROOT, 'models', f);
  const args = ['-m', process.env.POLY_MODEL_FILE || h.file, '--host', '127.0.0.1', '--port', String(PORT), '-c', process.env.POLY_CTX || '20480', '-ngl', '99', '--fit', 'off', '--no-webui', '--reasoning', 'off', '-ncmoe', '24', '-t', '8', '-np', '1', ...(process.env.POLY_KV_DIR ? ['--slot-save-path', process.env.POLY_KV_DIR] : []), ...(process.env.POLY_MMPROJ ? ['--mmproj', process.env.POLY_MMPROJ, '--no-mmproj-offload'] : []),
    ...(process.env.POLY_NO_DRAFT ? [] : ['-md', M('Qwen3.5-0.8B-Q4_K_M.gguf'), '-ngld', '99', '--spec-type', 'draft-simple', '--spec-draft-n-max', '6', '--spec-draft-p-min', '0.5'])];   // POLY_NO_DRAFT: Qwen4 등 0.8B 초안과 어휘가 다른 모델
  const dev = process.env.POLY_GPU_DEVICE; if (dev) args.push('--device', dev);
  if (process.env.POLY_LLAMA_EXTRA) args.push(...process.env.POLY_LLAMA_EXTRA.split(' ').filter(Boolean));   // 예: --override-kv qwen35moe.expert_used_count=int:7
  const out = fs.openSync(path.join(OUT, 'llama.log'), 'a');
  const p = spawn(process.env.POLY_LLAMA_SERVER || path.join(ROOT, 'runtime', 'llama-server.exe'), args, { stdio: ['ignore', out, out], windowsHide: true });
  for (let i = 0; i < 360; i++) { if (p.exitCode !== null) throw new Error('llama-server exited ' + p.exitCode); try { if ((await fetch(BASE + '/health')).ok) return p; } catch { /* starting */ } await sleep(1000); }
  p.kill(); throw new Error('llama-server timeout');
}

async function runOne(sc, attempt, seed) {
  const t0 = Date.now(); const rec = { loopHash: LOOP_HASH, ver: VER, set: sc.ta ? 'ta' : sc.g6 ? 'g6' : sc.g5 ? 'g5' : sc.g4 ? 'g4' : sc.g3 ? 'g3' : sc.g2 ? 'g2' : sc.auto ? 'auto' : 'orig', scenario: sc.name, attempt, seed, type: sc.meta.type, mutation: sc.meta.mutation || null, request: sc.meta.request };
  const mk = py('make_scenario.py', [sc.name, '--lib', ...(sc.ta ? ['--ta'] : sc.g6 ? ['--g6'] : sc.g5 ? ['--g5'] : sc.g4 ? ['--g4'] : sc.g3 ? ['--g3'] : sc.g2 ? ['--g2'] : sc.auto ? ['--auto'] : [])]);
  const folder = path.join(DEMO, 'scenario_work', sc.name);
  let pid = null;
  try {
    const st = py('unity_session.py', ['start', folder]);
    const m = /\{.*\}/.exec(st.stdout || ''); if (!m) throw new Error('unity start failed: ' + (st.stdout + st.stderr).slice(-200));
    pid = JSON.parse(m[0]).pid; rec.unitySecs = JSON.parse(m[0]).secs;
    py('unity_session.py', ['call', folder, 'scene.open', JSON.stringify({ path: sc.meta.scene || 'Assets/Scenes/Main.unity' })]);
    const lines = [];
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 900000);
    const svc = createAgent({ base: BASE, shimDll: '', checkDll: path.join(ROOT, 'app', 'agent', 'unitycheck', 'bin', 'UnityCheck.dll'), ensureModel: async () => {}, emit: (t) => lines.push(t.trim()), log: () => {} });
    let r;
    try { r = await svc.run({ folder, request: sc.meta.request, permission: PERM, signal: ctl.signal, seed }); } finally { clearTimeout(to); }
    rec.agentSecs = Math.round((Date.now() - t0) / 1000); rec.agentSolved = r.agent.solved; rec.tools = (r.trace || []).filter((e) => e.type !== 'step').map((e) => e.type + (e.tool ? ':' + e.tool : ''));
    rec.steps = (r.trace || []).filter((e) => e.type === 'step').length; rec.trace = r.trace; rec.files = r.agent.files.map((f) => ({ path: f.path, diff: f.diff })); rec.sceneEdits = r.agent.sceneEdits; rec.text = r.text; if (r.msgs) fs.appendFileSync(path.join(__dirname, HELD ? 'heldout_convos.jsonl' : 'convos.jsonl'), JSON.stringify({ scenario: sc.name, ver: VER, loopHash: LOOP_HASH, seed, msgs: r.msgs }) + '\n');
  } catch (e) { rec.error = String(e.message || e).slice(0, 300); }
  finally { if (pid) { py('unity_session.py', ['stop', String(pid)]); await sleep(4000); } }
  const out = path.join(DEMO, 'logs', 'fw_' + sc.name + '.json');
  const ck = py('check_scenario.py', [folder, out, ...(sc.meta.scene ? [sc.meta.scene] : [])], { timeout: 900000 });
  try { const j = JSON.parse(ck.stdout.trim().split('\n').pop()); rec.check = j.result; rec.pass = !!(j.result && j.result.ok); rec.compileErrors = j.compile_errors; } catch { rec.pass = false; rec.check = null; }
  rec.totalSecs = Math.round((Date.now() - t0) / 1000);
  try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* ignore */ }
  return rec;
}

(async () => {
  const list = listScenarios(); logf('loop', LOOP_HASH, 'ver', VER, 'scenarios', list.length, 'perm', PERM, 'tries', TRIES, 'out', OUT);
  const llama = await startLlama(); logf('llama up pid', llama.pid);
  const results = path.join(OUT, 'results.jsonl'); const verified = path.join(ROOT, 'experiments', 'flywheel', HELD ? 'heldout_verified.jsonl' : 'verified.jsonl');
  try {
    for (const sc of list) {
      for (let a = 0; a < TRIES; a++) {
        let rec; try { rec = await runOne(sc, a, Number(arg('seed0', '1')) + a * 1013); } catch (e) { rec = { scenario: sc.name, attempt: a, error: String(e.message) }; }
        fs.appendFileSync(results, JSON.stringify(rec) + '\n');
        logf(sc.name, 'attempt', a, rec.pass ? 'PASS' : 'FAIL', 'secs', rec.totalSecs, 'steps', rec.steps, 'tools', (rec.tools || []).join(','), rec.error ? 'ERR ' + rec.error : '');
        if (rec.pass) { fs.appendFileSync(verified, JSON.stringify({ loopHash: LOOP_HASH, ver: VER, set: rec.set, scenario: rec.scenario, type: rec.type, mutation: rec.mutation, request: rec.request, trace: rec.trace, files: rec.files, sceneEdits: rec.sceneEdits, steps: rec.steps, secs: rec.agentSecs, seed: rec.seed, perm: PERM, time: new Date().toISOString() }) + '\n'); break; }
      }
    }
  } finally { try { spawnSync('taskkill', ['/PID', String(llama.pid), '/T', '/F']); } catch { /* ignore */ } logf('done'); }
})().catch((e) => { logf('FATAL', e.stack || e); process.exit(1); });
