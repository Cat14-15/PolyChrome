'use strict';
// 12-08 Jade 5단계: 구글 캘린더·Gmail 명령(연결·동기화·일정 추가/옮기기/삭제·메일 답장 초안·보내기).
// 원칙: 읽기는 바로, 쓰기(일정 추가·수정·삭제·초안 저장·보내기)는 반드시 "이렇게 할까요?" -> 사용자가 "네" 해야 실행. 결과는 구글이 알려 준 것만 말한다.
// handle(...) 은 약속(Promise)을 돌려준다. 해당 없는 말이면 null.
const K = require('./kdate');

const YES = /^(네|넵|응|예|그래|맞아|좋아|해줘|해\s*줘|진행해|저장해|보내|보내줘|ㅇㅇ)[\s.!요]*$/;
const NO = /^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소|그만)[\s.!요]*$/;
const QUESTION = /(뭐야|뭔가|뭐예요|설명|뜻|의미|어떻게|하는\s*법|방법|왜)/;
const pad = (n) => String(n).padStart(2, '0');
const when = (e, now) => `${K.label(e.date, e.time, now)}${e.endTime ? '~' + e.endTime : ''}`;
const NEED = '아직 구글에 연결되어 있지 않아요. "구글 연결"이라고 말하면 브라우저가 열리고, 직접 로그인하시면 돼요.';

// 구글 -> 저장소로 최신 일정·메일 가져오기(읽기 전용). 메인의 주기 동기화와 "동기화" 명령이 같이 쓴다.
async function sync({ store, google, now = new Date() }) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()); const to = new Date(from.getTime() + 14 * 86400000);
  const ev = await google.listEvents(from, to); store.importEvents(ev, 'google');
  let mail = []; try { mail = await google.listUnread(10); store.setMail(mail); } catch (e) { if (e.status !== 403) throw e; }
  return { events: ev.length, mail: mail.length };
}

function handle(text, { store, now, ctx = {} }, reply) {
  const g = ctx.google;
  const R = (intent, t) => Promise.resolve(reply(intent, t));
  // ---- 승인 대기 중인 쓰기 작업 ----
  if (ctx.gpending) {
    const p = ctx.gpending;
    if (YES.test(text)) { ctx.gpending = null; return run(p); }
    if (NO.test(text)) { ctx.gpending = null; return R('g.cancel', '실행하지 않았어요.'); }
    // 다른 말이 오면 대기는 취소하고 그 말을 새로 처리한다
    ctx.gpending = null;
  }
  async function run(p) {
    try {
      if (p.type === 'event.insert') { const e = await g.insertEvent(p.ev); await sync({ store, google: g, now }); return reply('g.event.insert', `캘린더에 추가했어요: ${e.title} — ${when(e, now)}`); }
      if (p.type === 'event.patch') { const e = await g.patchEvent(p.extId, p.ev); await sync({ store, google: g, now }); return reply('g.event.patch', `옮겼어요: ${e.title} — ${when(e, now)}`); }
      if (p.type === 'event.delete') { await g.deleteEvent(p.extId); await sync({ store, google: g, now }); return reply('g.event.delete', `캘린더에서 지웠어요: ${p.title}`); }
      if (p.type === 'mail.draft') { const d = await g.createDraft(p.mail, p.body); ctx.lastDraft = { draftId: d.draftId, to: d.to, subject: d.subject, body: p.body }; return reply('g.mail.draft', `Gmail 임시보관함에 저장했어요. (받는 사람 ${d.to})\n아직 보내지 않았어요. 보내려면 "그 초안 보내 줘"라고 말해 주세요.`); }
      if (p.type === 'mail.send') { await g.sendDraft(p.draftId); ctx.lastDraft = null; return reply('g.mail.send', `보냈어요: ${p.to}`); }
    } catch (e) { return reply('g.error', errText(e)); }
    return null;
  }
  const errText = (e) => (e && e.code === 'not-connected' ? '연결이 끊겼어요. "구글 연결"로 다시 로그인해 주세요.' : e && e.status === 403 ? '권한이 부족해요. "구글 연결 해제" 후 다시 연결하면서 모든 권한을 허용해 주세요.' : `구글에서 오류가 났어요: ${e && e.message ? e.message : e}`);
  const ask = (type, payload, line) => { ctx.gpending = { type, ...payload }; return R('g.confirm', `${line}\n이렇게 할까요? ("네" / "아니요")`); };
  let m;

  // ---- 연결·해제·상태 ----
  m = /^(구글|google|지메일|gmail|캘린더|메일|구글\s*캘린더)\s*(?:계정\s*)?(연결|로그인)(?:해\s*줘|해줘|하기|할래|해)?[\s.!]*$/i.exec(text);
  if (m) {
    if (!g) return R('g.connect', '지금은 구글 연결을 쓸 수 없어요. 폐쇄망 모드(기본)이거나 시크릿 대화이기 때문이에요. 네트워크 모드를 "인터넷 허용"으로 바꾸고 일반 대화에서 다시 말해 주세요. (구글로 나가는 연결은 네트워크 기록에 남아요)');
    const st = g.status();
    if (!st.configured) return R('g.connect', `먼저 구글 클라이언트 ID 를 준비해야 해요(한 번만).\n1) Google Cloud Console 에서 Gmail API·Calendar API 를 켜고 OAuth 동의 화면(테스트, 내 계정을 테스트 사용자로 추가)을 만들어요.\n2) "데스크톱 앱" OAuth 클라이언트를 만들고 JSON 을 내려받아요.\n3) 그 파일을 이 이름으로 저장해 주세요: ${st.cfgFile}\n그다음 "구글 연결"이라고 다시 말해 주세요. 비밀번호는 이 앱에 입력하지 않고 구글 로그인 창에서만 입력해요.`);
    if (st.connected) return R('g.connect', `이미 연결되어 있어요${st.email ? ' (' + st.email + ')' : ''}. 다시 로그인하려면 "구글 연결 해제" 후 연결해 주세요.`);
    return g.connect().then((r) => {
      Promise.resolve(r.done).then(async (info) => { try { await sync({ store, google: g, now: new Date() }); } catch { /* 첫 동기화 실패는 다음 주기에 */ } ctx.notify && ctx.notify(`구글 연결 완료${info && info.email ? ' (' + info.email + ')' : ''}. 일정·메일을 읽어 왔어요. "오늘 일정"이라고 물어보세요.`); }, (e) => { ctx.notify && ctx.notify('구글 연결이 끝나지 않았어요: ' + (e && e.message)); });
      return reply('g.connect', '브라우저가 열렸어요. 구글 로그인 창에서 직접 로그인하고 "허용"을 눌러 주세요(5분 안에). 비밀번호는 이 앱이 보지 못해요.');
    }, (e) => reply('g.connect', errText(e)));
  }
  if (/^(구글|google|캘린더|메일|지메일)\s*(?:계정\s*)?(?:연결\s*)?(해제|끊어|끊기|로그아웃)(?:해\s*줘|해줘)?[\s.!]*$/i.test(text)) { if (!g) return R('g.off', '연결된 계정이 없어요.'); return R('g.off', g.disconnect() ? '연결을 끊고 이 컴퓨터에 저장된 로그인 정보를 지웠어요. 가져온 일정·메일 제목은 "가져온 일정 지워"로 지울 수 있어요.' : '연결된 계정이 없어요.'); }
  if (/^(구글|google|캘린더|메일|지메일)\s*(?:계정\s*)?(?:연결\s*)?상태[\s?]*$/i.test(text)) { if (!g) return R('g.status', '구글 연결을 쓸 수 없는 모드예요.'); const st = g.status(); return R('g.status', st.connected ? `연결됨${st.email ? ' (' + st.email + ')' : ''}. 일정 ${store.eventCount()}건, 메일 제목 ${store.listMail().length}건을 이 컴퓨터에 두고 있어요.` : st.configured ? '준비는 되어 있고 아직 로그인 전이에요. "구글 연결"이라고 말해 주세요.' : '아직 클라이언트 ID 가 없어요. "구글 연결"이라고 말하면 준비 방법을 알려 드려요.'); }

  // "구글 캘린더 연동할 수 있어?" 같은 가능 여부 질문: 모델이 아니라 앱이 지금 상태로 정확히 답한다
  if (/(구글|google|캘린더|지메일|gmail|메일).{0,14}(연동|연결).{0,10}(돼|되나|되니|돼요|되는|할\s*수|가능|있어|있나)/i.test(text) && text.length < 60) {
    const st = g ? g.status() : null;
    const now2 = !g ? '지금은 쓸 수 없는 상태예요(폐쇄망 모드(기본)이거나 시크릿 대화). 네트워크 모드를 "인터넷 허용"으로 바꾸고 일반 대화에서 말해 주세요.' : st.connected ? '지금 연결되어 있어요' + (st.email ? ' (' + st.email + ')' : '') + '.' : st.configured ? '준비는 되어 있고 아직 로그인 전이에요. 채팅에 "구글 연결"이라고 말하면 브라우저가 열려요.' : '아직 연결 안 했어요. 처음 한 번은 구글 클라이언트 ID 파일이 필요해요. 채팅에 "구글 연결"이라고 말하면 준비 방법을 알려 드려요.';
    return R('g.capability', '네, 구글 캘린더와 Gmail 연결을 할 수 있어요. 연결은 채팅에 "구글 연결"이라고 말하면 시작되고, 로그인은 구글 창에서 직접 하세요.\n' + now2);
  }
  if (QUESTION.test(text) || /\?$/.test(text) && !/(일정|메일)/.test(text)) return null;

  // ---- 동기화·목록 ----
  if (/^(일정|캘린더|메일|구글)\s*(동기화|새로\s*고침|다시\s*읽어|업데이트)(?:해\s*줘|해줘)?[\s.!]*$/.test(text)) {
    if (!g || !g.connected()) return R('g.sync', NEED);
    return sync({ store, google: g, now }).then((r) => reply('g.sync', `읽어 왔어요: 앞으로 14일 일정 ${r.events}건, 안 읽은 메일 ${r.mail}건.`), (e) => reply('g.error', errText(e)));
  }
  m = /^(오늘|내일|이번\s*주|이번주|다음\s*주)?\s*(일정|스케줄)\s*(?:뭐\s*있어|알려\s*줘|알려줘|보여\s*줘|보여줘|목록)?[\s?.!]*$/.exec(text);
  if (m && (m[1] || /(뭐\s*있어|알려|보여|목록)/.test(text))) {
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate()); const label = (m[1] || '오늘').replace(/\s/g, '');
    let a = 0, b = 0; if (label === '내일') a = b = 1; else if (label === '이번주') b = 6; else if (label === '다음주') { a = 7; b = 13; }
    const days = []; for (let i = a; i <= b; i++) days.push(K.ymd(new Date(base.getTime() + i * 86400000 + 3600000)));
    const list = []; for (const d of days) list.push(...store.eventsOn(d).map((e) => ({ ...e })));
    ctx.lastEvents = list;
    if (!list.length) return R('g.events', `${label} 일정은 기록에 없습니다.${store.eventCount() ? '' : ' (가져온 일정이 없어요. "구글 연결" 또는 .ics 가져오기를 쓰면 보여 드려요.)'}`);
    return R('g.events', `${label} 일정 ${list.length}건\n` + list.map((e, i) => `${i + 1}. ${when(e, now)} ${e.title}${e.source === 'google' ? '' : ' (파일)'}`).join('\n'));
  }
  if (/^(새\s*)?(메일|편지)\s*(확인|있어|왔어|보여\s*줘|보여줘|목록)[\s?.!]*$/.test(text)) {
    if (!g || !g.connected()) return R('g.mail', NEED);
    return g.listUnread(10).then((l) => { store.setMail(l); ctx.lastMail = store.listMail(); return reply('g.mail', l.length ? `안 읽은 메일 ${l.length}건\n` + ctx.lastMail.map((x, i) => `${i + 1}. ${shortFrom(x.from)} — ${x.subject}`).join('\n') + '\n"1번 메일 답장 초안"이라고 하면 초안을 써 드려요.' : '안 읽은 새 메일이 없어요.'); }, (e) => reply('g.error', errText(e)));
  }

  // ---- 일정 쓰기(승인 필요) ----
  m = /^(?:구글\s*)?캘린더에\s*(.+?)\s*(?:추가|등록|넣어)(?:해\s*줘|해줘|해)?[\s.!]*$/.exec(text);
  if (m) {
    if (!g || !g.connected()) return R('g.event', NEED);
    const d = K.parse(m[1], now); const title = (d.rest || '').replace(/^\s*(?:까지|에는|에|은|는)\s+/, '').trim(); if (!title) return R('g.event', '무슨 일정인지 알려 주세요. 예: "캘린더에 내일 오후 3시 치과 추가해 줘"');
    const ev = { title, date: d.date || K.ymd(now), time: d.time || null };
    return ask('event.insert', { ev }, `캘린더에 추가: ${title} — ${when(ev, now)}${d.date ? '' : ' (날짜를 안 말씀하셔서 오늘로 했어요)'}`);
  }
  m = /^(\d{1,2})\s*번\s*일정\s*(?:을|를)?\s*(.+?)\s*(?:로|으로)\s*(?:옮겨|바꿔|변경|미뤄)(?:\s*줘)?[\s.!]*$/.exec(text);
  if (m) {
    if (!g || !g.connected()) return R('g.event', NEED);
    const e = (ctx.lastEvents || [])[Number(m[1]) - 1]; if (!e) return R('g.event', '먼저 "오늘 일정"처럼 목록을 보고 번호로 말해 주세요.'); if (e.source !== 'google' || !e.extId) return R('g.event', '이 일정은 파일에서 가져온 거라 여기서 바꿀 수 없어요. 구글 캘린더 일정만 바꿀 수 있어요.');
    const d = K.parse(m[2], now); if (!d.date && !d.time) return R('g.event', '언제로 옮길지 알려 주세요. 예: "1번 일정 내일 오후 4시로 옮겨 줘"');
    const ev = { title: e.title, date: d.date || e.date, time: d.time || e.time, endTime: null };
    return ask('event.patch', { extId: e.extId, ev }, `일정 옮기기: ${e.title}\n${when(e, now)} → ${when(ev, now)}`);
  }
  m = /^(\d{1,2})\s*번\s*일정\s*(?:을|를)?\s*(삭제|지워|취소)(?:해\s*줘|해줘)?[\s.!]*$/.exec(text);
  if (m) {
    if (!g || !g.connected()) return R('g.event', NEED);
    const e = (ctx.lastEvents || [])[Number(m[1]) - 1]; if (!e) return R('g.event', '먼저 "오늘 일정"처럼 목록을 보고 번호로 말해 주세요.'); if (e.source !== 'google' || !e.extId) return R('g.event', '이 일정은 파일에서 가져온 거라 여기서 지울 수 없어요.');
    return ask('event.delete', { extId: e.extId, title: e.title }, `캘린더에서 삭제: ${e.title} — ${when(e, now)} (구글 캘린더 휴지통에서 복구할 수 있어요)`);
  }

  // ---- 메일 답장 초안 / 보내기(승인 필요) ----
  m = /^(\d{1,2})\s*번\s*메일\s*(?:에|에게)?\s*(?:답장|답신)\s*(?:초안)?\s*(?:써\s*줘|써줘|만들어\s*줘|만들어줘|해\s*줘|해줘)?\s*(.*)$/.exec(text);
  if (m) {
    if (!g || !g.connected()) return R('g.mail', NEED);
    const mail = (ctx.lastMail && ctx.lastMail[Number(m[1]) - 1]) || store.listMail()[Number(m[1]) - 1]; if (!mail) return R('g.mail', '그 번호의 메일이 없어요. 먼저 "메일 확인"을 해 주세요.');
    if (!ctx.draftReply) return R('g.mail', '지금은 초안을 쓸 모델을 쓸 수 없어요.');
    const hint = m[2].replace(/^[:：,\s]+|[\s.!]+$/g, '');
    return g.getBody(mail.id).then(async (body) => {
      store.setSetting('mailBodiesRead', (Number(store.settings().mailBodiesRead) || 0) + 1);
      const person = store.findPerson ? store.findPerson(shortFrom(mail.from)) : null;
      const draft = await ctx.draftReply({ mail, body, hint, tone: (person && person.tone) || store.settings().persona || '' });
      if (!draft) return reply('g.mail', '초안을 만들지 못했어요. 잠시 뒤 다시 말씀해 주세요.');
      ctx.gpending = { type: 'mail.draft', mail, body: draft };
      return reply('g.confirm', `${shortFrom(mail.from)}님 "${mail.subject}" 메일 답장 초안:\n\n${draft}\n\nGmail 임시보관함에 저장할까요? (저장만 하고 보내지는 않아요) ("네" / "아니요")`);
    }, (e) => reply('g.error', errText(e)));
  }
  if (/^(그\s*)?(초안|답장)\s*(보내|전송)\s*(?:해\s*줘|해줘|줘)?[\s.!]*$/.test(text)) {
    if (!g || !g.connected()) return R('g.mail', NEED); const d = ctx.lastDraft; if (!d) return R('g.mail', '보낼 초안이 없어요. 먼저 "1번 메일 답장 초안"으로 만들어 주세요.');
    return ask('mail.send', { draftId: d.draftId, to: d.to }, `보내기: ${d.to}\n제목: ${d.subject}\n\n${d.body.slice(0, 300)}`);
  }
  return null;
}
const shortFrom = (s) => String(s || '').replace(/<.*>/, '').replace(/["']/g, '').trim() || String(s || '');

module.exports = { handle, sync, shortFrom };
