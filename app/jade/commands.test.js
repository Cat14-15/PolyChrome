'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Store = require('./store');
const { handle } = require('./commands');

const NOW = new Date(2026, 11, 8, 10, 0, 0); // 화요일
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jade-'));
  const store = Store.create({ dir, now: () => NOW });
  const ctx = {};
  const say = (t) => handle(t, { store, now: NOW, ctx });
  return { dir, store, say };
}

test('할 일 추가: 여러 말투와 날짜·시간 분리', () => {
  const { store, say } = setup();
  const r = say('내일 오후 3시 치과 가기 할 일에 추가해 줘');
  assert.strictEqual(r.intent, 'todo.add');
  const t = store.listTodos()[0];
  assert.deepStrictEqual([t.title, t.date, t.time], ['치과 가기', '2026-12-09', '15:00']);
  assert.ok(t.source.includes('내일 오후 3시'));
  say('할 일 추가: 우유 사기');
  say('금요일까지 보고서 제출해야 해');
  const titles = store.listTodos().map((x) => x.title);
  assert.deepStrictEqual(titles.sort(), ['보고서 제출해야 해', '우유 사기', '치과 가기'].sort());
  assert.strictEqual(store.listTodos().find((x) => x.title.startsWith('보고서')).date, '2026-12-11');
});

test('일반 대화는 명령이 아니다', () => {
  const { say } = setup();
  for (const t of ['안녕', '일정 관리 잘하는 법 알려줘?', '오늘 날씨 어때', 'Unity 에서 점프 만들어 줘', '할 일이 너무 많아서 힘들어']) assert.strictEqual(say(t), null, t);
});

test('다른 것을 요약해 달라는 말은 하루 요약이 아니다', () => {
  const { say } = setup();
  for (const t of ['이 글 요약해줘', '회의 요약해줘', '논문 요약 좀']) assert.strictEqual(say(t), null, t);
  for (const t of ['요약', '오늘 요약해줘', '하루 요약 보여줘']) assert.strictEqual(say(t).intent, 'summary', t);
});

test('목록 보기와 번호로 완료', () => {
  const { store, say } = setup();
  say('내일 치과 가기 할 일에 추가해 줘'); say('우유 사기 할 일에 추가해 줘');
  const l = say('할 일 보여 줘');
  assert.ok(/1\. 치과 가기/.test(l.text) && /2\. 우유 사기/.test(l.text), l.text);
  const d = say('1번 끝냈어');
  assert.strictEqual(d.intent, 'todo.done');
  assert.strictEqual(store.listTodos().length, 1);
  assert.strictEqual(store.listTodos({ done: true })[0].title, '치과 가기');
});

test('삭제는 되돌릴 수 있다', () => {
  const { store, say } = setup();
  say('우유 사기 할 일에 추가해 줘');
  assert.strictEqual(say('우유 삭제해 줘').intent, 'todo.remove.ask'); // 4단계: 삭제는 먼저 묻는다
  const r = say('네');
  assert.strictEqual(r.intent, 'todo.remove');
  assert.strictEqual(store.listTodos().length, 0);
  const u = say('방금 거 취소');
  assert.strictEqual(u.intent, 'undo');
  assert.strictEqual(store.listTodos().length, 1);
  say('취소'); // 한 번 더 취소하면 그 전 기록(추가)이 되돌려진다
  assert.strictEqual(store.listTodos().length, 0);
  assert.strictEqual(say('취소').text, '되돌릴 최근 기록이 없습니다.');
});

test('없는 항목은 지어내지 않고 기록에 없다고 말한다', () => {
  const { say } = setup();
  const r = say('치과 삭제해 줘 할 일에서');
  assert.ok(r === null || /못 찾|없/.test(r.text));
  say('우유 사기 할 일에 추가해 줘');
  assert.ok(/못 찾|없/.test(say('7번 끝냈어').text));
});

test('비슷한 항목이 여러 개면 번호를 묻는다', () => {
  const { say } = setup();
  say('치과 예약 할 일에 추가해 줘'); say('치과 약 받기 할 일에 추가해 줘');
  const r = say('치과 완료');
  assert.ok(/여러 개/.test(r.text), r.text);
});

test('메모 저장·검색', () => {
  const { store, say } = setup();
  assert.strictEqual(say('메모: 와이파이 비밀번호는 벽에 붙어 있음').intent, 'memo.add');
  assert.strictEqual(say('주차 위치 B2 구역 메모해 줘').intent, 'memo.add');
  const r = say('메모에서 와이파이 찾아줘');
  assert.ok(/와이파이/.test(r.text));
  assert.ok(/기록에 없/.test(say('메모에서 여권 찾아줘').text));
  assert.strictEqual(store.listMemos().length, 2);
});

test('하루 요약은 기록된 것만', () => {
  const { say } = setup();
  assert.ok(/기록된 할 일이 없/.test(say('오늘 요약').text));
  say('오늘 오후 5시 회의 할 일에 추가해 줘'); say('우유 사기 할 일에 추가해 줘');
  const r = say('오늘 요약해 줘');
  assert.strictEqual(r.intent, 'summary');
  assert.ok(/오늘 할 일 1개/.test(r.text) && /날짜 없는 할 일 1개/.test(r.text), r.text);
});

test('별명·말투 설정', () => {
  const { store, say } = setup();
  assert.strictEqual(say('앞으로 제이라고 불러줘').intent, 'settings.nick');
  assert.strictEqual(store.settings().nickname, '제이');
  say('말투는 사무적으로 해줘');
  assert.strictEqual(store.settings().persona, '사무적');
  assert.ok(/추가했습니다/.test(say('우유 사기 할 일에 추가해 줘').text));
});

test('저장소는 파일에 남고 다시 열어도 같다', () => {
  const { dir, store, say } = setup();
  say('우유 사기 할 일에 추가해 줘');
  const again = Store.create({ dir, now: () => NOW });
  assert.strictEqual(again.listTodos()[0].title, '우유 사기');
  assert.ok(store.file === again.file);
});

test('memory 저장소는 파일을 만들지 않는다(시크릿 대화)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jade-mem-'));
  const store = Store.create({ dir, now: () => NOW, memory: true });
  handle('우유 사기 할 일에 추가해 줘', { store, now: NOW, ctx: {} });
  assert.strictEqual(store.listTodos().length, 1);
  assert.strictEqual(fs.existsSync(path.join(dir, 'jade.json')), false);
});

test('할 일 고치기: 시간·날짜 옮기기, 제목 바꾸기, 되돌리기', () => {
  const { store, say } = setup();
  say('금요일 오후 3시 치과 할 일에 추가해 줘');
  assert.ok(say('치과 4시로 바꿔줘').text.includes('오후 4시')); assert.strictEqual(store.listTodos()[0].time, '16:00');
  assert.ok(say('치과 제목을 병원으로 바꿔줘').text.includes('병원')); assert.strictEqual(store.listTodos()[0].title, '병원');
  say('방금 거 취소'); assert.strictEqual(store.listTodos()[0].title, '치과'); say('방금 거 취소'); assert.strictEqual(store.listTodos()[0].time, '15:00');
  assert.ok(!say('말투를 짧게로 바꿔줘').text.includes('바꿨어요: 치과'));
});

test('할 일 전부 지우기: 개수 알려 주고 확인 뒤에만', () => {
  const { store, say } = setup(); say('치과 할 일에 추가해 줘'); say('우유 사기 할 일에 추가해 줘');
  assert.ok(say('내 할 일 전부 지워줘').text.includes('2개')); assert.strictEqual(store.listTodos().length, 2);
  say('아니요'); assert.strictEqual(store.listTodos().length, 2);
  say('할 일 전부 삭제해줘'); say('네'); assert.strictEqual(store.listTodos().length, 0);
});
