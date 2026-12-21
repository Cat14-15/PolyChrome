'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Google = require('./google');
const Store = require('./store');
const { handle } = require('./commands');
const care = require('./care');
const G = require('./gcmds');

const NOW = new Date(2026, 11, 8, 10, 0, 0);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'g-'));
const jres = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });

// ---------- google.js (가짜 fetch) ----------
test('google.js: 설정 파일 형식 두 가지, 연결 전 상태', () => {
  const dir = tmp(); const g = Google.create({ dir });
  assert.deepStrictEqual([g.status().configured, g.status().connected], [false, false]);
  fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ installed: { client_id: 'cid', client_secret: 'sec' } }));
  assert.strictEqual(g.config().clientId, 'cid');
  fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ clientId: 'c2', clientSecret: 's2' }));
  assert.strictEqual(g.config().clientId, 'c2');
});

test('google.js: 로그인(PKCE) 흐름 -> 토큰 저장 -> 일정·메일 읽기·쓰기 요청 모양', async () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ clientId: 'cid', clientSecret: 'sec' }));
  const calls = [];
  const fakeFetch = async (url, opt = {}) => {
    calls.push({ url: String(url), opt });
    if (String(url) === 'https://oauth2.googleapis.com/token') { const b = new URLSearchParams(opt.body); return b.get('grant_type') === 'authorization_code' ? jres({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }) : jres({ access_token: 'AT2', expires_in: 3600 }); }
    if (/\/profile$/.test(url)) return jres({ emailAddress: 'me@example.com' });
    if (/calendar\/v3.*events\?/.test(url)) return jres({ items: [{ id: 'e1', summary: '회의', start: { dateTime: '2026-12-09T15:00:00+09:00' }, end: { dateTime: '2026-12-09T16:00:00+09:00' } }, { id: 'e2', summary: '종일', start: { date: '2026-12-10' } }, { id: 'e3', status: 'cancelled', start: { date: '2026-12-10' } }] });
    if (/calendar\/v3.*events$/.test(url)) return jres({ id: 'new1', summary: JSON.parse(opt.body).summary, start: JSON.parse(opt.body).start, end: JSON.parse(opt.body).end });
    if (/gmail.*messages\?/.test(url)) return jres({ messages: [{ id: 'm1' }] });
    if (/gmail.*messages\/m1\?format=metadata/.test(url)) return jres({ id: 'm1', threadId: 't1', snippet: '안녕하세요', internalDate: '1', payload: { headers: [{ name: 'From', value: '김철수 <cs@x.com>' }, { name: 'Subject', value: '회의 일정' }, { name: 'Message-ID', value: '<a@x>' }] } });
    if (/gmail.*drafts$/.test(url)) return jres({ id: 'd1' });
    if (/gmail.*drafts\/send/.test(url)) return jres({ id: 'sent1' });
    return jres({}, 404);
  };
  let opened = ''; const g = Google.create({ dir, fetch: fakeFetch, openUrl: (u) => { opened = u; } });
  // 실제 fetch 로 127.0.0.1 임시 서버를 두드려 사용자가 로그인한 것처럼 흉내
  const { url, done } = await g.connect(); assert.ok(opened === url);
  const u = new URL(url); assert.strictEqual(u.searchParams.get('code_challenge_method'), 'S256'); assert.ok(u.searchParams.get('scope').includes('gmail.compose'));
  const red = u.searchParams.get('redirect_uri'); assert.ok(red.startsWith('http://127.0.0.1:'));
  const bad = await fetch(red + '/?code=x&state=WRONG'); await bad.text();
  const ok = await fetch(red + '/?code=abc&state=' + u.searchParams.get('state')); await ok.text();
  const info = await done; assert.strictEqual(info.email, 'me@example.com');
  assert.ok(g.connected()); assert.ok(fs.readFileSync(path.join(dir, 'google-token.json'), 'utf8').includes('plain:RT'));
  const exch = calls.find((c) => /oauth2.*token/.test(c.url)); assert.ok(new URLSearchParams(exch.opt.body).get('code_verifier'));
  const ev = await g.listEvents(NOW, new Date(NOW.getTime() + 14 * 86400000));
  assert.deepStrictEqual(ev.map((e) => [e.title, e.date, e.time, e.endTime]), [['회의', '2026-12-09', '15:00', '16:00'], ['종일', '2026-12-10', null, null]]);
  const ins = await g.insertEvent({ title: '치과', date: '2026-12-09', time: '14:00' }); assert.strictEqual(ins.title, '치과');
  const mails = await g.listUnread(); assert.strictEqual(mails[0].subject, '회의 일정');
  const d = await g.createDraft(mails[0], '확인했습니다.'); assert.deepStrictEqual([d.draftId, d.subject], ['d1', 'Re: 회의 일정']);
  const body = JSON.parse(calls.filter((c) => /drafts$/.test(c.url))[0].opt.body); const raw = Buffer.from(body.message.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
  assert.ok(raw.includes('In-Reply-To: <a@x>') && raw.includes('To: 김철수 <cs@x.com>') && body.message.threadId === 't1');
  assert.strictEqual((await g.sendDraft('d1')).id, 'sent1');
  assert.ok(g.disconnect()); assert.ok(!g.connected());
});

test('google.js: 로그인 취소·잘못된 상태값은 연결을 만들지 않는다', async () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ clientId: 'cid', clientSecret: 's' }));
  const g = Google.create({ dir, fetch: async () => jres({}), openUrl: () => {} });
  const { url, done } = await g.connect(); const u = new URL(url);
  const p = done.then(() => 'ok', (e) => 'fail:' + e.message);
  await (await fetch(u.searchParams.get('redirect_uri') + '/?error=access_denied&state=' + u.searchParams.get('state'))).text();
  assert.ok((await p).startsWith('fail')); assert.ok(!g.connected());
});

// ---------- gcmds.js (가짜 구글 서비스) ----------
function fakeGoogle() {
  const log = []; let events = [{ extId: 'x1', title: '치과', date: '2026-12-08', time: '14:00', endTime: '15:00' }, { extId: 'x2', title: '팀 회의', date: '2026-12-09', time: '10:00', endTime: null }]; let connected = true;
  return { log, setConnected: (v) => { connected = v; },
    status: () => ({ configured: true, connected, email: 'me@x.com', cfgFile: 'F' }), connected: () => connected, connect: async () => ({ url: 'U', done: Promise.resolve({ email: 'me@x.com' }) }), disconnect: () => { connected = false; return true; },
    listEvents: async () => events.map((e) => ({ ...e })), insertEvent: async (e) => { log.push(['insert', e]); events.push({ extId: 'n' + events.length, ...e }); return { ...e, extId: 'n' }; },
    patchEvent: async (id, e) => { log.push(['patch', id, e]); events = events.map((x) => (x.extId === id ? { ...x, ...e } : x)); return { ...e, extId: id }; }, deleteEvent: async (id) => { log.push(['delete', id]); events = events.filter((x) => x.extId !== id); return true; },
    listUnread: async () => [{ id: 'm1', threadId: 't', from: '김철수 <cs@x.com>', subject: '자료 요청', date: '', msgId: '<m>', snippet: '자료 부탁', internal: NOW.getTime() - 60000 }],
    getBody: async () => '내일까지 자료 보내 주세요.', createDraft: async (m, b) => { log.push(['draft', m.id, b]); return { draftId: 'd1', to: m.from, subject: 'Re: ' + m.subject }; }, sendDraft: async (id) => { log.push(['send', id]); return { id: 's' }; } };
}
function setup() {
  const dir = tmp(); const store = Store.create({ dir, now: () => NOW }); const g = fakeGoogle(); const notes = [];
  const ctx = { google: g, notify: (t) => notes.push(t), draftReply: async ({ mail, body, hint }) => `김철수님, 확인했습니다. ${hint || ''}`.trim() };
  return { store, g, ctx, notes, say: async (t) => handle(t, { store, now: NOW, ctx }) };
}

test('연결 안내: 설정 파일 없음 / 연결 / 이미 연결 / 해제', async () => {
  const { g, say, ctx } = setup();
  g.status = () => ({ configured: false, connected: false, cfgFile: 'C:/x/google.json' });
  assert.ok((await say('구글 연결')).text.includes('C:/x/google.json'));
  g.status = () => ({ configured: true, connected: false, cfgFile: 'F' });
  const r = await say('구글 연결해줘'); assert.ok(r.text.includes('브라우저')); await new Promise((r2) => setTimeout(r2, 10)); assert.ok(ctx.notify);
  g.status = () => ({ configured: true, connected: true, email: 'me@x.com', cfgFile: 'F' });
  assert.ok((await say('구글 연결')).text.includes('이미 연결'));
  assert.ok((await say('구글 연결 해제')).text.includes('끊고'));
});

test('동기화·일정 목록·번호로 옮기기/삭제는 승인 뒤에만 실행', async () => {
  const { store, g, say, ctx } = setup();
  assert.ok((await say('일정 동기화')).text.includes('2건'));
  const l = (await say('오늘 일정 알려줘')).text; assert.ok(l.includes('치과') && !l.includes('팀 회의'), l);
  const wk = (await say('이번 주 일정')).text; assert.ok(wk.includes('팀 회의'));
  assert.ok((await say('1번 일정 오후 4시로 옮겨 줘')).text.includes('할까요'));
  assert.strictEqual(g.log.length, 0);
  assert.ok((await say('아니요')).text.includes('않았'));
  assert.strictEqual(g.log.length, 0);
  await say('1번 일정 오후 4시로 옮겨 줘'); const r = await say('네'); assert.ok(r.text.includes('옮겼어요'), r.text);
  assert.deepStrictEqual([g.log[0][0], g.log[0][1], g.log[0][2].time], ['patch', 'x1', '16:00']);
  assert.ok(store.eventsOn('2026-12-08')[0].time === '16:00');
  await say('오늘 일정'); await say('1번 일정 삭제'); assert.strictEqual(g.log.length, 1); assert.ok((await say('네')).text.includes('지웠어요')); assert.deepStrictEqual(g.log[1], ['delete', 'x1']);
  assert.ok(!ctx.gpending);
});

test('캘린더 추가: 말한 날짜 그대로, 승인 전에는 안 만든다. 연결 안 됐으면 안내', async () => {
  const { g, say } = setup();
  const q = await say('캘린더에 내일 오후 3시 치과 추가해 줘'); assert.ok(q.text.includes('치과') && q.text.includes('할까요')); assert.strictEqual(g.log.length, 0);
  await say('네'); assert.deepStrictEqual([g.log[0][0], g.log[0][1].title, g.log[0][1].date, g.log[0][1].time], ['insert', '치과', '2026-12-09', '15:00']);
  g.setConnected(false); assert.ok((await say('캘린더에 내일 회의 추가해줘')).text.includes('연결되어 있지 않'));
});

test('메일: 확인 -> 번호로 답장 초안(저장 승인) -> 보내기(별도 승인)', async () => {
  const { store, g, say } = setup();
  const l = (await say('메일 확인')).text; assert.ok(l.includes('김철수') && l.includes('자료 요청'));
  const d = await say('1번 메일 답장 초안 내일까지 보내겠다고'); assert.ok(d.text.includes('확인했습니다') && d.text.includes('저장할까요'));
  assert.strictEqual(g.log.length, 0);
  assert.ok((await say('네')).text.includes('아직 보내지 않았'));
  assert.deepStrictEqual(g.log[0].slice(0, 2), ['draft', 'm1']);
  const s1 = await say('그 초안 보내 줘'); assert.ok(s1.text.includes('cs@x.com')); assert.ok(!g.log.some((x) => x[0] === 'send'));
  await say('네'); assert.deepStrictEqual(g.log[1], ['send', 'd1']);
  assert.strictEqual(store.settings().mailBodiesRead, 1);
});

test('기능을 묻는 말·일반 대화는 구글 명령이 아니다', async () => {
  const { g, say } = setup();
  for (const t of ['구글 캘린더가 뭐야', '메일 잘 쓰는 법 알려줘', '일정 관리 어떻게 해?', '구글 검색해줘', '캘린더 앱 추천해줘']) assert.strictEqual(await say(t), null, t);
  assert.strictEqual(g.log.length, 0);
});

test('먼저 알림: 곧 시작하는 일정(구글·파일 공통), 새 메일, 내일 첫 일정', () => {
  const store = Store.create({ dir: '', memory: true, now: () => NOW });
  store.importEvents([{ title: '치과', date: '2026-12-08', time: '10:20' }], 'g');
  store.setMail([{ id: 'm9', from: '박영희 <y@x.com>', subject: '견적 문의', snippet: '', internal: NOW.getTime() - 3600000 }]);
  const memo = {}; const n1 = care.next(store, NOW, memo); assert.strictEqual(n1.kind, 'event'); assert.ok(n1.text.includes('치과') && n1.text.includes('20분'));
  care.mark(memo, n1, NOW); const later = new Date(NOW.getTime() + 6 * 60000);
  const n2 = care.next(store, later, memo); assert.strictEqual(n2.kind, 'mail'); assert.ok(n2.text.includes('박영희') && n2.text.includes('견적 문의'));
  store.markMail('m9'); care.mark(memo, n2, later); assert.strictEqual(care.next(store, new Date(NOW.getTime() + 12 * 60000), memo), null);
  store.importEvents([{ title: '발표', date: '2026-12-09', time: '09:00' }], 'g2');
  const ev = new Date(2026, 11, 8, 19, 0); const n3 = care.next(store, ev, {}); assert.strictEqual(n3.kind, 'tomorrow'); assert.ok(n3.text.includes('발표'));
  store.setSetting('quiet', '켬'); assert.strictEqual(care.next(store, ev, {}), null);
});

test('sync: 구글 일정은 구글 쪽 변경을 그대로 따른다(사용자가 구글에서 지운 일정은 사라짐)', async () => {
  const store = Store.create({ dir: '', memory: true, now: () => NOW }); const g = fakeGoogle();
  await G.sync({ store, google: g, now: NOW }); assert.strictEqual(store.eventCount(), 2);
  await g.deleteEvent('x2'); await G.sync({ store, google: g, now: NOW }); assert.strictEqual(store.eventCount(), 1);
});

test('"구글 캘린더 연동할 수 있어?" 는 모델이 아니라 앱이 지금 상태로 정확히 답한다', async () => {
  const { g, say, ctx } = setup();
  g.status = () => ({ configured: false, connected: false, cfgFile: 'F' });
  const a = (await say('너 지금 구글 캘린더나 이런거 연동할 수 있어?')).text; assert.ok(a.includes('할 수 있어요') && a.includes('구글 연결') && a.includes('클라이언트 ID'), a);
  g.status = () => ({ configured: true, connected: true, email: 'me@x.com', cfgFile: 'F' });
  assert.ok((await say('캘린더 연동 돼?')).text.includes('지금 연결되어 있어요'));
  ctx.google = null; assert.ok((await say('지메일 연결 가능해?')).text.includes('인터넷 허용'));
});
