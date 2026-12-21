'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { runToolAgent } = require('./toolloop_v5');
test('두 번째 파일을 검사할 때 앞에서 고친 파일의 새 내용을 쓴다', async () => {
  const project = { 'Assets/A.cs': 'class A { int x = 1; }', 'Assets/B.cs': 'class B { int y = 1; }' };
  const ed = (f, a, b) => `FILE: ${f}\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE`;
  const out = [ed('A.cs', project['Assets/A.cs'], 'class A { int x = 2; }'), ed('B.cs', project['Assets/B.cs'], 'class B { int y = 2; }'), '{"final":"ok"}', '{"final":"ok"}'];
  const seen = []; let i = 0;
  await runToolAgent({ request: 'fix A and B', project, bridge: null, permission: 'all', check: async (f) => { seen.push(f); return { verdict: 'pass' }; }, callModel: async () => ({ text: out[Math.min(i++, out.length - 1)], timings: {}, usage: {} }) });
  assert.equal(seen.length, 2);
  assert.match(seen[1]['Assets/A.cs'], /x = 2/); assert.match(seen[1]['Assets/B.cs'], /y = 2/);
});
