'use strict';
// 12-08 자료 붙이기 효과 시험: 사실이 정해진 질문(kb/eval/<set>.json)을 35B 서버(18990)에 물어
//   A=자료 없이, B=자료 붙여서(앱과 같은 buildContext + 언어 짐작) 점수를 비교한다. 정답 판정은 정규식(대소문자 무시).
// 쓰는 법: node kb/evalfacts.js [--set facts_questions|facts_hard] [--n 10] [--limit 2] [--chars 3000] [--only A|B] [--hdr cur|strict] [--out 파일]
// (앱이 떠 있어 35B 가 올라가 있어야 한다. 이 시험은 앱의 서버에 질문만 보낸다.)
const fs = require('fs'); const path = require('path');
const { create } = require('./store'); const A = require('./attach'); const { expand } = require('./query'); const { guessLang } = require('./lang');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const N = +arg('n', 999), LIMIT = +arg('limit', 2), CHARS = +arg('chars', 3000), ONLY = arg('only', ''), OUT = arg('out', ''), HDR = arg('hdr', 'cur');
const BASE = process.env.POLY_BASE || 'http://127.0.0.1:18990';
const Q = JSON.parse(fs.readFileSync(path.join(__dirname, 'eval', arg('set', 'facts_questions') + '.json'), 'utf8')).slice(0, N);
const store = create({ dir: path.join(process.env.APPDATA, 'Polychrome', 'kb'), trash: async () => {} });
const SYS = '당신은 PolyChrome 입니다. 질문에 한국어로 간결하게(5문장 이내) 정확히 답하세요.';

// 지시문 변형: cur=지금 것, strict=자료에 없는 이름·세부 내용을 덧붙이지 말라고 못박음
function withHdr(ctx) {
  if (!ctx || HDR === 'cur') return ctx;
  if (HDR === 'strict') return ctx + '\n\n[답하는 법] 위 자료에 적힌 이름·시그니처·숫자만 쓰세요. 자료에 없는 함수·클래스·옵션 이름을 기억으로 덧붙이지 마세요. 자료에 답이 없으면 없다고 말하세요. 코드 예시는 자료에 있는 것을 쓰세요.';
  // strict2: 자료가 질문과 관련 있으면 자료의 이름만 쓰고, 무관하면 무시하고 아는 대로 답하되 불확실한 이름은 쓰지 않는다
  if (HDR === 'strict2') return ctx + '\n\n[답하는 법] 위 자료가 질문과 관련 있으면 자료에 적힌 이름·시그니처·숫자만 쓰고, 자료에 없는 함수·클래스·옵션 이름을 기억으로 덧붙이지 마세요. 자료가 질문과 관련 없으면 자료는 무시하고 아는 대로 답하되, 확실하지 않은 함수·옵션 이름은 쓰지 마세요.';
  return ctx;
}
// 답 속 `이름` 이나 a.b 모양 토큰 중 자료(ctx)와 질문에 글자 그대로 없는 것의 개수(지어낸 이름의 대리 지표)
function unsupported(ans, ctx, q) {
  const hay = (ctx || '') + ' ' + q; const toks = new Set();
  for (const m of ans.matchAll(/`([A-Za-z_][\w.:<>\[\]]*(?:\(\))?)`/g)) toks.add(m[1]);
  for (const m of ans.matchAll(/\b([A-Za-z_]\w*\.[A-Za-z_][\w.]*)\b/g)) toks.add(m[1]);
  let n = 0; for (const t of toks) { const core = t.replace(/\(\)$/, ''); if (core.length < 4) continue; if (!hay.includes(core)) n++; }
  return n;
}

async function ask(q, ctx) {
  const t = Date.now();
  const messages = [{ role: 'system', content: SYS + (ctx ? '\n\n' + withHdr(ctx) : '') }, { role: 'user', content: q }];
  const r = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages, temperature: 0, max_tokens: 700 }) });
  const j = await r.json(); const c = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
  return { text: c, ms: Date.now() - t, tokens: (j.usage && j.usage.prompt_tokens) || 0 };
}

(async () => {
  const res = []; const tot = { A: 0, B: 0 }; let unsupTot = 0; let n = 0, attached = 0, ptA = 0, ptB = 0, msA = 0, msB = 0;
  for (const [q, re] of Q) {
    const rx = new RegExp(re, 'i'); n++;
    const row = { q };
    if (ONLY !== 'B') { const a = await ask(q); row.A = rx.test(a.text); tot.A += row.A ? 1 : 0; ptA += a.tokens; msA += a.ms; row.a = a.text.slice(0, 900); }
    if (ONLY !== 'A') {
      const ex = await expand(q, { glossary: true, model: false });
      const lang = guessLang(q);
      const kb = A.buildContext(store, q, { head: arg('head', 'amber'), extra: ex.terms, limit: LIMIT, maxChars: CHARS, prefer: lang && lang.cat });
      if (kb.text) attached++;
      const b = await ask(q, kb.text); row.B = rx.test(b.text); row.unsup = unsupported(b.text, kb.text, q); unsupTot += row.unsup;
      tot.B += row.B ? 1 : 0; ptB += b.tokens; msB += b.ms; row.b = b.text.slice(0, 900); row.refs = kb.refs.map((x) => x.heading).join(' | ');
    }
    res.push(row);
    console.log(`${n}/${Q.length} A=${row.A === undefined ? '-' : row.A ? 'O' : 'X'} B=${row.B === undefined ? '-' : row.B ? 'O' : 'X'} unsup=${row.unsup === undefined ? '-' : row.unsup}  ${q.slice(0, 40)}`);
  }
  console.log(`\n자료 없이 ${tot.A}/${n} · 자료 붙여서 ${tot.B}/${n} (자료가 붙은 질문 ${attached}개) · 평균 입력 토큰 ${Math.round(ptA / n)} → ${Math.round(ptB / n)} · 평균 시간 ${Math.round(msA / n)}ms → ${Math.round(msB / n)}ms · 자료에 없는 이름 총 ${unsupTot}개 [hdr=${HDR}]`);
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ args: { LIMIT, CHARS, HDR }, tot, n, attached, unsupTot, res }, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
