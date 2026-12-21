'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { describeApproval } = require('./approval');

test('object.set: 사람이 읽는 한 줄, 되돌릴 수 있는 작업은 항상 허용 가능', () => {
  const d = describeApproval({ op: 'object.set', args: { path: 'Player', tag: 'Player' }, reason: '승인 요청 모드' });
  assert.strictEqual(d.title, "Player 오브젝트의 태그를 'Player'(으)로 바꿉니다");
  assert.strictEqual(d.risky, false); assert.strictEqual(d.canAlways, true); assert.strictEqual(d.key, 'object.set');
  assert.match(d.detail, /object\.set/); assert.match(d.detail, /"tag": "Player"/);
  assert.match(d.why, /Ctrl\+Z/);
});

test('object.set: 컴포넌트 필드', () => {
  const d = describeApproval({ op: 'object.set', args: { path: 'Enemy1', component: 'EnemyAI', property: 'attackDamage', value: 10 } });
  assert.match(d.title, /Enemy1 오브젝트의 EnemyAI\.attackDamage 값을 10\(으\)로 바꿉니다/);
});

test('모델이 적은 이유가 있으면 그것을 쓴다', () => {
  assert.strictEqual(describeApproval({ op: 'object.set', args: { path: 'P', tag: 'x' }, why: '태그가 달라서 적이 못 찾음' }).why, '태그가 달라서 적이 못 찾음');
});

test('위험 작업은 risky, 항상 허용 숨김', () => {
  for (const op of ['file.delete', 'settings.set', 'package.install', 'exec.shell', 'something.unknown']) {
    const d = describeApproval({ op, args: { what: 'layer_collision', a: 'A', b: 'B', collide: true } });
    assert.strictEqual(d.risky, true, op); assert.strictEqual(d.canAlways, false, op);
  }
  assert.match(describeApproval({ op: 'settings.set', args: { what: 'layer_collision', a: 'Player', b: 'Pickup', collide: true } }).title, /Player ↔ Pickup.*켭니다/);
});

test('code.apply 와 play.run', () => {
  const c = describeApproval({ op: 'code.apply', files: ['Assets/Scripts/A.cs'] });
  assert.match(c.title, /A\.cs/); assert.strictEqual(c.canAlways, true);
  assert.match(describeApproval({ op: 'play.run', args: { seconds: 3 } }).title, /3초/);
});
