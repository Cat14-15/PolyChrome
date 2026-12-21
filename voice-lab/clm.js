'use strict';

// Keeps the saved conversation untouched. Compaction selects exact messages;
// it does not invent a summary or claim omitted requirements were preserved.
const crypto = require('crypto');

function terms(text) {
  return new Set((text.toLowerCase().match(/[a-z_][a-z0-9_]{1,}|[\p{L}\p{N}_]{2,}/gu) || []).slice(0, 80));
}

async function prepareContext(messages, countTokens, options = {}) {
  const { limit = 8192, reserve = 2048, margin = 256 } = options;
  if (!Array.isArray(messages) || messages.length < 2 || messages[0].role !== 'system' || messages.at(-1).role !== 'user' ||
      !messages.every((m) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string') ||
      !Number.isInteger(limit) || !Number.isInteger(reserve) || !Number.isInteger(margin) || reserve < 0 || margin < 0 || limit <= reserve + margin) {
    throw new Error('대화 문맥 또는 토큰 예산이 올바르지 않습니다.');
  }
  const budget = limit - reserve - margin;
  const sourceHash = crypto.createHash('sha256').update(JSON.stringify(messages)).digest('hex');
  async function count(ms) {
    const n = await countTokens(ms);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('모델 토큰 수를 확인하지 못했습니다.');
    return n;
  }
  const fullTokens = await count(messages);
  if (fullTokens <= budget) return { messages, sourceHash, promptTokens: fullTokens, omitted: 0 };

  const initial = messages.findIndex((m, i) => i > 0 && m.role === 'user');
  const last = messages.length - 1;
  const prefix = { role: 'system', content: messages[0].content + '\n\n[문맥 안내] 오래된 대화 일부가 생략되었습니다. 없는 내용은 추측하지 말고 필요한 경우 사용자에게 확인하세요.' };
  const selected = new Set([initial, last]);
  const assemble = () => [prefix, ...[...selected].sort((a, b) => a - b).map((i) => messages[i])];
  let used = await count(assemble());
  if (used > budget) throw new Error('첫 요청과 현재 요청만으로 문맥 한도를 넘습니다. 요청 또는 첨부 파일을 줄여 주세요.');

  // Add complete recent turns newest first, then relevant older user messages.
  let boundary = last;
  while (boundary > initial + 1) {
    let start = boundary - 1;
    while (start > initial && messages[start].role !== 'user') start--;
    if (start <= initial) break;
    const added = [];
    for (let i = start; i < boundary; i++) if (!selected.has(i)) { selected.add(i); added.push(i); }
    const n = await count(assemble());
    if (n > budget) { for (const i of added) selected.delete(i); break; }
    used = n; boundary = start;
  }
  const query = terms(messages[last].content);
  const candidates = [];
  for (let i = initial + 1; i < boundary; i++) {
    if (messages[i].role !== 'user' || selected.has(i)) continue;
    let score = 0; for (const word of terms(messages[i].content)) if (query.has(word)) score++;
    if (score) candidates.push({ i, score });
  }
  candidates.sort((a, b) => b.score - a.score || b.i - a.i);
  for (const { i } of candidates.slice(0, 4)) {
    selected.add(i); const n = await count(assemble());
    if (n > budget) selected.delete(i); else used = n;
  }
  return { messages: assemble(), sourceHash, promptTokens: used, omitted: messages.length - 1 - selected.size };
}

module.exports = { prepareContext };
