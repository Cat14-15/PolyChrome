'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Store = require('./store');
const { handle } = require('./commands');
const ICS = require('./ics');

const NOW = new Date(2026, 11, 8, 10, 0, 0);
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jade5-'));
  const store = Store.create({ dir, now: () => NOW });
  const ctx = {};
  return { dir, store, say: (t) => handle(t, { store, now: NOW, ctx }) };
}

test('사람 카드: 만들기·말투·연락·약속·보기', () => {
  const { store, say } = setup();
  assert.strictEqual(say('민수 카드 만들어 줘').intent, 'person.add');
  assert.strictEqual(say('민수한테는 존댓말 써').intent, 'person.tone');
  assert.strictEqual(say('민수한테 어제 연락했어').intent, 'person.contact');
  assert.strictEqual(say('민수한테 금요일까지 자료 보내기로 했어').intent, 'person.promise');
  const p = store.findPerson('민수');
  assert.strictEqual(p.tone, '공손(존댓말)');
  assert.strictEqual(p.lastContact, '2026-12-07');
  assert.strictEqual(p.promises[0].text, '자료 보내기');
  assert.strictEqual(p.promises[0].date, '2026-12-11');
  assert.ok(p.promises[0].source.includes('금요일까지'));
  const r = say('민수 카드 보여줘').text;
  assert.ok(r.includes('공손') && r.includes('자료 보내기'), r);
  assert.strictEqual(say('민수 약속 1번 완료').intent, 'person.promise.done');
  assert.ok(say('민수 카드 보여줘').text.includes('열린 약속: 없음'));
});

test('없는 사람은 지어내지 않고, 카드 만들기는 되돌릴 수 있다', () => {
  const { store, say } = setup();
  assert.ok(say('영희 카드 보여줘').text.includes('없습니다'));
  say('영희 카드 만들어줘');
  assert.ok(say('영희 카드 보여줘').text.includes('기록에 없습니다'));
  say('방금 거 취소');
  assert.strictEqual(store.listPeople().length, 0);
});

test('기능을 묻는 말·일반 대화는 사람 카드 명령이 아니다', () => {
  const { store, say } = setup();
  for (const t of ['카드 만드는 법 알려줘', '카드 결제가 뭐야', '신용카드 추천해줘', '민수가 누구야', '친구한테 연락했어?']) assert.strictEqual(say(t), null, t);
  assert.strictEqual(store.listPeople().length, 0);
});

test('ics 파서: 시간대·종일·접힌 줄·반복', () => {
  const raw = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:팀 회의', 'DTSTART:20261209T150000', 'DTEND:20261209T160000', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:긴 제목', ' 이어짐', 'DTSTART;VALUE=DATE:20261210', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:주간', 'DTSTART:20261211T090000', 'RRULE:FREQ=WEEKLY', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const { events, skippedRepeat } = ICS.parse(raw);
  assert.ok(events.length > 3); assert.strictEqual(skippedRepeat, 0); assert.ok(events.filter((e) => e.title === '주간').length >= 50);
  assert.deepStrictEqual([events[0].date, events[0].time, events[0].endTime], ['2026-12-09', '15:00', '16:00']);
  assert.strictEqual(events[1].title, '긴 제목이어짐'); assert.strictEqual(events[1].time, null);
});

test('ics 반복 펼치기: 요일·n번째·제외·고친 회차·못 펼치는 규칙', () => {
  const now = new Date(2026, 11, 8, 10);
  const raw = ['BEGIN:VEVENT', 'UID:a', 'SUMMARY:스터디', 'DTSTART:20261201T090000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6', 'EXDATE:20261203T090000', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:스터디(옮김)', 'RECURRENCE-ID:20261210T090000', 'DTSTART:20261211T090000', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:월말', 'DTSTART:20261130T200000', 'RRULE:FREQ=MONTHLY;BYDAY=-1MO', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:이상', 'DTSTART:20261201T090000', 'RRULE:FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO', 'END:VEVENT'].join('\r\n');
  const r = ICS.parse(raw, { now });
  assert.deepStrictEqual(r.events.filter((e) => e.title === '스터디').map((e) => e.date), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-17']);
  assert.deepStrictEqual(r.events.filter((e) => e.title === '스터디(옮김)').map((e) => e.date), ['2026-12-11']);
  assert.ok(r.events.some((e) => e.title === '월말' && e.date === '2026-12-28'));
  assert.strictEqual(r.skippedRepeat, 1);
});

test('일정 가져오기: 오늘 일정이 요약·하루의 지도에 보이고, 다시 가져와도 중복되지 않는다', () => {
  const { dir, store, say } = setup();
  const f = path.join(dir, 'cal.ics');
  fs.writeFileSync(f, 'BEGIN:VEVENT\nSUMMARY:치과\nDTSTART:20261208T140000\nDTEND:20261208T150000\nEND:VEVENT\nBEGIN:VEVENT\nSUMMARY:다음 주 일정\nDTSTART:20261215T100000\nEND:VEVENT\n');
  assert.ok(say('일정 가져오기 ' + f).text.includes('2건'));
  say('일정 가져오기 ' + f);
  assert.strictEqual(store.eventCount(), 2);
  assert.ok(say('요약').text.includes('치과'));
  assert.ok(say('하루의 지도').text.includes('14:00  치과 (일정)'));
  assert.ok(say('프라이버시 장부 보여줘').text.includes('가져온 일정 2건'));
  assert.ok(say('가져온 일정 지워줘').text.includes('2건'));
  assert.strictEqual(store.eventCount(), 0);
  assert.ok(say('일정 가져오기 ' + path.join(dir, 'nope.ics')).text.includes('읽지 못했'));
});
