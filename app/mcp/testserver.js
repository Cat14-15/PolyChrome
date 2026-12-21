'use strict';
// 시험용 MCP 서버(표준 입출력). 도구 두 개: add(두 수 더하기), now(지금 시각)
const rl = require('readline').createInterface({ input: process.stdin });
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
rl.on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'poly-test', version: '1' } } });
  else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'add', description: '두 수를 더합니다', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] } },
    { name: 'now', description: '지금 시각(ISO)', inputSchema: { type: 'object', properties: {} } },
  ] } });
  else if (m.method === 'tools/call') {
    const { name, arguments: a = {} } = m.params || {};
    if (name === 'add') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: String(Number(a.a) + Number(a.b)) }] } });
    else if (name === 'now') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: new Date().toISOString() }] } });
    else out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'unknown tool' }], isError: true } });
  } else if (m.id != null) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } });
});
