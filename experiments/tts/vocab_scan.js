// 12-07 Qwen4 어휘에서 '혼자서는 깨진 글자(불완전 UTF-8)'인 토큰과 한자(CJK) 토큰을 찾는다.
// 한국어 답에서 글자 깨짐(�)과 한자 섞임을 줄이려고 logit_bias 로 낮추는 데 쓴다.
// 사용: node vocab_scan.js <port> <out.json>
const port = process.argv[2] || 18995, out = process.argv[3] || 'bias_tokens.json';
const base = `http://127.0.0.1:${port}`;
(async () => {
  const m = await (await fetch(base + '/v1/models')).json();
  const nv = (m.data && m.data[0] && m.data[0].meta && m.data[0].meta.n_vocab) || 151936;
  console.log('n_vocab', nv);
  const broken = [], han = [];
  let next = 0;
  async function worker() {
    for (;;) {
      const id = next++; if (id >= nv) return;
      let t;
      try { const r = await fetch(base + '/detokenize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tokens: [id] }) }); t = (await r.json()).content; } catch { continue; }
      if (typeof t !== 'string' || !t) continue;
      if (t.includes('�')) broken.push(id);
      else if (/[㐀-䶿一-鿿豈-﫿]/.test(t)) han.push(id);
    }
  }
  const t0 = Date.now();
  await Promise.all(Array.from({ length: 24 }, worker));
  require('fs').writeFileSync(out, JSON.stringify({ n_vocab: nv, broken, han }));
  console.log('broken', broken.length, 'han', han.length, 'secs', (Date.now() - t0) / 1000);
})();
