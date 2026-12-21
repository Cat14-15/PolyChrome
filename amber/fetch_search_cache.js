'use strict';
// Runs the real web search (Wikipedia, via app/web.js) once for every training question and stores the raw results.
// Training answers are built only from these stored results, so every cited address really came from a search.
const fs = require('fs');
const path = require('path');
const web = require('../app/web');

const items = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'search_items.json'), 'utf8'));
const queries = [...items.grounded.map((x) => x.query), ...items.fake];
(async () => {
  const cache = {};
  for (const q of queries) {
    await new Promise((r) => setTimeout(r, 600));
    try { cache[q] = web.formatResults(await web.search(q, { limit: 4 })); console.log('ok ', q); }
    catch (e) { cache[q] = null; console.log('ERR', q, e.message); }
  }
  fs.writeFileSync(path.join(__dirname, 'data', 'search_cache.json'), JSON.stringify(cache, null, 1));
})();
