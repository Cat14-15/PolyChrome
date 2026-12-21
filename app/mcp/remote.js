'use strict';
// 12-15 원격 MCP 서버 손님(Streamable HTTP). 표준 입출력 손님(client.js)과 같은 모양: info, start, call, stop, running.
// 로그인이 필요한 서버는 저장된 토큰을 쓰고, 없으면 interactive 일 때만 브라우저 로그인을 연다(에이전트가 몰래 창을 띄우지 않게).
const oauth = require('./oauth');
const PROTOCOL = '2025-06-18';

function createRemoteClient({ name, url, headers = {}, auth, openExternal, log = () => {}, timeoutMs = 30000 }) {
  let session = null, seq = 0, ready = null, started = false;
  let legacy = /\/sse\/?(\?.*)?$/i.test(url), lg = null; // 구형 SSE: GET 스트림으로 endpoint 를 받고 응답도 그 스트림으로 온다
  const info = { name, tools: [], serverInfo: null, error: null, needsLogin: false };

  async function token(interactive, wwwAuth, force) {
    let t = auth && auth.get();
    if (t && !force && (!t.expires_at || t.expires_at > Date.now())) return t.access_token;
    if (t && t.refresh_token) { try { t = await oauth.refresh(t); auth.set(t); return t.access_token; } catch (e) { log(`mcp ${name} refresh failed: ${e.message}`); } }
    if (!interactive) { info.needsLogin = true; throw new Error('로그인이 필요해요. MCP 설정에서 로그인해 주세요'); }
    t = await oauth.login({ serverUrl: url, wwwAuth, openExternal, log }); auth.set(t); info.needsLogin = false; return t.access_token;
  }
  // 구형 SSE 전송: GET 으로 스트림을 열면 endpoint 이벤트로 POST 주소가 오고, 응답은 같은 스트림의 message 이벤트로 온다
  async function openLegacy(interactive) {
    if (lg && lg.endpoint) return lg;
    const h = { Accept: 'text/event-stream', ...headers };
    const t = auth && auth.get(); if (t && t.access_token && (!t.expires_at || t.expires_at > Date.now())) h.Authorization = 'Bearer ' + t.access_token;
    const ac = new AbortController();
    let r = await fetch(url, { headers: h, signal: ac.signal });
    if (r.status === 401 && auth) { const tk = await token(interactive, r.headers.get('www-authenticate') || '', true); h.Authorization = 'Bearer ' + tk; r = await fetch(url, { headers: h, signal: ac.signal }); }
    if (r.status === 401) { info.needsLogin = true; throw new Error('로그인이 필요해요'); }
    if (!r.ok) throw new Error(`서버 응답 오류 ${r.status}`);
    const state = { ac, endpoint: null, pending: new Map(), auth: h.Authorization || null }; lg = state;
    let resolveEp, rejectEp; const epP = new Promise((a, b) => { resolveEp = a; rejectEp = b; });
    (async () => {
      const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      try {
        for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.search(/\r?\n\r?\n/)) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, ''); let type = 'message'; const data = []; for (const l of ev.split(/\r?\n/)) { if (l.startsWith('event:')) type = l.slice(6).trim(); else if (l.startsWith('data:')) data.push(l.slice(5).trim()); } const d = data.join('\n'); if (!d) continue;
            if (type === 'endpoint') { state.endpoint = new URL(d, url).href; resolveEp(); } else { try { const m = JSON.parse(d); const w = state.pending.get(m.id); if (w) { state.pending.delete(m.id); w(m); } } catch { /* 무시 */ } } } }
      } catch { /* 끊김 */ }
      rejectEp(new Error('서버가 연결을 닫았어요')); for (const w of state.pending.values()) w({ error: { message: '서버가 연결을 닫았어요' } }); state.pending.clear(); if (lg === state) lg = null;
    })();
    await Promise.race([epP, new Promise((_, b) => setTimeout(() => b(new Error('서버가 주소(endpoint)를 보내지 않았어요')), 15000).unref())]).catch((e) => { ac.abort(); lg = null; throw e; });
    return state;
  }
  async function postLegacy(body, { interactive = false, ms = timeoutMs } = {}) {
    const st = await openLegacy(interactive);
    const h = { 'Content-Type': 'application/json', ...headers }; if (st.auth) h.Authorization = st.auth;
    const wait = body.id != null ? new Promise((res, rej) => { st.pending.set(body.id, res); setTimeout(() => { if (st.pending.delete(body.id)) rej(new Error('서버가 응답하지 않아요')); }, ms).unref(); }) : null;
    const r = await fetch(st.endpoint, { method: 'POST', headers: h, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    if (!r.ok && r.status !== 202) { st.pending.delete(body.id); throw new Error(`서버 응답 오류 ${r.status}`); }
    return wait;
  }
  async function post(body, { interactive = false, retry = true, ms = timeoutMs } = {}) {
    if (legacy) return postLegacy(body, { interactive, ms });
    const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL, ...headers };
    if (session) h['Mcp-Session-Id'] = session;
    const t = auth && auth.get(); if (t && t.access_token && (!t.expires_at || t.expires_at > Date.now())) h.Authorization = 'Bearer ' + t.access_token;
    const r = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    if (r.status === 401 && auth && retry) { const tk = await token(interactive, r.headers.get('www-authenticate') || '', true); void tk; return post(body, { interactive, retry: false, ms }); }
    if (r.status === 401) { info.needsLogin = true; throw new Error('로그인이 필요해요'); }
    const sid = r.headers.get('mcp-session-id'); if (sid) session = sid;
    if (r.status === 202 || r.status === 204) return null;
    if ((r.status === 404 || r.status === 405 || r.status === 410) && body.method === 'initialize' && !legacy) { legacy = true; return postLegacy(body, { interactive, ms }); }
    if (!r.ok) { const tx = (await r.text().catch(() => '')).slice(0, 200); throw new Error(`서버 응답 오류 ${r.status}${tx ? ': ' + tx.replace(/\s+/g, ' ') : ''}`); }
    const ct = r.headers.get('content-type') || '';
    if (/text\/event-stream/.test(ct)) { // 서버가 SSE 로 답함: 우리 요청 번호의 응답이 나올 때까지 읽는다
      const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.search(/\r?\n\r?\n/)) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, ''); const data = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n'); if (!data) continue; try { const m = JSON.parse(data); if (m.id === body.id) { reader.cancel().catch(() => {}); return m; } } catch { /* 다음 */ } } }
      throw new Error('서버가 응답 없이 끊었어요');
    }
    return r.json();
  }
  async function rpc(method, params, opt) { const id = ++seq; const m = await post({ jsonrpc: '2.0', id, method, params }, opt); if (!m) throw new Error('빈 응답'); if (m.error) throw new Error(m.error.message || 'MCP 오류'); return m.result; }

  async function start({ interactive = false } = {}) {
    if (ready) return ready;
    ready = (async () => {
      const init = await rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Polychrome', version: '1.0' } }, { interactive, ms: interactive ? 360000 : 30000 });
      info.serverInfo = init.serverInfo || null;
      await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { interactive }).catch(() => {});
      const tools = []; let cursor;
      do { const r = await rpc('tools/list', cursor ? { cursor } : {}, { interactive }); (r.tools || []).forEach((t) => tools.push({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || {}, readOnly: !!(t.annotations && t.annotations.readOnlyHint === true && t.annotations.destructiveHint !== true), destructive: !!(t.annotations && t.annotations.destructiveHint === true) })); cursor = r.nextCursor; } while (cursor && tools.length < 500);
      info.tools = tools; info.legacy = legacy; info.error = null; info.needsLogin = false; started = true; return info;
    })();
    try { return await ready; } catch (e) { info.error = e.message; ready = null; session = null; if (lg) { lg.ac.abort(); lg = null; } throw e; }
  }
  async function call(tool, args = {}) {
    await start();
    const r = await rpc('tools/call', { name: tool, arguments: args || {} }, { ms: 120000 });
    const text = (r.content || []).map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[그림]' : c.type === 'resource' ? (c.resource && c.resource.text) || '[자료]' : `[${c.type}]`)).join('\n');
    return { text: text || (r.structuredContent ? JSON.stringify(r.structuredContent) : ''), isError: !!r.isError };
  }
  function stop() { if (session) { fetch(url, { method: 'DELETE', headers: { 'Mcp-Session-Id': session, ...headers }, signal: AbortSignal.timeout(3000) }).catch(() => {}); } session = null; ready = null; started = false; if (lg) { lg.ac.abort(); lg = null; } }
  return { info, start, call, stop, running: () => started, remote: true };
}
module.exports = { createRemoteClient };
