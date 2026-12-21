// For each must-search candidate: does the Wikipedia intro text that a search returns actually contain the answer?
const web = require('../app/web'); const fs = require('fs');
const setName = process.argv[2] || 'v1';
const cands = JSON.parse(fs.readFileSync(setName === 'v1' ? 'candidates.json' : `candidates_${setName}.json`, 'utf8')).filter((c) => c.kind === 'search');
(async () => {
  const keep = [];
  for (const c of cands) {
    await new Promise((r) => setTimeout(r, 500));
    let ok = false, n = 0;
    for (const query of [c.q.replace(/[?]/g, ''), c.q.replace(/(은|는|이|가)? ?(누가|언제|몇|어디|뭐).*$/, '').trim()]) {
      try { const rs = await web.search(query, { limit: 4 }); n = rs.length; ok = rs.some((r) => new RegExp(c.evidence, 'i').test(r.snippet + ' ' + r.title)); if (ok) break; } catch (e) { console.log('   err', c.id, e.message); }
    }
    console.log(ok ? 'OK ' : 'NO ', c.id, 'results:', n); if (ok) keep.push(c.id);
  }
  fs.writeFileSync(setName === 'v1' ? 'evidence_ok.json' : `evidence_ok_${setName}.json`, JSON.stringify(keep));
})();
