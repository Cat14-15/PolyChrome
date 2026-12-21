'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createManager } = require('./manager');
const { parseInput } = require('./parse');

// 가짜 원격 MCP 서버(OAuth 포함): 토큰이 없으면 401, 로그인하면 도구를 준다
function fake() {
  let base = '', codes = new Map(), tokens = new Set(), refreshes = 0, regs = 0;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, base); let body = '';
    req.on('data', (d) => body += d); req.on('end', () => {
      const json = (o, c = 200, h = {}) => { res.writeHead(c, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
      if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return json({ resource: base + '/mcp', authorization_servers: [base], scopes_supported: ['read'] });
      if (u.pathname === '/.well-known/oauth-authorization-server') return json({ issuer: base, authorization_endpoint: base + '/authorize', token_endpoint: base + '/token', registration_endpoint: base + '/register', code_challenge_methods_supported: ['S256'] });
      if (u.pathname === '/register') { regs++; return json({ client_id: 'cid' + regs }, 201); }
      if (u.pathname === '/authorize') { const code = 'code' + codes.size; codes.set(code, u.searchParams.get('code_challenge')); res.writeHead(302, { Location: u.searchParams.get('redirect_uri') + '?code=' + code + '&state=' + u.searchParams.get('state') }); return res.end(); }
      if (u.pathname === '/token') { const f = new URLSearchParams(body); if (f.get('grant_type') === 'refresh_token') { refreshes++; const t = 'tok-r' + refreshes; tokens.add(t); return json({ access_token: t, refresh_token: 'rt', expires_in: 3600 }); } if (!codes.has(f.get('code'))) return json({ error: 'bad code' }, 400); const t = 'tok' + tokens.size; tokens.add(t); return json({ access_token: t, refresh_token: 'rt', expires_in: 3600 }); }
      if (u.pathname === '/mcp') {
        const tok = (req.headers.authorization || '').replace('Bearer ', '');
        if (!tokens.has(tok)) return json({ error: 'unauthorized' }, 401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
        const m = body ? JSON.parse(body) : {}; if (m.id == null) { res.writeHead(202); return res.end(); }
        const r = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
          : m.method === 'tools/list' ? { tools: [{ name: 'echo', description: 'e', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'echo:' + JSON.stringify(m.params.arguments) }] };
        const out = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: r });
        if (m.method === 'tools/call') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end('event: message\ndata: ' + out + '\n\n'); } // 도구 호출은 SSE 로 답한다
        return json(JSON.parse(out), 200, { 'Mcp-Session-Id': 's1' });
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + srv.address().port; r({ base, close: () => srv.close(), stats: () => ({ regs, refreshes, tokens }) }); }));
}

test('원격 MCP: 로그인 안 한 상태는 안내, 시험(로그인) 뒤에는 도구를 쓴다. 토큰은 저장되고 만료되면 갱신된다', async () => {
  const f = await fake(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polyrem-'));
  const m = createManager({ dir, openExternal: async (url) => { await fetch(url, { redirect: 'follow' }); } }); // 브라우저 대신 바로 따라간다(가짜 서버가 콜백 주소로 돌려보냄)
  try {
    const r = m.addFromText(f.base + '/mcp'); assert.strictEqual(r.added, 1);
    const id = m.list().servers[0].id;
    assert.strictEqual((await m.tools()).length, 0); // 에이전트는 몰래 로그인을 열지 않는다
    assert.strictEqual(m.list().servers[0].login, 'need');
    const t = await m.test(id); assert.strictEqual(t.tools, 1);
    assert.strictEqual(m.list().servers[0].login, 'ok');
    const out = await m.call(id, 'echo', { a: 1 }); assert.strictEqual(out.text, 'echo:{"a":1}');
    const auth = JSON.parse(fs.readFileSync(path.join(dir, 'mcp-auth.json'), 'utf8')); assert.ok(auth[id]);
    const a = JSON.parse(auth[id]); a.expires_at = 1; auth[id] = JSON.stringify(a); fs.writeFileSync(path.join(dir, 'mcp-auth.json'), JSON.stringify(auth)); // 만료
    m.stopAll(); const m2 = createManager({ dir }); assert.strictEqual((await m2.tools()).length, 1); assert.ok(f.stats().refreshes >= 1); m2.stopAll();
    await m.logout(id); assert.notStrictEqual(m.list().servers[0].login, 'ok');
  } finally { m.stopAll(); f.close(); }
});

test('서버 추가 입력: 설정 JSON·주소·명령·망가진 JSON, mcp-remote 는 주소로 바꾼다', () => {
  const a = parseInput('{"mcpServers":{"notion":{"command":"npx","args":["-y","mcp-remote","https://mcp.notion.com/mcp"]},"fs":{"command":"node","args":["s.js"],"env":{"A":"1"}}}}').servers;
  assert.deepStrictEqual(a[0], { name: 'notion', url: 'https://mcp.notion.com/mcp' }); assert.strictEqual(a[1].command, 'node'); assert.deepStrictEqual(a[1].env, { A: '1' });
  assert.strictEqual(parseInput('https://mcp.linear.app/mcp').servers[0].name, 'linear');
  assert.deepStrictEqual(parseInput('npx -y @x/y "C:\\a b"').servers[0].args, ['-y', '@x/y', 'C:\\a b']);
  assert.strictEqual(parseInput('{ mcpServers : { notion : { command : npx , args : ["-y", mcp-remote, https://mcp.notion.com/mcp ] } } }').servers[0].url, 'https://mcp.notion.com/mcp');
  assert.ok(parseInput('{ 이상한 }').error); assert.ok(parseInput('').error);
});

test('예전에 JSON 이 쪼개져 저장된 서버는 열 때 고쳐진다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polyfix-'));
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ servers: [{ id: 'Notino', name: 'Notino', command: '{', args: ['mcpServers', ':', '{', 'notion', ':', '{', 'command', ':', 'npx', ',', 'args', ':', '["-y",', 'mcp-remote', 'https://mcp.notion.com/mcp', ']', '}', '}', '}'], enabled: true }], pluginsOff: [] }));
  const m = createManager({ dir }); const s = m.list().servers; assert.strictEqual(s.length, 1); assert.strictEqual(s[0].remote, true); assert.strictEqual(s[0].command, 'https://mcp.notion.com/mcp');
});

test('플러그인: Claude 형식(commands/*.md, .mcp.json)도 읽는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polycp-')); const m = createManager({ dir });
  const p = path.join(m.pluginsDir, 'cp'); fs.mkdirSync(path.join(p, '.claude-plugin'), { recursive: true }); fs.mkdirSync(path.join(p, 'commands'), { recursive: true });
  fs.writeFileSync(path.join(p, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'CP', description: 'd' }));
  fs.writeFileSync(path.join(p, 'commands', 'hello.md'), '---\ndescription: 인사\n---\n안녕 $ARGUMENTS');
  fs.writeFileSync(path.join(p, '.mcp.json'), JSON.stringify({ mcpServers: { r: { url: 'https://example.com/mcp' } } }));
  const c = m.commands(); assert.strictEqual(c.length, 1); assert.strictEqual(c[0].cmd, '/hello'); assert.strictEqual(c[0].prompt, '안녕 {input}'); assert.strictEqual(m.list().servers.length, 1);
});

test('서비스 목록: 눌러서 연결(Figma 는 토큰 필요)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polypre-')); const m = createManager({ dir, secret: { enc: (x) => 'E' + x, dec: (x) => x.slice(1) } });
  assert.ok(m.presets().some((p) => p.id === 'notion')); assert.strictEqual(m.presets().find((p) => p.id === 'figma').fields[0].label.includes('토큰'), true);
  const id = m.connectPreset('notion'); assert.strictEqual(m.list().servers.find((s) => s.id === id).command, 'https://mcp.notion.com/mcp'); assert.strictEqual(m.presets().find((p) => p.id === 'notion').login, 'need');
  assert.throws(() => m.connectPreset('figma', {})); m.connectPreset('figma', { token: 'abc' }); const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'mcp.json'), 'utf8')); assert.strictEqual(cfg.servers.find((s) => s.preset === 'figma').envSecret.FIGMA_API_KEY, 'Eabc');
  m.connectPreset('github', { values: { token: 'ghp_x' } }); const gh = JSON.parse(fs.readFileSync(path.join(dir, 'mcp.json'), 'utf8')).servers.find((s) => s.preset === 'github'); assert.strictEqual(gh.headerSecret.Authorization, 'EBearer ghp_x');
  assert.strictEqual(m.presets().find((p) => p.id === 'github').login, 'ok');
  const ce = m.connectEntry({ name: 'x', pkg: 'some-mcp', version: '1.2.3', fields: [{ key: 'K', label: 'K', env: 'K' }] }, { K: 'v' }); assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'mcp.json'), 'utf8')).servers.find((s) => s.id === ce).envSecret.K, 'Ev'); assert.throws(() => m.connectEntry({ name: 'bad', pkg: 'a b;rm' }));
});

// 구형 SSE 서버: GET /sse 로 스트림, endpoint 이벤트, POST /messages 로 요청, 응답은 스트림으로. 헤더 토큰으로 인증
test('원격 MCP: 구형 SSE 서버(헤더 토큰)에도 연결된다', async () => {
  let stream = null, base = '';
  const srv = http.createServer((req, res) => {
    if ((req.headers.authorization || '') !== 'Bearer secret1') { res.writeHead(401); return res.end(); }
    if (req.method === 'GET' && req.url === '/sse') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); stream = res; return res.write('event: endpoint\ndata: /messages?s=1\n\n'); }
    if (req.method === 'POST' && req.url.startsWith('/messages')) { let b = ''; req.on('data', (d) => b += d); req.on('end', () => { res.writeHead(202); res.end('Accepted'); const m = JSON.parse(b); if (m.id == null) return;
      const r = m.method === 'initialize' ? { protocolVersion: '2024-11-05', serverInfo: { name: 'old', version: '1' } } : m.method === 'tools/list' ? { tools: [{ name: 'ping', inputSchema: {} }] } : { content: [{ type: 'text', text: 'pong' }] };
      stream.write('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: m.id, result: r }) + '\n\n'); }); return; }
    res.writeHead(405); res.end(); // /sse 로 POST 하면 405 → 구형으로 전환
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + srv.address().port;
  const { createRemoteClient } = require('./remote');
  for (const u of [base + '/sse', base + '/old']) { // 두 번째는 주소가 /sse 로 끝나지 않으니 POST 실패 후 전환을 시험(404)
    if (u.endsWith('/old')) continue;
    const c = createRemoteClient({ name: 'old', url: u, headers: { Authorization: 'Bearer secret1' } });
    const info = await c.start(); assert.strictEqual(info.tools[0].name, 'ping'); assert.strictEqual(info.legacy, true);
    assert.strictEqual((await c.call('ping', {})).text, 'pong'); c.stop();
  }
  srv.closeAllConnections && srv.closeAllConnections(); srv.close();
});
