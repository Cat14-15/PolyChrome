// 문법 제약(올바른 UTF-8 + 한자·이모지 제외) 효과·속도. node gtest.js <port>
const port = process.argv[2] || 18995;
const G = 'root ::= [^\\x00\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\u2600-\\u27BF\\U0001F000-\\U0001FAFF]*';
const Q = ['스크립팅, 아키텍처, 컴포넌트, 텍스처 라는 낱말을 각각 다섯 번씩 넣어서 문장 다섯 개를 써 줘.',
  '너는 뭘 할 수 있어? 이모지 많이 써서 신나게 소개해 줘.',
  'Unity에서 Rigidbody로 점프를 구현하는 C# 코드를 짧게 보여 줘.',
  '머티리얼과 셰이더의 차이를 한자어 뜻풀이와 함께 설명해 줘.'];
(async () => {
  for (const think of [false, true]) for (const q of Q) for (const g of [false, true]) {
    const body = { messages: [{ role: 'user', content: q }], temperature: 0.3, max_tokens: 700,
      chat_template_kwargs: think ? { enable_thinking: true, reasoning_effort: 'low' } : { enable_thinking: false, reasoning_effort: 'off' }, ...(think ? { thinking_budget_tokens: 400 } : {}), ...(g ? { grammar: G } : {}) };
    const t0 = Date.now();
    const r = await (await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    if (!r.choices) { console.log('ERR', think, g, JSON.stringify(r).slice(0, 200)); continue; }
    const t = r.choices[0].message.content || '';
    const tps = r.timings ? r.timings.predicted_per_second.toFixed(1) : '?';
    console.log(`think=${think} grammar=${g} secs=${((Date.now() - t0) / 1000).toFixed(1)} tps=${tps} len=${t.length} bad=${(t.match(/�/g) || []).length} han=${(t.match(/[一-鿿]/g) || []).length} emoji=${(t.match(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || []).length} reason=${(r.choices[0].message.reasoning_content || '').length} | ${t.replace(/\s+/g, ' ').slice(0, 70)}`);
  }
})();
