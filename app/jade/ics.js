'use strict';
// 12-08 Jade 5단계: .ics(캘린더 내보내기 파일) 읽기 전용 파서. 계정 연결·네트워크 없이 파일만 읽는다.
// 12-09 반복 일정(RRULE) 펼치기: DAILY/WEEKLY(BYDAY)/MONTHLY(BYMONTHDAY·n번째 요일)/YEARLY + INTERVAL·COUNT·UNTIL·EXDATE, 고친 회차(RECURRENCE-ID)는 원래 회차 대신 쓴다.
// 한계(정직하게): BYSETPOS·시간 단위 반복 등 드문 규칙은 펼치지 못하고 첫 날짜만 읽는다 -> skippedRepeat 로 알려 준다. 펼치는 범위는 오늘 기준 30일 전~1년 뒤.
const pad = (n) => String(n).padStart(2, '0');

function unfold(text) { return String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n'); }
function unesc(s) { return String(s || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim(); }

// 20261209T150000Z / 20261209T150000 / 20261209 -> { date:'2026-12-09', time:'15:00'|null }  (Z 는 이 컴퓨터 시간대로 바꿈)
function parseDT(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(v).trim()); if (!m) return null;
  if (m[4] == null) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null };
  if (m[7]) { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}

const DAY = 86400000;
const ymdOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseRule(v) {
  const r = {}; for (const part of String(v).split(';')) { const k = part.indexOf('='); if (k > 0) r[part.slice(0, k).toUpperCase()] = part.slice(k + 1); }
  return r;
}
// 규칙 하나를 날짜 목록('YYYY-MM-DD')으로 펼친다. 못 펼치는 규칙이면 null
function expand(startYmd, rule, win) {
  const freq = (rule.FREQ || '').toUpperCase(); if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  if (rule.BYSETPOS || rule.BYWEEKNO || rule.BYYEARDAY) return null;
  const interval = Math.max(1, parseInt(rule.INTERVAL, 10) || 1); const count = rule.COUNT ? parseInt(rule.COUNT, 10) : Infinity;
  const until = rule.UNTIL ? parseDT(rule.UNTIL.replace(/Z$/, '')) : null; const untilYmd = until ? until.date : null;
  const start = dateOf(startYmd); const byday = rule.BYDAY ? rule.BYDAY.split(',').map((x) => { const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(x.trim()); return m ? { n: m[1] ? parseInt(m[1], 10) : 0, wd: WD[m[2].toUpperCase()] } : null; }).filter(Boolean) : [];
  const bymd = rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map((x) => parseInt(x, 10)).filter((x) => x) : [];
  if (rule.BYDAY && !byday.length) return null;
  const out = []; let n = 0; const lastDay = new Date(Math.min(dateOf(win.to).getTime(), untilYmd ? dateOf(untilYmd).getTime() : Infinity));
  const monStart = new Date(start.getTime() - ((start.getDay() + 6) % 7) * DAY);
  for (let d = new Date(start), guard = 0; d <= lastDay && n < count && guard < 9000; d = new Date(d.getTime() + DAY), guard++) {
    d.setHours(12); let hit = false; const diff = Math.round((d - start) / DAY);
    if (freq === 'DAILY') hit = diff % interval === 0;
    else if (freq === 'WEEKLY') { const wk = Math.floor(Math.round((d - monStart) / DAY) / 7); hit = wk % interval === 0 && (byday.length ? byday.some((b) => b.wd === d.getDay()) : d.getDay() === start.getDay()); }
    else if (freq === 'MONTHLY') {
      const md = (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth() - start.getMonth();
      if (md >= 0 && md % interval === 0) {
        if (byday.length) { const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); hit = byday.some((b) => b.wd === d.getDay() && (!b.n || (b.n > 0 ? Math.ceil(d.getDate() / 7) === b.n : Math.ceil((dim - d.getDate() + 1) / 7) === -b.n))); }
        else if (bymd.length) { const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); hit = bymd.some((x) => (x > 0 ? x : dim + x + 1) === d.getDate()); }
        else hit = d.getDate() === start.getDate();
      }
    } else { hit = (d.getFullYear() - start.getFullYear()) % interval === 0 && d.getMonth() === start.getMonth() && d.getDate() === start.getDate(); }
    if (hit) { n++; out.push(ymdOf(d)); }
  }
  return out;
}

function parse(text, opts) {
  const now = (opts && opts.now) || new Date(); const today = ymdOf(now);
  const win = { from: ymdOf(new Date(now.getTime() - 30 * DAY)), to: ymdOf(new Date(now.getTime() + 366 * DAY)) };
  const raws = []; let cur = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { cur = { ex: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur && cur.start && cur.title) raws.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':'); if (i < 0) continue; const key = line.slice(0, i).split(';')[0].toUpperCase(); const val = line.slice(i + 1);
    if (key === 'SUMMARY') cur.title = unesc(val); else if (key === 'DTSTART') cur.start = parseDT(val); else if (key === 'DTEND') cur.end = parseDT(val);
    else if (key === 'RRULE') cur.rule = parseRule(val); else if (key === 'UID') cur.uid = val.trim();
    else if (key === 'EXDATE') { for (const x of val.split(',')) { const p = parseDT(x); if (p) cur.ex.push(p.date); } }
    else if (key === 'RECURRENCE-ID') { const p = parseDT(val); if (p) cur.recId = p.date; }
  }
  const moved = new Map(); for (const r of raws) if (r.recId && r.uid) { if (!moved.has(r.uid)) moved.set(r.uid, new Set()); moved.get(r.uid).add(r.recId); }
  const events = []; let skippedRepeat = 0;
  const mk = (r, date) => ({ title: r.title, date, time: r.start.time, endTime: r.end && r.end.date === r.start.date ? r.end.time : null, repeat: !!r.rule });
  for (const r of raws) {
    if (!r.rule) { events.push(mk(r, r.start.date)); continue; }
    const dates = expand(r.start.date, r.rule, win);
    if (!dates) { skippedRepeat++; events.push(mk(r, r.start.date)); continue; }
    const skip = new Set([...(r.ex || []), ...((r.uid && moved.get(r.uid)) || [])]);
    for (const d of dates) if (d >= win.from && d <= win.to && !skip.has(d)) events.push(mk(r, d));
  }
  events.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  return { events, skippedRepeat };
}

module.exports = { parse, parseDT, expand, parseRule };
