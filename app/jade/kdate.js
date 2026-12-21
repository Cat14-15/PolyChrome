'use strict';
// 12-08 Jade: 한국어 날짜·시간 낱말을 읽는다. "내일 오후 3시", "다음 주 화요일", "12월 25일", "3일 뒤", "이번 달 말".
// parse(text, now) -> { date: 'YYYY-MM-DD' | null, time: 'HH:mm' | null, matched: [읽은 낱말], rest: 읽은 낱말을 뺀 글 }
// 못 읽으면 date/time 이 null. 지어내지 않는다(애매하면 null).
const DAY = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const atNoon = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
const addDays = (d, n) => { const x = atNoon(d); x.setDate(x.getDate() + n); return x; };
const lastDayOf = (y, m) => new Date(y, m + 1, 0).getDate(); // m: 0-11

function parse(text, nowIn) {
  const now = nowIn ? new Date(nowIn) : new Date();
  let s = String(text || '');
  const matched = [];
  const take = (re, fn) => { const m = re.exec(s); if (!m) return null; const v = fn(m); if (v === undefined) return null; matched.push(m[0].trim()); s = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)); return v; };
  let date = null, time = null;

  // ---- 날짜 ----
  const rel = [['글피', 3], ['내일모레', 2], ['모레', 2], ['내일(?!모레)', 1], ['오늘', 0], ['어제', -1]];
  for (const [w, n] of rel) { if (date) break; const d = take(new RegExp(w), () => ymd(addDays(now, n))); if (d) date = d; }
  if (!date) { const d = take(/(\d{1,3})\s*일\s*(?:뒤|후)/, (m) => ymd(addDays(now, Number(m[1])))); if (d) date = d; }
  if (!date) { const d = take(/(\d{1,2})\s*주\s*(?:뒤|후)/, (m) => ymd(addDays(now, 7 * Number(m[1])))); if (d) date = d; }
  if (!date) { // 이번 주/다음 주/다다음 주 + 요일
    const d = take(/(이번\s*주|다음\s*주|다다음\s*주|지난\s*주)?\s*([일월화수목금토])요일/, (m) => {
      const target = DAY.indexOf(m[2]); const cur = now.getDay();
      const base = m[1] ? m[1].replace(/\s/g, '') : '';
      if (!base) { let diff = (target - cur + 7) % 7; return ymd(addDays(now, diff)); } // 그냥 "금요일" = 오늘 포함 가장 가까운 앞날
      const monday = addDays(now, -((cur + 6) % 7)); // 이번 주 월요일
      const weekShift = { 이번주: 0, 다음주: 7, 다다음주: 14, 지난주: -7 }[base];
      return ymd(addDays(monday, weekShift + ((target + 6) % 7)));
    });
    if (d) date = d;
  }
  if (!date) { // 다음 달 N일 / 이번 달 N일 / 이번 달 말
    const d = take(/(이번|다음|다다음)\s*달\s*(?:(\d{1,2})\s*일|(말|초))?/, (m) => {
      const shift = { 이번: 0, 다음: 1, 다다음: 2 }[m[1]]; const t = new Date(now.getFullYear(), now.getMonth() + shift, 1);
      if (m[2]) return ymd(new Date(t.getFullYear(), t.getMonth(), Math.min(Number(m[2]), lastDayOf(t.getFullYear(), t.getMonth()))));
      if (m[3] === '말') return ymd(new Date(t.getFullYear(), t.getMonth(), lastDayOf(t.getFullYear(), t.getMonth())));
      if (m[3] === '초') return ymd(t);
      return undefined; // "다음 달" 만으로는 날짜를 정하지 않는다
    });
    if (d) date = d;
  }
  if (!date) { const d = take(/월말/, () => ymd(new Date(now.getFullYear(), now.getMonth(), lastDayOf(now.getFullYear(), now.getMonth())))); if (d) date = d; }
  if (!date) { // N월 N일 (년 생략 시 지났으면 내년)
    const d = take(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/, (m) => {
      const mo = Number(m[2]) - 1, da = Number(m[3]); if (mo < 0 || mo > 11 || da < 1 || da > 31) return undefined;
      let y = m[1] ? Number(m[1]) : now.getFullYear(); let t = new Date(y, mo, da);
      if (!m[1] && ymd(t) < ymd(now)) t = new Date(y + 1, mo, da);
      return ymd(t);
    });
    if (d) date = d;
  }
  if (!date) { // 그냥 "N일" (이번 달, 지났으면 다음 달). "3일 뒤" 는 위에서 이미 처리
    const d = take(/(?<![0-9월])(\d{1,2})\s*일(?!\s*(?:뒤|후|간|동안|째))/, (m) => {
      const da = Number(m[1]); if (da < 1 || da > 31) return undefined;
      let t = new Date(now.getFullYear(), now.getMonth(), Math.min(da, lastDayOf(now.getFullYear(), now.getMonth())));
      if (ymd(t) < ymd(now)) t = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(da, lastDayOf(now.getFullYear(), now.getMonth() + 1)));
      return ymd(t);
    });
    if (d) date = d;
  }

  // ---- 시간 ----
  let part = null; // 아침/점심/저녁/밤/오전/오후
  const pw = take(/(오전|오후|아침|점심|저녁|밤|새벽)/, (m) => m[1]); if (pw) part = pw;
  const clock = take(/(\d{1,2})\s*:\s*(\d{2})/, (m) => [Number(m[1]), Number(m[2])]);
  let hm = clock;
  if (!hm) hm = take(/(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|(반))?/, (m) => [Number(m[1]), m[3] ? 30 : (m[2] ? Number(m[2]) : 0)]);
  if (hm) {
    let [h, mi] = hm; if (h > 24 || mi > 59) { hm = null; }
    else {
      if (part === '오후' || part === '저녁' || part === '밤') { if (h < 12) h += 12; }
      else if (part === '오전' || part === '아침' || part === '새벽') { if (h === 12) h = 0; }
      else if (part === '점심') { if (h < 11) h += 12; }
      else if (h >= 1 && h <= 6 && !clock) h += 12; // 한국어에서 "3시" 는 보통 오후
      if (h === 24) h = 0;
      time = `${pad(h)}:${pad(mi)}`;
    }
  } else if (part) {
    // 시각 없이 때만: 아침 9시, 점심 12시, 저녁 18시 같은 기본값은 정하지 않는다(날짜에만 힌트). 오전/오후만 있으면 시간 없음.
    const def = { 아침: '09:00', 점심: '12:00', 저녁: '18:00', 밤: '21:00' }[part];
    if (def) time = def; else { // "오전"/"오후" 만 쓰였으면 되돌린다(못 읽은 것으로)
      matched.pop(); s += ' ' + part;
    }
  }
  const rest = s.replace(/\s+/g, ' ').replace(/^[\s,.:~-]+|[\s,.:~-]+$/g, '').trim();
  return { date, time, matched, rest };
}

// 보기 좋은 말: "12월 9일(수) 오후 3시", 오늘/내일 이면 그대로
function label(date, time, nowIn) {
  if (!date) return time ? fmtTime(time) : '';
  const now = nowIn ? new Date(nowIn) : new Date(); const t = new Date(date + 'T12:00:00');
  const diff = Math.round((atNoon(t) - atNoon(now)) / 86400000);
  const base = diff === 0 ? '오늘' : diff === 1 ? '내일' : diff === 2 ? '모레' : diff === -1 ? '어제' : `${t.getMonth() + 1}월 ${t.getDate()}일(${DAY[t.getDay()]})`;
  return time ? `${base} ${fmtTime(time)}` : base;
}
function fmtTime(hm) { const [h, m] = hm.split(':').map(Number); const ap = h < 12 ? '오전' : '오후'; const hh = h % 12 === 0 ? 12 : h % 12; return `${ap} ${hh}시${m ? ' ' + m + '분' : ''}`; }

module.exports = { parse, label, ymd, DAY };
