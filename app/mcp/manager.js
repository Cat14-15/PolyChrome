'use strict';
// 12-07 MCP 서버·플러그인 관리.
//  설정: <userData>/mcp.json  { servers: [{ id, name, command, args:[], env:{}, enabled }], pluginsOff: [폴더이름] }
//  플러그인: <userData>/plugins/<폴더>/plugin.json
//    { "name": "...", "description": "...",
//      "commands": [{ "cmd": "/리뷰", "desc": "...", "prompt": "다음 코드를 리뷰해 줘:\n{input}" }],
//      "mcpServers": { "이름": { "command": "node", "args": ["server.js"], "env": {} } } }
//  플러그인의 서버는 그 플러그인 폴더에서 돈다. 도구를 부를 때마다 사용자 승인을 받는다(에이전트 쪽에서).
const fs = require('fs');
const path = require('path');
const { createClient } = require('./client');
const { createRemoteClient } = require('./remote');
const { parseInput } = require('./parse');

// 12-15 자주 쓰는 서비스: 누르면 연결(로그인)된다. url 은 서비스가 공개한 원격 MCP 주소(OAuth 로그인).
// fields: 로그인 대신 사용자가 넣는 값(토큰). header 면 요청 헤더(prefix 를 앞에 붙임), env 면 실행 환경변수로 들어간다. 값은 암호화되어 저장된다.
const PRESETS = [
  { id: 'notion', cat: '문서·지식', name: 'Notion', desc: '페이지·데이터베이스 검색, 읽기, 쓰기', url: 'https://mcp.notion.com/mcp' },
  { id: 'atlassian', cat: '문서·지식', name: 'Atlassian (Jira·Confluence)', desc: '이슈와 문서 찾기·만들기', url: 'https://mcp.atlassian.com/v1/mcp' },
  { id: 'context7', cat: '문서·지식', name: 'Context7', desc: '라이브러리 최신 문서 찾기(로그인 없음)', url: 'https://mcp.context7.com/mcp' },
  { id: 'linear', cat: '일·프로젝트', name: 'Linear', desc: '이슈·프로젝트 보기와 만들기', url: 'https://mcp.linear.app/mcp' },
  { id: 'asana', cat: '일·프로젝트', name: 'Asana', desc: '작업·프로젝트 관리. Asana 가 등록된 앱만 허용하면 연결이 막힐 수 있어요', url: 'https://mcp.asana.com/v2/mcp' },
  { id: 'github', cat: '개발', name: 'GitHub', desc: '저장소·이슈·PR. 개인 액세스 토큰(GitHub 설정 > Developer settings)', url: 'https://api.githubcopilot.com/mcp/', fields: [{ key: 'token', label: 'GitHub 개인 액세스 토큰', header: 'Authorization', prefix: 'Bearer ' }] },
  { id: 'sentry', cat: '개발', name: 'Sentry', desc: '오류와 이슈 조회', url: 'https://mcp.sentry.dev/mcp' },
  { id: 'stripe', cat: '결제', name: 'Stripe', desc: '결제·고객 조회(결제 동작은 승인을 꼭 확인하세요)', url: 'https://mcp.stripe.com' },
  { id: 'paypal', cat: '결제', name: 'PayPal', desc: '거래·청구 조회', url: 'https://mcp.paypal.com/mcp' },
  { id: 'figma', cat: '디자인', name: 'Figma', desc: '디자인 파일 보기, 카드 추가, 레이어 수정', fields: [{ key: 'token', label: 'Figma 개인 액세스 토큰', env: 'FIGMA_API_KEY' }], command: 'npx', args: ['-y', 'figma-developer-mcp', '--stdio'] },
  { id: 'figma-desktop', cat: '디자인', name: 'Figma 데스크톱', desc: 'Figma 앱을 켜고 Dev Mode 의 MCP 서버를 켠 상태에서(로그인 없음)', url: 'http://127.0.0.1:3845/mcp' },
  { id: 'canva', cat: '디자인', name: 'Canva', desc: '디자인 만들기·찾기', url: 'https://mcp.canva.com/mcp' },
  { id: 'slack', cat: '소통', name: 'Slack', desc: '채널과 메시지 읽기', fields: [{ key: 'token', label: 'Slack 사용자 토큰(xoxp-…)', env: 'SLACK_MCP_XOXP_TOKEN' }], command: 'npx', args: ['-y', 'slack-mcp-server@latest', '--transport', 'stdio'] },
  { id: 'playwright', cat: '도구', name: 'Playwright', desc: '웹 브라우저를 열어 페이지 확인·조작(로그인 없음)', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  { id: 'filesystem', cat: '도구', name: '파일 시스템', desc: '문서 폴더 읽기·쓰기(로그인 없음)', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '{docs}'] },
];

function createManager({ dir, log = () => {}, openExternal = async () => {}, secret = { enc: (x) => x, dec: (x) => x } }) {
  const cfgFile = path.join(dir, 'mcp.json');
  const pluginsDir = path.join(dir, 'plugins');
  const clients = new Map(); // id -> client
  fs.mkdirSync(pluginsDir, { recursive: true });
  const authFile = path.join(dir, 'mcp-auth.json');
  const readAuth = () => { try { return JSON.parse(fs.readFileSync(authFile, 'utf8')); } catch { return {}; } };
  const authFor = (id) => ({
    get: () => { try { const v = readAuth()[id]; return v ? JSON.parse(secret.dec(v)) : null; } catch { return null; } },
    set: (t) => { const a = readAuth(); if (t) a[id] = secret.enc(JSON.stringify(t)); else delete a[id]; fs.writeFileSync(authFile, JSON.stringify(a), 'utf8'); },
  });
  const hasToken = (id) => !!authFor(id).get();

  function readCfg() { try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); return { servers: Array.isArray(j.servers) ? j.servers : [], pluginsOff: Array.isArray(j.pluginsOff) ? j.pluginsOff : [] }; } catch { return { servers: [], pluginsOff: [] }; } }
  function writeCfg(c) { fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2), 'utf8'); }

  function plugins() {
    const off = readCfg().pluginsOff; const out = [];
    let ds = []; try { ds = fs.readdirSync(pluginsDir, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { /* 없음 */ }
    for (const d of ds) {
      const root = path.join(pluginsDir, d.name);
      try {
        // 12-15 이 앱 형식(plugin.json)과 Claude 플러그인 형식(.claude-plugin/plugin.json + commands/*.md + .mcp.json)을 모두 읽는다
        const own = path.join(root, 'plugin.json'), cl = path.join(root, '.claude-plugin', 'plugin.json');
        const j = JSON.parse(fs.readFileSync(fs.existsSync(own) ? own : cl, 'utf8'));
        if (!Array.isArray(j.commands)) { j.commands = []; try { for (const f of fs.readdirSync(path.join(root, 'commands')).filter((x) => /\.md$/i.test(x)).slice(0, 30)) { const raw = fs.readFileSync(path.join(root, 'commands', f), 'utf8'); const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw); const desc = m ? (/description:\s*(.+)/.exec(m[1]) || [])[1] || '' : ''; j.commands.push({ cmd: '/' + f.replace(/\.md$/i, ''), desc, prompt: (m ? m[2] : raw).replace(/\$ARGUMENTS/g, '{input}') }); } } catch { /* commands 폴더 없음 */ } }
        if (!j.mcpServers) { try { const mj = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')); j.mcpServers = mj.mcpServers || mj; } catch { /* .mcp.json 없음 */ } }
        const commands = (Array.isArray(j.commands) ? j.commands : []).filter((c) => c && /^\/[^\s/]{1,30}$/.test(String(c.cmd || '')) && typeof c.prompt === 'string').slice(0, 30)
          .map((c) => ({ cmd: String(c.cmd), desc: String(c.desc || '').slice(0, 80), prompt: String(c.prompt).slice(0, 4000) }));
        const servers = Object.entries(j.mcpServers && typeof j.mcpServers === 'object' ? j.mcpServers : {}).slice(0, 5)
          .filter(([, s]) => s && (s.command || s.url)).map(([n, s]) => ({ id: `plugin:${d.name}:${n}`, name: `${j.name || d.name} · ${n}`, ...(s.url ? { url: String(s.url) } : { command: String(s.command || ''), args: (s.args || []).map(String) }), env: s.env || {}, cwd: root, plugin: d.name }));
        out.push({ id: d.name, name: String(j.name || d.name), description: String(j.description || ''), on: !off.includes(d.name), commands, servers, root });
      } catch (e) { out.push({ id: d.name, name: d.name, description: '', on: false, broken: `plugin.json 을 읽지 못했습니다: ${e.message}`, commands: [], servers: [], root }); }
    }
    return out;
  }
  // 켜진 서버 전부(직접 넣은 것 + 켜진 플러그인의 것)
  function servers() {
    const own = readCfg().servers.filter((s) => s && s.id && (s.command || s.url)).map((s) => ({ ...s, args: (s.args || []).map(String), env: s.env || {} }));
    const fromPlugins = plugins().filter((p) => p.on && !p.broken).flatMap((p) => p.servers.map((s) => ({ ...s, enabled: true })));
    return [...own, ...fromPlugins];
  }
  const hasSecretHeader = (s) => !!(s.headerSecret && Object.keys(s.headerSecret).length);
  function client(s) {
    let c = clients.get(s.id);
    const sig = JSON.stringify([s.command, s.args, s.env, s.cwd, s.url, s.canvasEdit, s.envSecret, s.headerSecret]);
    if (c && c.sig !== sig) { c.stop(); c = null; }
    if (!c) {
      if (s.url) { const hd = { ...(s.headers || {}) }; for (const [k, v] of Object.entries(s.headerSecret || {})) { try { hd[k] = secret.dec(v); } catch { /* 읽지 못함 */ } } c = createRemoteClient({ name: s.name || s.id, url: s.url, headers: hd, auth: hasSecretHeader(s) ? null : authFor(s.id), openExternal, log }); }
      else { const env = { ...(s.env || {}) }; for (const [k, v] of Object.entries(s.envSecret || {})) { try { env[k] = secret.dec(v); } catch { /* 읽지 못함 */ } } c = createClient({ name: s.name || s.id, command: s.command, args: s.args, env, cwd: s.cwd || dir, log });
        if(s.preset==='figma' && s.canvasEdit && env.FIGMA_API_KEY){
          const editor=createClient({name:'Figma Desktop Bridge',command:'npx',timeoutMs:120000,args:['-y','figma-console-mcp@2.5.2'],env:{FIGMA_ACCESS_TOKEN:env.FIGMA_API_KEY},cwd:dir,log});
          c=require('./figmaEdit').combine(c,editor);
        }
      }
      c.sig = sig; clients.set(s.id, c);
    }
    return c;
  }
  // 화면에 보일 목록(아직 안 켠 서버는 도구 목록이 비어 있음)
  function list() {
    return { servers: servers().map((s) => { const c = clients.get(s.id); return { id: s.id, name: s.name, command: s.url || [s.command, ...s.args].join(' '), remote: !!s.url, login: s.url && !hasSecretHeader(s) ? (hasToken(s.id) ? 'ok' : (c && c.info.needsLogin ? 'need' : 'maybe')) : null, enabled: s.enabled !== false, plugin: s.plugin || null, running: !!(c && c.running()), tools: c ? c.info.tools.map((t) => ({ name: t.name, description: t.description })) : [], error: c ? c.info.error : null }; }),
      plugins: plugins().map(({ root, servers: sv, ...p }) => ({ ...p, servers: sv.length })), pluginsDir };
  }
  // interactive: 사용자가 누른 "시험·로그인"일 때만 브라우저 로그인을 연다
  async function test(id) { const s = servers().find((x) => x.id === id); if (!s) throw new Error('서버가 없습니다'); const c = client(s); const info = await c.start({ interactive: true }); return { tools: info.tools.length, editorReady:info.editorReady, bridge:c.checkBridge?await c.checkBridge():undefined, serverInfo: info.serverInfo }; }
  async function logout(id) { authFor(id).set(null); const cl = clients.get(id); if (cl) { cl.stop(); clients.delete(id); } }
  // 에이전트가 쓸 도구 전부(켜진 서버를 띄워서 모은다. 못 뜨는 서버는 건너뜀)
  async function tools() {
    const out = [];
    for (const s of servers().filter((x) => x.enabled !== false)) {
      try { const info = await client(s).start(); info.tools.forEach((t) => out.push({ server: s.id, serverName: s.name, ...t })); } catch (e) { log(`mcp ${s.id} start failed: ${e.message}`); }
    }
    return out;
  }
  async function call(serverId, tool, args) { const s = servers().find((x) => x.id === serverId && x.enabled !== false); if (!s) throw new Error('켜진 서버가 아닙니다: ' + serverId); return client(s).call(tool, args); }
  function addServer({ name, command, args = [], env = {}, url, headers, envSecret }) {
    const c = readCfg(); const base = String(name || command || url).trim().replace(/[^\w가-힣.-]+/g, '-').slice(0, 40) || 'server';
    let id = base; for (let i = 2; c.servers.some((s) => s.id === id); i++) id = `${base}-${i}`;
    c.servers.push({ id, name: String(name || command || url).trim().slice(0, 60), ...(url ? { url: String(url).trim(), ...(headers ? { headers } : {}) } : { command: String(command).trim(), args: args.map(String), env }), ...(envSecret ? { envSecret } : {}), enabled: true }); writeCfg(c); return id;
  }
  function removeServer(id) { authFor(id).set(null); const c = readCfg(); c.servers = c.servers.filter((s) => s.id !== id); writeCfg(c); const cl = clients.get(id); if (cl) { cl.stop(); clients.delete(id); } }
  function setServerOn(id, on) { const c = readCfg(); const s = c.servers.find((x) => x.id === id); if (s) { s.enabled = !!on; writeCfg(c); } if (!on) { const cl = clients.get(id); if (cl) cl.stop(); } }
  function setPluginOn(id, on) { const c = readCfg(); c.pluginsOff = c.pluginsOff.filter((x) => x !== id); if (!on) c.pluginsOff.push(id); writeCfg(c); if (!on) for (const [k, cl] of clients) if (k.startsWith(`plugin:${id}:`)) { cl.stop(); clients.delete(k); } }
  // 붙여 넣은 글(설정 JSON·주소·명령)을 읽어 서버로 추가한다. 이미 같은 주소·명령이 있으면 건너뜀.
  function addFromText(text, name) {
    const p = parseInput(text); if (p.error) return { error: p.error }; if (name && p.servers.length === 1) p.servers[0].name = String(name).trim().slice(0, 60);
    const have = readCfg().servers, ids = [];
    for (const sv of p.servers) { if (have.some((x) => (sv.url && x.url === sv.url) || (!sv.url && x.command === sv.command && JSON.stringify(x.args) === JSON.stringify(sv.args)))) continue; ids.push(addServer(sv)); }
    return { ok: true, ids, added: ids.length, skipped: p.servers.length - ids.length };
  }
  function presets() { const have = readCfg().servers; return PRESETS.filter(p=>p.id!=='figma-desktop'||have.some(x=>x.preset===p.id)).map((p) => { const s = have.find((x) => x.preset === p.id); return { id: p.id, cat: p.cat, name: p.name, desc: p.desc, fields: (p.fields || []).map((f) => ({ key: f.key, label: f.label })), serverId: s ? s.id : null, updateFigma: p.id==='figma' && !!s && !s.canvasEdit, login: s && s.url && !hasSecretHeader(s) ? (hasToken(s.id) ? 'ok' : 'need') : (s ? 'ok' : null) }; }); }
  // 입력값(values: {key: 값})을 서버 설정에 암호화해 넣는다
  function applyFields(srv, fields, values) {
    for (const f of fields) {
      const v = String((values || {})[f.key] || '').trim(); if (!v) throw new Error(f.label + '을 입력해 주세요');
      if (f.header) (srv.headerSecret = srv.headerSecret || {})[f.header] = secret.enc((f.prefix || '') + v);
      else (srv.envSecret = srv.envSecret || {})[f.env] = secret.enc(v);
    }
  }
  function connectPreset(pid, { values, token } = {}) {
    const p = PRESETS.find((x) => x.id === pid); if (!p) throw new Error('알 수 없는 서비스예요');
    const vals = values || (token ? { token } : {});
    const base = p.url ? { name: p.name, url: p.url } : { name: p.name, command: p.command, args: (p.args || []).map((a) => a === '{docs}' ? require('path').join(require('os').homedir(), 'Documents') : a) };
    const c = readCfg(); let s = c.servers.find((x) => x.preset === pid);
    if (p.fields && !s && !Object.keys(vals).length) throw new Error(p.fields[0].label + '을 입력해 주세요');
    if (!s) { const id = addServer(base); const c2 = readCfg(); s = c2.servers.find((x) => x.id === id); s.preset = pid; writeCfg(c2); }
    if(pid==='figma' && !Object.keys(vals).length && s.envSecret?.FIGMA_API_KEY){
      s.canvasEdit=true; s.enabled=true; writeCfg(c);
    }
    if (p.fields && Object.keys(vals).length) { const c2 = readCfg(); const t = c2.servers.find((x) => x.id === s.id); applyFields(t, p.fields, vals); if(pid==='figma')t.canvasEdit=true; t.enabled = true; writeCfg(c2); const cl = clients.get(s.id); if (cl) { cl.stop(); clients.delete(s.id); } }
    return s.id;
  }
  // 공식 MCP 레지스트리에서 찾기. 원격 주소가 있으면 그걸, 없으면 npm 패키지(npx)로 연결한다
  async function searchDirectory(q) {
    const u = 'https://registry.modelcontextprotocol.io/v0/servers?limit=30&version=latest' + (String(q || '').trim() ? '&search=' + encodeURIComponent(String(q).trim().slice(0, 60)) : '');
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('디렉터리에 연결하지 못했어요 (' + r.status + ')');
    const j = await r.json(); const out = [];
    for (const it of (j.servers || [])) {
      const sv = it.server || it; const remote = (sv.remotes || []).find((x) => x.url && /streamable|sse/i.test(x.type || '')) ; const pkg = (sv.packages || []).find((x) => x.registryType === 'npm' && x.identifier);
      if (!remote && !pkg) continue;
      const hdrs = remote ? (remote.headers || []).filter((h) => h.name && !/\{[^}]+\}/.test(h.value || '')) : [];
      const fields = remote ? (remote.headers || []).filter((h) => h.isRequired || h.isSecret).map((h) => ({ key: h.name, label: h.description || h.name, header: h.name, prefix: (h.value || '').replace(/\{[^}]*\}/g, '') })) : (pkg.environmentVariables || []).filter((e) => e.isRequired || e.isSecret).map((e) => ({ key: e.name, label: e.description || e.name, env: e.name }));
      void hdrs;
      out.push({ key: sv.name, name: sv.title || String(sv.name || '').split('/').pop(), desc: String(sv.description || '').slice(0, 160), url: remote ? remote.url : null, pkg: pkg ? pkg.identifier : null, version: pkg ? pkg.version || '' : '', fields: fields.slice(0, 4), site: sv.websiteUrl || '' });
    }
    // npm 에서 중단(deprecated)된 패키지는 빼고, 원격 주소가 있으면 그것만 남긴다
    await Promise.all(out.filter((o) => o.pkg).map(async (o) => { try { const r = await fetch('https://registry.npmjs.org/' + o.pkg.replace('/', '%2F') + '/latest', { signal: AbortSignal.timeout(8000) }); if (r.ok && (await r.json()).deprecated) { o.pkg = null; o.dead = true; } } catch { /* 확인 못 하면 그대로 */ } }));
    return out.filter((o) => o.url || o.pkg);
  }
  // 디렉터리 항목 연결. entry 는 searchDirectory 가 준 것을 다시 서버에서 찾아 쓰지 않고, 필요한 값만 검증해 받는다
  function connectEntry(entry, values) {
    if (!entry || typeof entry !== 'object') throw new Error('항목이 올바르지 않아요');
    const name = String(entry.name || entry.key || '서버').slice(0, 60); const fields = Array.isArray(entry.fields) ? entry.fields.slice(0, 4).map((f) => ({ key: String(f.key), label: String(f.label || f.key), header: f.header ? String(f.header) : undefined, prefix: f.prefix ? String(f.prefix) : undefined, env: f.env ? String(f.env) : undefined })) : [];
    let srv;
    if (entry.url && /^https?:\/\//i.test(entry.url)) srv = { name, url: String(entry.url) };
    else if (entry.pkg && /^[@\w][\w@./-]{0,100}$/.test(entry.pkg)) srv = { name, command: 'npx', args: ['-y', entry.pkg + (entry.version ? '@' + String(entry.version).replace(/[^\w.-]/g, '') : '')] };
    else throw new Error('연결할 방법이 없는 항목이에요');
    const have = readCfg().servers.find((x) => (srv.url && x.url === srv.url) || (!srv.url && x.command === srv.command && JSON.stringify(x.args) === JSON.stringify(srv.args)));
    const id = have ? have.id : addServer(srv);
    if (fields.length) { const c2 = readCfg(); const t = c2.servers.find((x) => x.id === id); applyFields(t, fields, values); t.enabled = true; writeCfg(c2); const cl = clients.get(id); if (cl) { cl.stop(); clients.delete(id); } }
    return id;
  }
  // 예전 입력 칸이 JSON 을 쪼개 넣은 서버({ mcpServers ... )를 올바른 서버로 고친다
  function repair() {
    const c = readCfg(); let changed = false; const out = [];
    for (const sv of c.servers) {
      if (sv && /^[{["]/.test(String(sv.command || '').trim())) { const p = parseInput([sv.command, ...(sv.args || [])].join(' ')); changed = true; if (p.servers) for (const n of p.servers) { const id = (n.name || 'server').replace(/[^\w가-힣.-]+/g, '-'); out.push({ id: out.some((x) => x.id === id) ? id + '-2' : id, name: n.name, ...(n.url ? { url: n.url } : { command: n.command, args: n.args || [], env: n.env || {} }), enabled: sv.enabled !== false }); } log('mcp repaired broken server ' + sv.id); continue; }
      out.push(sv);
    }
    if (changed) { c.servers = out; writeCfg(c); }
  }
  try { repair(); } catch (e) { log('mcp repair failed: ' + e.message); }
  function commands() { return plugins().filter((p) => p.on && !p.broken).flatMap((p) => p.commands.map((c) => ({ ...c, plugin: p.name }))); }
  function stopAll() { for (const c of clients.values()) c.stop(); clients.clear(); }
  async function figmaBridge(id,key){
    const c=clients.get(id);
    return c?.checkBridge ? c.checkBridge(key) : 'unknown';
  }
  return { figmaBridge, list, test, logout, addFromText, presets, connectPreset, searchDirectory, connectEntry, tools, call, addServer, removeServer, setServerOn, setPluginOn, commands, stopAll, pluginsDir, cfgFile };
}

module.exports = { createManager };
