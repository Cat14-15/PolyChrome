// 글자가 깨지는 자리의 토큰(바이트)과 후보 확률을 본다. node tokprobe.js <port>
const port = process.argv[2] || 18995;
(async () => {
  for (let k = 0; k < 4; k++) {
    const body = { messages: [{ role: 'user', content: '스크립팅, 아키텍처, 컴포넌트, 텍스처 라는 낱말을 각각 다섯 번씩 넣어서 문장 다섯 개를 써 줘.' }],
      temperature: 0, max_tokens: 400, logprobs: true, top_logprobs: 4, ...(process.env.GRAMMAR ? { grammar: process.env.GRAMMAR } : {}), chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } };
    const r = await (await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    const lp = r.choices[0].logprobs && r.choices[0].logprobs.content; if (!lp) { console.log('no logprobs', JSON.stringify(r).slice(0, 300)); return; }
    const txt = r.choices[0].message.content; console.log('run', k, 'bad', (txt.match(/�/g) || []).length);
    let shown = 0;
    for (let i = 0; i < lp.length && shown < 4; i++) {
      const t = lp[i]; const bytes = t.bytes ? Buffer.from(t.bytes) : Buffer.from(t.token);
      let ok = true; try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { ok = false; }
      if (!ok) {
        const ctx = lp.slice(Math.max(0, i - 2), i + 3).map((x) => `[${x.token}|${x.bytes ? Buffer.from(x.bytes).toString('hex') : ''}|${x.logprob.toFixed(2)}]`).join(' ');
        const alts = (t.top_logprobs || []).map((a) => `${a.token}:${a.bytes ? Buffer.from(a.bytes).toString('hex') : ''}:${a.logprob.toFixed(2)}`).join('  ');
        console.log('  at', i, ctx, '\n     alts', alts); shown++;
      }
    }
  }
})();
