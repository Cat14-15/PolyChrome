'use strict';
// 12-07 자료 창고 찾기 시험: node kb/eval.js [base|gloss|model|both] [팩 폴더]
//   문제마다 상위 5개 안에 정답 문서가 있으면 '문서 적중', 그 조각 안에 정답 멤버 이름까지 있으면 '조각 적중'.
//   model/both 는 Quartz(0.8B, 127.0.0.1:18991)가 켜져 있어야 한다(앱이 띄움).
const path = require('path');
const fs = require('fs');
const { create } = require('./store');
const { expand } = require('./query');

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const mode = ARGS[0] || 'base';
const dir = ARGS[1] || path.join(process.env.APPDATA, 'Polychrome', 'kb');
const Q = JSON.parse(fs.readFileSync(path.join(__dirname, 'eval', process.argv.includes('--holdout') ? 'questions_holdout.json' : 'questions.json'), 'utf8'));
const store = create({ dir, trash: async () => {} });
const VEC = process.argv.includes('--vec') ? 'http://127.0.0.1:18993' : null; // 12-07 뜻으로 찾기(임베딩 서버가 떠 있어야 함)

(async () => {
  const missing = [];
  for (const [, gold] of Q) for (const g of gold.split('|')) if (!store.hasDoc(g)) missing.push(g);
  if (missing.length) console.log('정답 문서가 팩에 없음:', [...new Set(missing)].join(', '));
  const tally = { ko: { n: 0, doc: 0, chunk: 0 }, en: { n: 0, doc: 0, chunk: 0 } }; const fails = []; let ms = 0;
  for (const [q, gold, member, lang] of Q) {
    const golds = gold.split('|');
    const t = Date.now();
    const ex = await expand(q, { glossary: mode === 'gloss' || mode === 'both', model: mode === 'model' || mode === 'both' });
    const qvec = VEC ? (await require('./embed').embed([q], { url: VEC }))[0] : null;
    const hits = store.search(q, { limit: 5, extra: ex.terms, qvec });
    ms += Date.now() - t;
    const docHit = hits.findIndex((h) => golds.includes(h.doc));
    const chunkHit = hits.findIndex((h) => golds.includes(h.doc) && (!member || store.read(h.pack, h.id).text.includes(member)));
    const s = tally[lang]; s.n++; if (docHit >= 0) s.doc++; if (chunkHit >= 0) s.chunk++;
    if (chunkHit < 0) fails.push(`${q}  [정답 ${golds[0]}${member ? '.' + member : ''}]  추가어: ${ex.terms.join(' ') || '-'}  -> ${hits.slice(0, 3).map((h) => h.doc.replace(/^(UnityEngine|System)\./, '')).join(', ') || '없음'}`);
  }
  const pct = (a, b) => `${a}/${b} (${Math.round((100 * a) / b)}%)`;
  console.log(`\n[${mode}] 한국어 문서 ${pct(tally.ko.doc, tally.ko.n)} · 조각 ${pct(tally.ko.chunk, tally.ko.n)} | 영어 문서 ${pct(tally.en.doc, tally.en.n)} · 조각 ${pct(tally.en.chunk, tally.en.n)} | 평균 ${(ms / Q.length).toFixed(0)}ms`);
  if (process.argv.includes('--fails')) console.log(fails.join('\n'));
  fs.mkdirSync(path.join(__dirname, 'eval', 'results'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'eval', 'results', `${mode}${VEC ? '_vec' : ''}${process.argv.includes('--holdout') ? '_holdout' : ''}.json`), JSON.stringify({ mode, at: new Date().toISOString(), tally, fails }, null, 1));
  store.close();
})();
