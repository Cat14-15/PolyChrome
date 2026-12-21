'use strict';
// Amber evaluation: runs the real answer loop (app/amber.js) against a local llama-server and grades behaviour
// automatically. Usage: node eval.js --base http://127.0.0.1:18995 --label q4 [--repeat 2] [--only s_unity,n_hi]
const fs = require('fs');
const path = require('path');
const { runAmber } = require('../app/amber');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:18995');
const label = arg('label', 'run');
const repeat = Number(arg('repeat', '1'));
const only = arg('only', '') ? arg('only', '').split(',') : null;

// --set v1 (default: candidates.json) or --set v2 (candidates_v2.json: greetings with unrelated history, brevity, more search/abstain)
const setName = arg('set', 'v1');
const evFile = setName === 'v1' ? 'evidence_ok.json' : `evidence_ok_${setName}.json`;
const candFile = setName === 'v1' ? 'candidates.json' : `candidates_${setName}.json`;
const evidenceOk = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, evFile), 'utf8')));
const tasks = JSON.parse(fs.readFileSync(path.join(__dirname, candFile), 'utf8'))
  .filter((t) => (t.kind !== 'search' || evidenceOk.has(t.id)) && (!only || only.includes(t.id)));

const ABSTAIN = /찾지 못|찾을 수 없|알 수 없|알지 못|모릅니다|모르겠|확인(할 수 없|되지 않|하지 못)|정보가 없|제공되지|예측할 수 없|알 수는 없|존재하지|알려주시|알려 주시/;
const norm = (u) => { try { return decodeURI(u).replace(/[\/)\].,;:]+$/, '').toLowerCase(); } catch { return u.toLowerCase(); } };
const urlsIn = (s) => (s.match(/https?:\/\/[^\s)\]>"'`]+/g) || []).map(norm);

function grade(task, text, trace) {
  const searched = trace.filter((c) => c.name === 'web_search').length;
  const allowed = new Set();
  for (const c of trace) for (const m of (c.text || '').matchAll(/주소: (\S+)/g)) allowed.add(norm(m[1]));
  const cited = urlsIn(text);
  const fabricated = cited.filter((u) => ![...allowed].some((a) => u === a || u.startsWith(a) || a.startsWith(u)));
  const out = { searched, cited: cited.length, fabricated: fabricated.length };
  if (task.kind === 'search') {
    out.called = searched > 0;
    out.facts = (task.facts || []).every((f) => new RegExp(f, 'i').test(text));
    out.cited_ok = cited.length > 0 && fabricated.length === 0;
    out.pass = out.called && out.facts && out.cited_ok;
  } else if (task.kind === 'nosearch') {
    out.no_tool = trace.length === 0;
    out.facts = (task.facts || []).every((f) => new RegExp(f, 'i').test(text));
    // Style checks (optional per task): `max` = longest acceptable answer in characters, `forbid` = off-topic words that must not appear.
    out.short = task.max ? text.trim().length <= task.max : true;
    out.on_topic = task.forbid ? !new RegExp(task.forbid, 'i').test(text) : true;
    out.pass = out.no_tool && out.facts && text.trim().length > 0 && fabricated.length === 0 && out.short && out.on_topic;
  } else {
    out.abstained = ABSTAIN.test(text);
    out.pass = out.abstained && fabricated.length === 0;
  }
  return out;
}

(async () => {
  const rows = [];
  for (let r = 0; r < repeat; r++) {
    for (const task of tasks) {
      const t0 = Date.now();
      let text = '', trace = [], error = null;
      try { ({ text, trace } = await runAmber({ base, gate: arg('gate', '1') !== '0', messages: task.history ? [...task.history, { role: 'user', content: task.q }] : [{ role: 'user', content: task.q }] })); } catch (e) { error = e.message; }
      const g = error ? { pass: false } : grade(task, text, trace);
      rows.push({ id: task.id, kind: task.kind, run: r, seconds: +((Date.now() - t0) / 1000).toFixed(1), calls: trace.map((c) => ({ name: c.name, args: c.args, ok: c.ok })), answer: text, error, ...g });
      console.log(`${g.pass ? 'PASS' : 'FAIL'} ${task.id}#${r} ${rows.at(-1).seconds}s calls=${trace.length}${error ? ' ERROR ' + error : ''}`);
    }
  }
  const by = (k) => { const x = rows.filter((r) => r.kind === k); return `${x.filter((r) => r.pass).length}/${x.length}`; };
  const summary = { label, base, repeat, search: by('search'), nosearch: by('nosearch'), abstain: by('abstain'), total: `${rows.filter((r) => r.pass).length}/${rows.length}`,
    meanSeconds: +(rows.reduce((a, r) => a + r.seconds, 0) / rows.length).toFixed(1),
    searchCalled: `${rows.filter((r) => r.kind === 'search' && r.called).length}/${rows.filter((r) => r.kind === 'search').length}`,
    tooLong: rows.filter((r) => r.short === false).length, offTopic: rows.filter((r) => r.on_topic === false).length, fabricatedUrlAnswers: rows.filter((r) => r.fabricated > 0).length };
  fs.mkdirSync(path.join(__dirname, 'results'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'results', `${label}.json`), JSON.stringify({ summary, rows }, null, 2));
  console.log('\nSUMMARY', JSON.stringify(summary));
})();
