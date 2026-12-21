'use strict';
const test = require('node:test'); const assert = require('node:assert');
const store = require('./store'); const care = require('./care'); const cmd = require('./commands');
const mk = () => store.create({ dir: '', memory: true });
const at = (h, m) => new Date(2026, 11, 8, h, m);
test('곧 시작하는 일을 한 번만 알려 준다', () => {
  const s = mk(); s.addTodo({ title: '치과', date: '2026-12-08', time: '15:00' }); const memo = {};
  const n = care.next(s, at(14, 40), memo); assert.match(n.text, /약 20분/); care.mark(memo, n, at(14, 40));
  assert.strictEqual(care.next(s, at(14, 50), memo), null);
});
test('지난 일은 완료 안내와 함께, 방해 금지에서는 조용', () => {
  const s = mk(); s.addTodo({ title: '회의', date: '2026-12-08', time: '10:00' });
  assert.match(care.next(s, at(10, 20), {}).text, /20분 지났어요/);
  s.setSetting('quiet', '켬'); assert.strictEqual(care.next(s, at(10, 20), {}), null);
});
test('미루면 10분 뒤 다시', () => {
  const s = mk(); s.addTodo({ title: '약', date: '2026-12-08', time: '09:30' }); const memo = {};
  const n = care.next(s, at(9, 20), memo); care.mark(memo, n, at(9, 20), 'snooze');
  assert.strictEqual(care.next(s, at(9, 27), memo), null); assert.ok(care.next(s, at(9, 31), memo));
});
test('하루의 지도와 명령', () => {
  const s = mk(); s.addTodo({ title: '치과', date: '2026-12-08', time: '15:00' }); s.addTodo({ title: '운동', date: '2026-12-08' });
  const r = cmd.handle('오늘 하루의 지도 보여줘', { store: s, now: at(9, 0) }); assert.strictEqual(r.intent, 'daymap'); assert.match(r.text, /15:00\s+치과/); assert.match(r.text, /09:00~15:00/);
  assert.strictEqual(cmd.handle('방해 금지 켜 줘', { store: s, now: at(9, 0) }).intent, 'settings.quiet'); assert.strictEqual(s.settings().quiet, '켬');
  cmd.handle('알림 켜 줘', { store: s, now: at(9, 0) }); assert.notStrictEqual(s.settings().quiet, '켬');
});
