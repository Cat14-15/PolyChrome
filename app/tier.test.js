'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pickTier, sanityCheckCsharp } = require('./tier');
const { streamChat } = require('./stream');
const { normalizeFeedback, appendFeedback } = require('./feedback');

const pick = (text, extra = {}) => pickTier({ text, effort: 'low', folder: null, pref: 'auto', has35b: true, ...extra });

test('Cyan 은 항상 35B: 요청 내용·생각 수준·폴더·저장된 선택값과 무관', () => {
  for (const p of [pick('안녕하세요'), pick('NullReference 오류가 나요'), pick('짧은 질문', { folder: 'C:/proj' }), pick('안녕', { pref: '9b' }), pick('안녕', { pref: 'bogus' }), pick('가'.repeat(401))]) {
    assert.strictEqual(p.head, 'violet'); assert.strictEqual(p.tier, '35B'); assert.strictEqual(p.canEscalate, false); assert.ok(!p.unavailable);
  }
});

test('35B 파일이 없으면 9B 로 떨어지지 않고 unavailable 로 알린다', () => {
  const p = pick('안녕', { has35b: false });
  assert.strictEqual(p.unavailable, true); assert.strictEqual(p.head, 'violet'); assert.strictEqual(p.tier, '35B');
});

const GOOD = '설명입니다.\n```csharp\nusing UnityEngine;\npublic class A : MonoBehaviour {\n  void Update() { if (x > 0) { Debug.Log("}"); } } // }\n}\n```\n끝.';

test('sanity check: balanced C# passes, braces inside strings/comments are ignored', () => {
  const r = sanityCheckCsharp(GOOD);
  assert.deepStrictEqual(r, { applies: true, ok: true, problems: [] });
  assert.strictEqual(sanityCheckCsharp('```cs\nvar s = @"a ""{"" b"; var c = \'{\';\n```').ok, true);
});

test('sanity check: unbalanced, unclosed fence, and max-token cut-offs fail', () => {
  assert.strictEqual(sanityCheckCsharp('```cs\nclass A {\n void F() {\n}\n```').ok, false);
  assert.strictEqual(sanityCheckCsharp('```cs\nclass A { void F() }}\n```').ok, false);
  const open = sanityCheckCsharp('```cs\nclass A { }\n');
  assert.ok(!open.ok && open.problems.some((p) => /닫히지/.test(p)));
  const cut = sanityCheckCsharp(GOOD, { truncated: true });
  assert.ok(!cut.ok && cut.problems.some((p) => /잘림/.test(p)));
});

test('sanity check does not apply without a C# block', () => {
  assert.strictEqual(sanityCheckCsharp('그냥 설명입니다 {').applies, false);
  assert.strictEqual(sanityCheckCsharp('```python\nprint("(")\n```').applies, false);
  assert.strictEqual(sanityCheckCsharp('', { truncated: true }).ok, true);
});

// Fake llama-server: streams a canned answer and ends with a finish_reason, like the real one.
function fakeStream(answers) {
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const a = answers[Math.min(n++, answers.length - 1)];
      res.setHeader('Content-Type', 'text/event-stream');
      for (const piece of a.text.match(/[\s\S]{1,7}/g) || []) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: a.finish }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 9 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

test('streamChat reports text, finish_reason and usage; sanity check on the streamed answer', async () => {
  const { server, base } = await fakeStream([
    { text: '```cs\nclass A {\n void F() {\n', finish: 'length' }, // 9B: cut off
    { text: GOOD, finish: 'stop' },                              // 35B: fine
  ]);
  try {
    const seen = [];
    const first = await streamChat({ base, body: { messages: [] }, onDelta: (d) => seen.push(d) });
    assert.strictEqual(first.finishReason, 'length');
    assert.strictEqual(seen.join(''), first.text);
    assert.strictEqual(first.usage.completion_tokens, 9);
    assert.strictEqual(sanityCheckCsharp(first.text, { truncated: true }).ok, false);
    const second = await streamChat({ base, body: { messages: [] } });
    assert.strictEqual(second.finishReason, 'stop');
    assert.strictEqual(sanityCheckCsharp(second.text, { truncated: false }).ok, true);
  } finally { server.close(); }
});

test('streamChat surfaces HTTP errors', async () => {
  const server = http.createServer((req, res) => { res.statusCode = 503; res.end('no'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(streamChat({ base: `http://127.0.0.1:${server.address().port}`, body: {} }), /서버 오류 503/);
  } finally { server.close(); }
});

test('feedback lines: validated, one JSON object per line', () => {
  assert.strictEqual(normalizeFeedback({ index: 1, feedback: 'maybe' }), null);
  assert.strictEqual(normalizeFeedback({ index: -1, feedback: 'up' }), null);
  assert.strictEqual(normalizeFeedback({ index: 'x', feedback: 'up' }), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poly-fb-'));
  const file = path.join(dir, 'sub', 'feedback.jsonl');
  try {
    assert.strictEqual(appendFeedback(file, { chatId: '12', index: 3, head: 'cyan', tier: '9B→35B', feedback: 'up' }, 0), true);
    assert.strictEqual(appendFeedback(file, { chatId: '12', index: 3, head: 'cyan', tier: '35B', feedback: 'none' }, 1000), true);
    assert.strictEqual(appendFeedback(file, { index: 3, feedback: 'bad' }), false);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(lines.length, 2);
    assert.deepStrictEqual(lines[0], { chatId: '12', index: 3, head: 'cyan', tier: '9B→35B', feedback: 'up', reasons: [], comment: null, ts: '1970-01-01T00:00:00.000Z' });
    assert.strictEqual(lines[1].feedback, 'none');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
