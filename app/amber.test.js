'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { runAmber } = require('./amber');

// Minimal fake llama-server: lets the answer loop be tested without a GPU or a model.
function fakeServer(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const b = JSON.parse(body); seen.push(b);
      const out = handler(b);
      if (!b.stream) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: out.content || '' } }] })); return; }
      res.setHeader('Content-Type', 'text/event-stream');
      for (const delta of out.deltas || [{ content: out.content || '' }]) res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, base: `http://127.0.0.1:${server.address().port}` })));
}

const fakeRun = async (call) => {
  const args = JSON.parse(call.function.arguments);
  if (call.function.name === 'web_search') return { ok: true, text: `[1] 유니티\n주소: https://ko.wikipedia.org/wiki/Unity\n2005년에 공개되었다. (검색어: ${args.query})` };
  return { ok: true, text: '제목: 페이지\n주소: https://example.com/\n본문' };
};

const isGate = (b) => /웹 검색이 필요한지/.test(b.messages[0].content);
const isQuery = (b) => /핵심 검색어/.test(b.messages[0].content);

test('a factual question gets an app-run search first, then an answer from the results', async () => {
  const { server, seen, base } = await fakeServer((b) => {
    if (isGate(b)) return { content: 'SEARCH' };
    if (isQuery(b)) return { content: '유니티 공개 연도' };
    return { content: b.messages.some((m) => m.role === 'tool') ? '2005년입니다. 출처: https://ko.wikipedia.org/wiki/Unity' : '기억으로 답' };
  });
  try {
    let text = '';
    const r = await runAmber({ base, messages: [{ role: 'user', content: '유니티는 언제 공개됐어?' }], run: fakeRun, onDelta: (d) => { text += d; } });
    assert.equal(r.trace.length, 1);
    assert.equal(r.trace[0].forced, true);
    assert.deepEqual(r.trace[0].args, { query: '유니티 공개 연도' });
    assert.match(r.text, /2005년/);
    assert.equal(text, r.text, 'the answer is streamed through onDelta');
    const final = seen.at(-1);
    assert.ok(final.messages.some((m) => m.role === 'tool' && /\[안내\]/.test(m.content)), 'tool result carries the grounding note');
    assert.ok(final.messages.some((m) => m.tool_calls), 'assistant tool call is kept in the history');
  } finally { server.close(); }
});

test('small talk is answered directly and no tool is offered a call', async () => {
  const { server, seen, base } = await fakeServer((b) => (isGate(b) ? { content: 'DIRECT' } : { content: '안녕하세요!' }));
  try {
    const r = await runAmber({ base, messages: [{ role: 'user', content: '안녕' }], run: fakeRun });
    assert.equal(r.trace.length, 0);
    assert.equal(r.text, '안녕하세요!');
    assert.equal(seen.filter(isQuery).length, 0);
  } finally { server.close(); }
});

test('with web access off the model is never offered tools and no gate call is made', async () => {
  const { server, seen, base } = await fakeServer(() => ({ content: '그냥 답' }));
  try {
    const r = await runAmber({ base, webEnabled: false, messages: [{ role: 'user', content: '유니티는 언제 공개됐어?' }], run: async () => { throw new Error('must not run'); } });
    assert.equal(r.text, '그냥 답');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].tools, undefined);
  } finally { server.close(); }
});

test('a tool call streamed in pieces by the model is assembled and executed', async () => {
  let n = 0;
  const { server, base } = await fakeServer(() => {
    n++;
    if (n === 1) return { deltas: [{ tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_page', arguments: '{"url":' } }] }, { tool_calls: [{ index: 0, function: { arguments: '"https://example.com/"}' } }] }] };
    return { content: '페이지를 읽었습니다. 출처: https://example.com/' };
  });
  try {
    const r = await runAmber({ base, gate: false, messages: [{ role: 'user', content: 'https://example.com/ 읽어줘' }], run: fakeRun });
    assert.equal(r.trace.length, 1);
    assert.equal(r.trace[0].name, 'read_page');
    assert.deepEqual(r.trace[0].args, { url: 'https://example.com/' });
    assert.match(r.text, /페이지를 읽었습니다/);
  } finally { server.close(); }
});

test('the number of tool calls is capped', async () => {
  const { server, seen, base } = await fakeServer((b) => (b.tools
    ? { deltas: [{ tool_calls: [{ index: 0, id: 'x', function: { name: 'web_search', arguments: '{"query":"a"}' } }] }] }
    : { content: '끝' }));
  try {
    const r = await runAmber({ base, gate: false, maxCalls: 2, messages: [{ role: 'user', content: 'q' }], run: fakeRun });
    assert.equal(r.trace.length, 2);
    assert.equal(r.text, '끝');
    assert.equal(seen.at(-1).tools, undefined, 'after the cap no tools are offered');
  } finally { server.close(); }
});
