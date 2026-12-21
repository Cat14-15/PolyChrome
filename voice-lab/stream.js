'use strict';
// Streams one llama-server chat completion and returns the text plus finish_reason (needed to detect "cut off at max tokens").
async function streamChat({ base, body, signal, onDelta, onReasoning }) {
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ ...body, stream: true }),
  });
  if (!res.ok) throw new Error(`서버 오류 ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', text = '', usage = null, timings = null, finishReason = null, thought = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const ch = j.choices && j.choices[0];
        if (ch && ch.delta && ch.delta.reasoning_content && !thought) { thought = true; if (onReasoning) onReasoning(); }
        if (ch && ch.delta && ch.delta.content) { text += ch.delta.content; if (onDelta) onDelta(ch.delta.content); }
        if (ch && ch.finish_reason) finishReason = ch.finish_reason;
        if (j.usage) usage = j.usage;
        if (j.timings) timings = j.timings;
      } catch { /* partial json */ }
    }
  }
  return { text, usage, timings, finishReason, thought };
}
module.exports = { streamChat };
