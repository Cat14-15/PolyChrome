'use strict';
// 12-15 원격 MCP 서버(Notion·Linear·Canva 등)의 OAuth 2.1 로그인. 브라우저에서 로그인하면 이 PC 의 임시 주소(127.0.0.1)로 결과가 돌아온다.
// 흐름: 서버 주소 -> 보호 자원 정보 -> 인증 서버 정보 -> 클라이언트 자동 등록(DCR) -> PKCE -> 브라우저 -> 코드 받기 -> 토큰 교환. 토큰은 만료 전에 갱신한다.
const http = require('http');
const crypto = require('crypto');

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function getJson(url, ms = 15000) { const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); }

async function discover(serverUrl, wwwAuth) {
  const u = new URL(serverUrl); let resource = null;
  const m = /resource_metadata="([^"]+)"/i.exec(wwwAuth || '');
  const cands = [m && m[1], `${u.origin}/.well-known/oauth-protected-resource${u.pathname === '/' ? '' : u.pathname}`, `${u.origin}/.well-known/oauth-protected-resource`].filter(Boolean);
  for (const c of cands) { try { resource = await getJson(c); break; } catch { /* 다음 */ } }
  const as = (resource && resource.authorization_servers && resource.authorization_servers[0]) || u.origin; const a = new URL(as);
  const mcands = [`${a.origin}/.well-known/oauth-authorization-server${a.pathname === '/' ? '' : a.pathname}`, `${a.origin}/.well-known/oauth-authorization-server`, `${a.origin}/.well-known/openid-configuration`];
  let meta = null; for (const c of mcands) { try { meta = await getJson(c); break; } catch { /* 다음 */ } }
  if (!meta || !meta.authorization_endpoint || !meta.token_endpoint) throw new Error('로그인 서버 정보를 찾지 못했어요');
  return { resource: (resource && resource.resource) || serverUrl, scopes: resource && resource.scopes_supported, meta };
}

// 브라우저를 열어 로그인시키고 토큰을 돌려준다. openExternal: 시스템 브라우저로 주소 열기
async function login({ serverUrl, wwwAuth, openExternal, signal, log = () => {} }) {
  const d = await discover(serverUrl, wwwAuth);
  // 로컬 서버를 먼저 띄워 포트를 얻는다
  const state = b64u(crypto.randomBytes(16)), verifier = b64u(crypto.randomBytes(48)), challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
  let port = 0, resolveCode, rejectCode, finished = false;
  const codeP = new Promise((res, rej) => { resolveCode = res; rejectCode = rej; });
  const srv = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://127.0.0.1'); if (q.pathname !== '/callback') { res.writeHead(404).end(); return; }
    const code = q.searchParams.get('code'), ok = q.searchParams.get('state') === state && code;
    const msg = String(q.searchParams.get('error_description') || q.searchParams.get('error') || '다시 시도해 주세요.').replace(/[<>&]/g, '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<meta charset="utf-8"><title>Polychrome</title><body style="font:16px 'Malgun Gothic',sans-serif;display:grid;place-items:center;height:90vh;color:#222"><div style="text-align:center"><h2>${ok ? '연결됐어요' : '연결하지 못했어요'}</h2><p>${ok ? '이 창은 닫고 Polychrome 으로 돌아가세요.' : msg}</p></div></body>`);
    if (finished) return; finished = true; if (ok) resolveCode(code); else rejectCode(new Error(msg));
  });
  await new Promise((res, rej) => { srv.once('error', rej); srv.listen(0, '127.0.0.1', () => { port = srv.address().port; res(); }); });
  const timer = setTimeout(() => { if (!finished) { finished = true; rejectCode(new Error('로그인 시간이 지났어요(5분)')); } }, 300000);
  signal && signal.addEventListener('abort', () => { if (!finished) { finished = true; rejectCode(new Error('중단했어요')); } }, { once: true });
  try {
    const redirect = `http://127.0.0.1:${port}/callback`;
    if (!d.meta.registration_endpoint) throw new Error('이 서비스는 앱 자동 등록을 지원하지 않아요(토큰 방식으로 연결해야 해요)');
    const reg = await fetch(d.meta.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ client_name: 'Polychrome', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) });
    if (!reg.ok) throw new Error(reg.status === 403 ? '이 서비스는 등록된 앱만 로그인할 수 있어요(토큰 방식으로 연결해 주세요)' : `앱 등록에 실패했어요(${reg.status})`);
    const client = await reg.json();
    const url = new URL(d.meta.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state, resource: d.resource })) url.searchParams.set(k, v);
    const sc = Array.isArray(d.scopes) && d.scopes.length ? d.scopes.join(' ') : ''; if (sc) url.searchParams.set('scope', sc);
    log('mcp oauth open browser ' + url.origin); await openExternal(url.toString());
    const code = await codeP;
    const tok = await tokenReq(d.meta.token_endpoint, { grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: client.client_id, code_verifier: verifier, resource: d.resource }, client.client_secret);
    return pack(tok, { client_id: client.client_id, client_secret: client.client_secret || null, token_endpoint: d.meta.token_endpoint, resource: d.resource });
  } finally { clearTimeout(timer); srv.close(); }
}
async function tokenReq(endpoint, form, secret) {
  const body = new URLSearchParams(form); const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (secret) body.set('client_secret', secret);
  const r = await fetch(endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || `토큰을 받지 못했어요(${r.status})`); return j;
}
const pack = (tok, base) => ({ ...base, access_token: tok.access_token, refresh_token: tok.refresh_token || base.refresh_token || null, expires_at: tok.expires_in ? Date.now() + Number(tok.expires_in) * 1000 - 60000 : 0 });
async function refresh(t) { const tok = await tokenReq(t.token_endpoint, { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.client_id, resource: t.resource }, t.client_secret); return pack(tok, t); }
module.exports = { login, refresh, discover };
