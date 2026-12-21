'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createManager } = require('./manager');

test('MCP: 서버 추가 -> 도구 목록 -> 부르기 -> 끄기', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polymcp-'));
  const m = createManager({ dir });
  try {
    const id = m.addServer({ name: '시험', command: process.execPath, args: [path.join(__dirname, 'testserver.js')] });
    const tools = await m.tools();
    assert.deepStrictEqual(tools.map((t) => t.name).sort(), ['add', 'now']);
    const r = await m.call(id, 'add', { a: 2, b: 40 });
    assert.strictEqual(r.text, '42');
    assert.strictEqual(m.list().servers[0].running, true);
    m.setServerOn(id, false);
    await assert.rejects(() => m.call(id, 'add', { a: 1, b: 1 }));
  } finally { m.stopAll(); }
});

test('플러그인: 명령어와 서버를 읽고 끄면 빠진다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polyplug-'));
  const m = createManager({ dir });
  const p = path.join(m.pluginsDir, 'review'); fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, 'plugin.json'), JSON.stringify({ name: '코드 리뷰', commands: [{ cmd: '/리뷰', desc: '리뷰', prompt: '리뷰해 줘: {input}' }, { cmd: 'bad', prompt: 'x' }], mcpServers: { t: { command: 'node', args: ['s.js'] } } }));
  assert.strictEqual(m.commands().length, 1);
  assert.strictEqual(m.list().servers.length, 1);
  m.setPluginOn('review', false);
  assert.strictEqual(m.commands().length, 0);
  assert.strictEqual(m.list().servers.length, 0);
});
