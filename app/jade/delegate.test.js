'use strict';
const test = require('node:test'); const assert = require('node:assert');
const store = require('./store'); const cmd = require('./commands');
const now = new Date(2026, 11, 8, 10, 0);
const H = (s, ctx, t) => cmd.handle(t, { store: s, now, ctx });

test('삭제는 먼저 묻고, 네 하면 지운다', () => {
  const s = store.create({ dir: '', memory: true }); const ctx = {}; s.addTodo({ title: '우유 사기' });
  assert.strictEqual(H(s, ctx, '우유 삭제').intent, 'todo.remove.ask'); assert.strictEqual(s.listTodos().length, 1);
  assert.match(H(s, ctx, '네').text, /우유 사기/); assert.strictEqual(s.listTodos().length, 0);
});
test('아니요 하면 지우지 않는다', () => {
  const s = store.create({ dir: '', memory: true }); const ctx = {}; s.addTodo({ title: '약' });
  H(s, ctx, '약 삭제'); assert.match(H(s, ctx, '아니요').text, /삭제하지 않았/); assert.strictEqual(s.listTodos().length, 1);
});
test('같은 확인이 3번 쌓이면 묻지 않을까요 제안, 묻지 마 하면 바로', () => {
  const s = store.create({ dir: '', memory: true }); const ctx = {}; let last;
  for (const t of ['a', 'b', 'c']) { s.addTodo({ title: '일 ' + t }); H(s, ctx, '일 ' + t + ' 삭제'); last = H(s, ctx, '네'); }
  assert.match(last.text, /묻지 않고 바로 할까요/);
  assert.match(H(s, ctx, '삭제는 묻지 마').text, /바로 할게요/);
  s.addTodo({ title: '바로' }); assert.strictEqual(H(s, ctx, '바로 삭제').intent, 'todo.remove'); assert.strictEqual(s.listTodos().length, 0);
});
test('되감기 목록과 N번까지 되돌리기', () => {
  const s = store.create({ dir: '', memory: true }); const ctx = {};
  s.addTodo({ title: '하나' }); s.addTodo({ title: '둘' }); s.addTodo({ title: '셋' });
  assert.match(H(s, ctx, '되감기').text, /1\. .*셋/);
  assert.match(H(s, ctx, '2번까지 되돌려').text, /되돌렸어요 \(2개\)/); assert.deepStrictEqual(s.listTodos().map((t) => t.title), ['하나']);
});
