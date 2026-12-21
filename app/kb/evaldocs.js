'use strict';
// 12-07 공식 문서 팩 찾기 시험: node kb/evaldocs.js [팩 폴더]  — 상위 5개 안에 정답(문서 번호에 들어 있는 글자)이 있으면 적중
const path = require('path'); const fs = require('fs');
const { create } = require('./store'); const { expand } = require('./query');
const dir = process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(process.env.APPDATA, 'Polychrome', 'kb');
const Q = JSON.parse(fs.readFileSync(path.join(__dirname, 'eval', 'docs_questions.json'), 'utf8'));
const store = create({ dir, trash: async () => {} });
const VEC = process.argv.includes('--vec') ? 'http://127.0.0.1:18993' : null; // 뜻으로 찾기까지 켜고 시험(임베딩 서버가 떠 있어야 함)
(async () => {
  let n = 0, top1 = 0, top5 = 0; const fails = [];
  for (const [q, gold] of Q) {
    const ex = await expand(q, { glossary: true, model: false });
    const qvec = VEC ? (await require('./embed').embed([q], { url: VEC }))[0] : null;
    const ALL = ['개발/웹', '개발/Python', '개발/Rust', '개발/Go', '개발/Kotlin', '개발/Swift', '개발/C++', '개발/Lua', '개발/SQL', '개발/Dart', '개발/Java', '개발/Julia', '개발/Elixir', '개발/도구'];
    const g = process.argv.includes('--lang') ? require('./lang').guessLang(q) : null;
    let hits = g ? store.search(q, { qvec, categories: [g.cat], limit: 5, extra: ex.terms }) : [];
    if (!hits.length && !(g && g.via === 'question' && process.argv.includes('--strict'))) hits = store.search(q, { qvec, categories: ['개발/웹', '개발/Python', '개발/Rust', '개발/Go', '개발/Kotlin', '개발/Swift', '개발/C++', '개발/Lua', '개발/SQL', '개발/Dart', '개발/Java', '개발/Julia', '개발/Elixir', '개발/도구'], limit: 5, extra: ex.terms });
    const ok = (h) => gold.split('|').some((g) => h.doc.toLowerCase().includes(g.toLowerCase()) || (h.heading || '').toLowerCase().includes(g.toLowerCase()));
    if (process.env.DBG) console.log(q, hits.length, hits[0] && hits[0].doc);
    n++; if (hits[0] && ok(hits[0])) top1++; if (hits.some(ok)) top5++; else fails.push(q + ' -> ' + hits.slice(0, 2).map((h) => h.doc.slice(-40)).join(' | '));
  }
  console.log(`문서 팩 찾기${VEC ? '(뜻으로 찾기 포함)' : ''}: 1위 ${top1}/${n} (${Math.round(top1 * 100 / n)}%) · 5위 안 ${top5}/${n} (${Math.round(top5 * 100 / n)}%)`);
  if (fails.length) console.log('못 찾음:\n  ' + fails.join('\n  '));
})();
