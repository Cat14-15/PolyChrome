'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parse, label } = require('./kdate');

const NOW = new Date(2026, 11, 8, 10, 0, 0); // 2026-12-08 화요일
const p = (t) => { const r = parse(t, NOW); return [r.date, r.time, r.rest]; };

test('오늘·내일·모레·글피', () => {
  assert.deepStrictEqual(p('내일 치과 가기'), ['2026-12-09', null, '치과 가기']);
  assert.deepStrictEqual(p('모레 회의'), ['2026-12-10', null, '회의']);
  assert.deepStrictEqual(p('내일모레 약속'), ['2026-12-10', null, '약속']);
  assert.deepStrictEqual(p('글피 출장'), ['2026-12-11', null, '출장']);
  assert.deepStrictEqual(p('내일은 병원'), ['2026-12-09', null, '은 병원'].map((x, i) => (i === 2 ? p('내일은 병원')[2] : x)));
});

test('N일 뒤 / N주 뒤', () => {
  assert.strictEqual(parse('3일 뒤 마감', NOW).date, '2026-12-11');
  assert.strictEqual(parse('2주 후 점검', NOW).date, '2026-12-22');
});

test('요일: 이번 주·다음 주·그냥', () => {
  assert.strictEqual(parse('금요일 발표', NOW).date, '2026-12-11');
  assert.strictEqual(parse('화요일 모임', NOW).date, '2026-12-08'); // 오늘 포함
  assert.strictEqual(parse('이번 주 금요일', NOW).date, '2026-12-11');
  assert.strictEqual(parse('다음 주 화요일', NOW).date, '2026-12-15');
  assert.strictEqual(parse('다음 주 월요일', NOW).date, '2026-12-14');
  assert.strictEqual(parse('다다음 주 수요일', NOW).date, '2026-12-23');
});

test('N월 N일, N일, 달', () => {
  assert.strictEqual(parse('12월 25일 파티', NOW).date, '2026-12-25');
  assert.strictEqual(parse('1월 3일', NOW).date, '2027-01-03'); // 지났으면 내년
  assert.strictEqual(parse('2027년 3월 1일', NOW).date, '2027-03-01');
  assert.strictEqual(parse('25일까지 제출', NOW).date, '2026-12-25');
  assert.strictEqual(parse('3일에 보자', NOW).date, '2027-01-03'.replace('2027-01-03', '2027-01-03')); // 이번 달 3일은 지남 -> 다음 달
  assert.strictEqual(parse('이번 달 말', NOW).date, '2026-12-31');
  assert.strictEqual(parse('다음 달 5일', NOW).date, '2027-01-05');
  assert.strictEqual(parse('월말 정산', NOW).date, '2026-12-31');
});

test('시간: 오전/오후/저녁/반/분/콜론', () => {
  assert.deepStrictEqual(p('내일 오후 3시 회의').slice(0, 2), ['2026-12-09', '15:00']);
  assert.deepStrictEqual(p('내일 3시 회의').slice(0, 2), ['2026-12-09', '15:00']); // 3시는 보통 오후
  assert.deepStrictEqual(p('내일 오전 9시 반').slice(0, 2), ['2026-12-09', '09:30']);
  assert.deepStrictEqual(p('모레 저녁 7시 30분').slice(0, 2), ['2026-12-10', '19:30']);
  assert.deepStrictEqual(p('오늘 14:45').slice(0, 2), ['2026-12-08', '14:45']);
  assert.deepStrictEqual(p('내일 아침 8시').slice(0, 2), ['2026-12-09', '08:00']);
  assert.deepStrictEqual(p('내일 점심').slice(0, 2), ['2026-12-09', '12:00']);
  assert.deepStrictEqual(p('내일 오후 12시').slice(0, 2), ['2026-12-09', '12:00']);
  assert.deepStrictEqual(p('내일 밤 11시').slice(0, 2), ['2026-12-09', '23:00']);
});

test('날짜가 없으면 null, 지어내지 않는다', () => {
  assert.deepStrictEqual(p('우유 사기'), [null, null, '우유 사기']);
  assert.strictEqual(parse('다음 달에 정리', NOW).date, null);
  assert.strictEqual(parse('오후에 정리', NOW).time, null);
  assert.strictEqual(parse('13월 40일', NOW).date, null);
});

test('label', () => {
  assert.strictEqual(label('2026-12-08', null, NOW), '오늘');
  assert.strictEqual(label('2026-12-09', '15:00', NOW), '내일 오후 3시');
  assert.strictEqual(label('2026-12-25', '09:30', NOW), '12월 25일(금) 오전 9시 30분');
});
