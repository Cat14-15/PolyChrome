'use strict';
const test = require('node:test'); const assert = require('node:assert');
const store = require('./store'); const cmd = require('./commands');
const mk = () => store.create({ dir: '', memory: true });
const at = new Date(2026, 11, 8, 10, 0);
test('행동 이유: 방금 추가한 할 일의 근거(사용자 말)를 보여 준다', () => {
  const s = mk(); cmd.handle('내일 3시 치과 가야 해', { store: s, now: at });
  const r = cmd.handle('왜 그랬어?', { store: s, now: at }); assert.strictEqual(r.intent, 'why');
  assert.match(r.text, /할 일 추가/); assert.match(r.text, /근거: 사용자 말: "내일 3시 치과 가야 해"/);
});
test('행동 이유: 기록이 없으면 지어내지 않는다', () => {
  assert.match(cmd.handle('근거 보여줘', { store: mk(), now: at }).text, /최근 기록이 없습니다/);
});
test('프라이버시 장부: 저장 개수와 외부 전송 사실', () => {
  const s = mk(); s.addTodo({ title: 'a' }); s.addMemo({ text: 'b' });
  const r = cmd.handle('프라이버시 장부 보여줘', { store: s, now: at }); assert.strictEqual(r.intent, 'privacy');
  assert.match(r.text, /할 일 1개, 메모 1개/); assert.match(r.text, /밖으로 보낸 개인 정보 0건/);
});
test('한 일 기록에는 시각이 붙는다', () => {
  const s = mk(); cmd.handle('우유 사기 할 일에 추가해 줘', { store: s, now: at });
  assert.match(cmd.handle('오늘 한 일 보여줘', { store: s, now: new Date() }).text, /\d\d:\d\d 할 일 추가/);
});
test('기능 이름이 들어 있어도 뜻을 물으면 실행하지 않고 설명한다', () => {
  const s = mk(); const now = new Date(2026, 11, 8, 10, 0);
  for (const q of ['프라이버시 장부가 뭐야?', '하루의 지도가 뭐야', '먼저 챙기기 설명해줘']) { const r = cmd.handle(q, { store: s, now }); assert.strictEqual(r.intent, 'help', q); assert.match(r.text, /기능이에요/); }
  assert.strictEqual(cmd.handle('프라이버시 장부 보여줘', { store: s, now }).intent, 'privacy');
});
