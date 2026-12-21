'use strict';
// 12-08 Jade 3단계: 먼저 챙기기(조용한 알림 한 번에 하나) + 하루의 지도(오늘을 시간 순으로, 빈 시간 표시).
// 정확성 원칙: 저장된 할 일의 날짜·시간만 쓰고, 없는 일정은 만들지 않는다. 모든 알림은 근거(어느 할 일인지)를 가진다.
const K = require('./kdate');

const pad = (n) => String(n).padStart(2, '0');
const dueMs = (t) => { if (!t.date) return null; const [y, m, d] = t.date.split('-').map(Number); const [hh, mm] = (t.time || '').split(':').map(Number); return new Date(y, m - 1, d, t.time ? hh : 23, t.time ? mm : 59).getTime(); };
const mins = (ms) => Math.round(ms / 60000);
const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ' ' + (m % 60) + '분' : ''}` : `${m}분`);
const toM = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));

// memo: { [key]: 이 시각(ms)까지 다시 말하지 않음 }. 알림 사이 최소 간격 5분, 한 번에 하나만.
function next(store, nowIn, memo, { gapMin = 5 } = {}) {
  const now = nowIn ? new Date(nowIn) : new Date(); const nowMs = now.getTime();
  if (store.settings().quiet === '켬') return null;
  if (memo.__last && nowMs - memo.__last < gapMin * 60000) return null;
  const today = K.ymd(now); const open = store.listTodos(); const c = [];
  const eod = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime();
  const quiet = (key) => memo[key] && memo[key] > nowMs;
  for (const t of open) {
    if (t.date !== today || !t.time) continue; const m = mins(dueMs(t) - nowMs);
    if (m >= 0 && m <= 30 && !quiet('soon:' + t.id)) c.push({ pri: 3, key: 'soon:' + t.id, until: eod, kind: 'soon', todoId: t.id, text: `"${t.title}" 시작까지 약 ${dur(Math.max(1, m))} 남았어요.` });
    else if (m < 0 && m >= -90 && !quiet('late:' + t.id)) c.push({ pri: 4, key: 'late:' + t.id, until: eod, kind: 'late', todoId: t.id, text: `"${t.title}" 시간이 ${dur(-m)} 지났어요. 끝났다면 "${t.title} 완료"라고 알려 주세요.` });
  }
  // 5단계: 캘린더 일정(구글·파일 모두) 곧 시작 / 내일 첫 일정 미리 알림, 새 메일 알림(제목·보낸 사람만 보고 말함)
  const evs = store.eventsOn ? store.eventsOn(today) : [];
  for (const e of evs) {
    if (!e.time) continue; const [hh, mm] = e.time.split(':').map(Number); const m = mins(new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm).getTime() - nowMs);
    if (m >= 0 && m <= 30 && !quiet('ev:' + e.id)) c.push({ pri: 3, key: 'ev:' + e.id, until: eod, kind: 'event', text: `"${e.title}" 일정이 약 ${dur(Math.max(1, m))} 뒤에 시작해요. 준비할 게 있으면 말씀해 주세요.` });
  }
  if (now.getHours() >= 18 && store.eventsOn) {
    const tmr = K.ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12)); const te = store.eventsOn(tmr);
    if (te.length && !quiet('tm:' + tmr)) c.push({ pri: 1, key: 'tm:' + tmr, until: eod, kind: 'tomorrow', text: `내일 일정이 ${te.length}개 있어요. 첫 일정은 ${te[0].time ? te[0].time + ' ' : ''}"${te[0].title}"예요. 미리 준비할 게 있나요?` });
  }
  if (store.listMail) {
    const fresh = store.listMail().find((x) => !x.notified && !quiet('mail:' + x.id) && nowMs - x.internal < 24 * 3600000);
    if (fresh) c.push({ pri: 2, key: 'mail:' + fresh.id, until: eod, kind: 'mail', mailId: fresh.id, text: `${String(fresh.from).replace(/<.*>/, '').replace(/["']/g, '').trim()}님 메일이 왔어요: "${fresh.subject}". 답장 초안을 만들까요? ("메일 확인"을 한 뒤 "N번 메일 답장 초안"이라고 하세요)` });
  }
  const over = open.filter((t) => t.date && t.date < today);
  if (over.length && now.getHours() >= 9 && !quiet('over:' + today)) c.push({ pri: 2, key: 'over:' + today, until: eod, kind: 'overdue', text: `기한이 지난 일이 ${over.length}개 있어요. 가장 오래된 것: "${over[0].title}" (${K.label(over[0].date, over[0].time, now)}).` });
  const left = open.filter((t) => t.date === today);
  if (left.length && now.getHours() >= 18 && !quiet('eve:' + today)) c.push({ pri: 1, key: 'eve:' + today, until: eod, kind: 'evening', text: `오늘 아직 ${left.length}개가 남았어요: ${left.slice(0, 3).map((t) => t.title).join(', ')}${left.length > 3 ? ' 외' : ''}. 내일로 넘길까요?` });
  if (!c.length) return null;
  c.sort((a, b) => b.pri - a.pri); return c[0];
}
function mark(memo, n, nowIn, action) { const nowMs = (nowIn ? new Date(nowIn) : new Date()).getTime(); memo.__last = nowMs; memo[n.key] = action === 'snooze' ? nowMs + 10 * 60000 : n.until; }

// 하루의 지도: 시간 있는 일 순서 + 시간 없는 일 + 일정 사이 넉넉한 시간
function dayMap(store, nowIn) {
  const now = nowIn ? new Date(nowIn) : new Date(); const today = K.ymd(now);
  const evs = (store.eventsOn ? store.eventsOn(today) : []).map((e) => ({ title: e.title + ' (일정)', time: e.time, endTime: e.endTime }));
  const todays = store.listTodos({ date: today }).concat(evs); const timed = todays.filter((t) => t.time).sort((a, b) => a.time.localeCompare(b.time)); const untimed = todays.filter((t) => !t.time);
  const over = store.listTodos().filter((t) => t.date && t.date < today);
  const nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const L = [`${now.getMonth() + 1}월 ${now.getDate()}일(${K.DAY[now.getDay()]}) 하루의 지도 (지금 ${nowHM})`, ''];
  if (over.length) L.push(`먼저: 기한 지난 일 ${over.length}개 — ${over.slice(0, 3).map((t) => t.title).join(', ')}${over.length > 3 ? ' 외' : ''}`, '');
  if (!timed.length && !untimed.length) { L.push('오늘 기록된 할 일이 없습니다.'); return L.join('\n'); }
  let shownNow = false;
  for (const t of timed) { if (!shownNow && t.time > nowHM) { L.push(`──── 지금 ${nowHM} ────`); shownNow = true; } L.push(`${t.time}  ${t.title}`); }
  if (!shownNow && timed.length) L.push(`──── 지금 ${nowHM} (오늘 일정 끝) ────`);
  if (untimed.length) L.push('', `시간 안 정한 일: ${untimed.map((t) => t.title).join(', ')}`);
  const pts = timed.map((t) => t.time).filter((x) => x > nowHM); const gaps = []; let prev = nowHM < '09:00' ? '09:00' : nowHM;
  for (const p of pts.concat(['18:00'])) { if (p > prev && toM(p) - toM(prev) >= 120) gaps.push(`${prev}~${p}`); if (p > prev) prev = p; }
  if (gaps.length) L.push('', `일정 사이 넉넉한 시간(2시간 이상): ${gaps.join(', ')} — 일정이 끝나는 시간은 기록에 없어 시작 시각 기준입니다.`);
  return L.join('\n');
}

module.exports = { next, mark, dayMap };
