'use strict';
// 12-08 Jade 5단계: 구글 캘린더·Gmail 연결. 사용자가 브라우저에서 직접 로그인·동의한다(비밀번호는 앱이 보지 않음).
// - OAuth: 데스크톱 앱 방식(PKCE + 127.0.0.1 임시 서버). 받은 refresh token 은 이 컴퓨터에 암호화(가능하면 OS 보호)해 저장.
// - 권한: 캘린더 일정 읽기·쓰기(calendar.events), 메일 읽기(gmail.readonly), 메일 초안·보내기(gmail.compose).
//   쓰는 일(일정 추가·수정·삭제, 초안 저장, 보내기)은 명령 쪽(gcmds.js)에서 사용자 승인을 받은 뒤에만 호출한다.
// - 설정 파일: <jade 폴더>/google.json  = { "clientId": "...", "clientSecret": "..." }  (구글이 내려 주는 client_secret_*.json 을 이름만 바꿔 넣어도 됨)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const SCOPES = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'];
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary';
const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';
const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function create({ dir, fetch: f = globalThis.fetch, openUrl = () => {}, enc = (s) => 'plain:' + s, dec = (s) => String(s).replace(/^plain:/, ''), now = () => new Date(), timezone = Intl.DateTimeFormat().resolvedOptions().timeZone, loginTimeoutMs = 300000 } = {}) {
  const cfgFile = path.join(dir, 'google.json'); const tokFile = path.join(dir, 'google-token.json');
  let access = null; let accessExp = 0; let pendingLogin = null;

  function config() {
    try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); const c = j.installed || j.web || j; const id = c.clientId || c.client_id, sec = c.clientSecret || c.client_secret; return id ? { clientId: id, clientSecret: sec || '' } : null; } catch { return null; }
  }
  function readTok() { try { const j = JSON.parse(fs.readFileSync(tokFile, 'utf8')); return { refresh: dec(j.refresh), email: j.email || '', at: j.at || '' }; } catch { return null; } }
  function writeTok(o) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(tokFile, JSON.stringify({ refresh: enc(o.refresh), email: o.email || '', at: o.at || now().toISOString() })); }
  const connected = () => !!readTok();
  const status = () => { const t = readTok(); return { configured: !!config(), connected: !!t, email: t ? t.email : '', cfgFile }; };

  async function form(url, body) {
    const r = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
    const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error_description || j.error || ('HTTP ' + r.status)); e.code = j.error; throw e; } return j;
  }

  // 로그인 시작: { url, done } — url 을 브라우저로 열면 사용자가 직접 로그인. done 은 로그인이 끝나면(또는 실패하면) 정해지는 약속.
  async function connect() {
    const c = config(); if (!c) { const e = new Error('no-config'); e.code = 'no-config'; throw e; }
    if (pendingLogin) { try { pendingLogin.server.close(); } catch { /* 이미 닫힘 */ } pendingLogin = null; }
    const verifier = b64u(crypto.randomBytes(48)); const challenge = b64u(crypto.createHash('sha256').update(verifier).digest()); const state = b64u(crypto.randomBytes(16));
    let resolveDone, rejectDone; const done = new Promise((a, b) => { resolveDone = a; rejectDone = b; });
    const server = http.createServer(); let redirect = '';
    const finish = (err, val) => { clearTimeout(timer); try { server.close(); } catch { /* ok */ } if (pendingLogin && pendingLogin.server === server) pendingLogin = null; err ? rejectDone(err) : resolveDone(val); };
    const timer = setTimeout(() => finish(new Error('로그인 시간이 지났어요(5분)')), loginTimeoutMs);
    server.on('request', async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1'); if (u.pathname !== '/') { res.writeHead(404); return res.end(); }
      const page = (t) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<meta charset=utf-8><body style="font-family:sans-serif;padding:40px"><h3>${t}</h3><p>이 창은 닫아도 돼요. Jade 로 돌아가세요.</p>`); };
      if (u.searchParams.get('state') !== state) { page('요청이 맞지 않아요. 다시 시도해 주세요.'); return; }
      const err = u.searchParams.get('error'); if (err) { page('로그인이 취소되었어요.'); return finish(new Error('로그인 취소: ' + err)); }
      try {
        const j = await form(TOKEN, { code: u.searchParams.get('code'), client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier });
        if (!j.refresh_token) throw new Error('refresh token 을 받지 못했어요. 구글 계정 보안 설정에서 이 앱 접근을 지우고 다시 연결해 주세요.');
        access = j.access_token; accessExp = Date.now() + (j.expires_in || 3600) * 1000 - 60000;
        let email = ''; try { const p = await f(GM + '/profile', { headers: { Authorization: 'Bearer ' + access } }); email = (await p.json()).emailAddress || ''; } catch { /* 이메일은 표시용 */ }
        writeTok({ refresh: j.refresh_token, email }); page('연결되었어요'); finish(null, { email });
      } catch (e) { page('연결에 실패했어요'); finish(e); }
    });
    await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
    redirect = 'http://127.0.0.1:' + server.address().port; pendingLogin = { server };
    const url = AUTH + '?' + new URLSearchParams({ client_id: c.clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '), code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', state }).toString();
    openUrl(url); return { url, done };
  }
  function disconnect() { access = null; accessExp = 0; const t = readTok(); try { fs.unlinkSync(tokFile); } catch { /* 없음 */ } if (t && t.refresh) f('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.refresh), { method: 'POST' }).catch(() => {}); return !!t; }

  async function token() {
    if (access && Date.now() < accessExp) return access;
    const t = readTok(); const c = config(); if (!t || !c) { const e = new Error('not-connected'); e.code = 'not-connected'; throw e; }
    try { const j = await form(TOKEN, { refresh_token: t.refresh, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }); access = j.access_token; accessExp = Date.now() + (j.expires_in || 3600) * 1000 - 60000; return access; }
    catch (e) { if (e.code === 'invalid_grant') { try { fs.unlinkSync(tokFile); } catch { /* ok */ } e.code = 'not-connected'; } throw e; }
  }
  async function api(url, opt = {}) {
    const tk = await token(); const r = await f(url, { ...opt, headers: { Authorization: 'Bearer ' + tk, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } });
    if (r.status === 204) return {}; const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error((j.error && j.error.message) || ('HTTP ' + r.status)); e.status = r.status; throw e; } return j;
  }

  // ---- 캘린더 ----
  const evOut = (e) => {
    if (!e || e.status === 'cancelled' || !e.start) return null;
    if (e.start.date) return { extId: e.id, title: e.summary || '(제목 없음)', date: e.start.date, time: null, endTime: null, link: e.htmlLink || '' };
    const s = new Date(e.start.dateTime), en = e.end && e.end.dateTime ? new Date(e.end.dateTime) : null;
    return { extId: e.id, title: e.summary || '(제목 없음)', date: ymd(s), time: hm(s), endTime: en && ymd(en) === ymd(s) ? hm(en) : null, link: e.htmlLink || '' };
  };
  async function listEvents(from, to) {
    const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '100' });
    const j = await api(CAL + '/events?' + q); return (j.items || []).map(evOut).filter(Boolean);
  }
  function evIn({ title, date, time, endTime }) {
    if (!time) { const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + 1); return { summary: title, start: { date }, end: { date: ymd(d) } }; }
    const st = new Date(`${date}T${time}:00`); const en = endTime ? new Date(`${date}T${endTime}:00`) : new Date(st.getTime() + 3600000);
    return { summary: title, start: { dateTime: st.toISOString(), timeZone: timezone }, end: { dateTime: en.toISOString(), timeZone: timezone } };
  }
  const insertEvent = async (ev) => evOut(await api(CAL + '/events', { method: 'POST', body: JSON.stringify(evIn(ev)) }));
  const patchEvent = async (id, ev) => evOut(await api(CAL + '/events/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(evIn(ev)) }));
  const deleteEvent = async (id) => { await api(CAL + '/events/' + encodeURIComponent(id), { method: 'DELETE' }); return true; };

  // ---- Gmail ----
  const hdr = (m, name) => { const h = ((m.payload && m.payload.headers) || []).find((x) => x.name.toLowerCase() === name.toLowerCase()); return h ? h.value : ''; };
  const mailOut = (m) => ({ id: m.id, threadId: m.threadId, from: hdr(m, 'From'), subject: hdr(m, 'Subject'), date: hdr(m, 'Date'), msgId: hdr(m, 'Message-ID'), replyTo: hdr(m, 'Reply-To'), snippet: String(m.snippet || '').slice(0, 160), internal: Number(m.internalDate) || 0 });
  async function listUnread(max = 10) {
    const j = await api(GM + '/messages?' + new URLSearchParams({ q: 'is:unread in:inbox newer_than:3d', maxResults: String(max) }));
    const out = []; for (const x of (j.messages || [])) { const m = await api(GM + '/messages/' + x.id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=Reply-To'); out.push(mailOut(m)); }
    return out;
  }
  function textOf(p) {
    if (!p) return ''; if (p.mimeType === 'text/plain' && p.body && p.body.data) return Buffer.from(p.body.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    for (const c of (p.parts || [])) { const t = textOf(c); if (t) return t; } return '';
  }
  async function getBody(id) { const m = await api(GM + '/messages/' + id + '?format=full'); return textOf(m.payload).slice(0, 4000); }
  function rfc822({ to, subject, body, inReplyTo, references }) {
    const sub = /^[\x20-\x7e]*$/.test(subject) ? subject : '=?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=';
    const L = ['To: ' + to, 'Subject: ' + sub]; if (inReplyTo) { L.push('In-Reply-To: ' + inReplyTo, 'References: ' + (references || inReplyTo)); }
    L.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(body).toString('base64').replace(/(.{76})/g, '$1\r\n'));
    return L.join('\r\n');
  }
  async function createDraft(mail, body) {
    const to = mail.replyTo || mail.from; const subject = /^re:/i.test(mail.subject) ? mail.subject : 'Re: ' + mail.subject;
    const raw = b64u(rfc822({ to, subject, body, inReplyTo: mail.msgId })); const j = await api(GM + '/drafts', { method: 'POST', body: JSON.stringify({ message: { raw, threadId: mail.threadId } }) });
    return { draftId: j.id, to, subject };
  }
  async function sendDraft(draftId) { const j = await api(GM + '/drafts/send', { method: 'POST', body: JSON.stringify({ id: draftId }) }); return { id: j.id }; }

  return { config, status, connected, connect, disconnect, listEvents, insertEvent, patchEvent, deleteEvent, listUnread, getBody, createDraft, sendDraft, _rfc822: rfc822, SCOPES };
}

module.exports = { create };
