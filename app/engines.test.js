'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ENGINES, pickEngine, engineSettings } = require('./engines');

const A = { id: 'a', validated: true, file: 'a.gguf', server: 'a.exe', args: ['-t', '8'] };
const B = { id: 'b', validated: true, file: 'b.gguf', args: [] };
const N = { id: 'new', validated: false, file: 'n.gguf', chatTemplate: 'n.jinja', mmproj: 'n.mm', args: ['-cmoe'] };
const engines = [N, A, B];
const has = (...f) => (p) => f.includes(p);

test('검증 안 된 엔진은 파일이 있어도 자동으로 고르지 않는다', () => {
  assert.equal(pickEngine({ want: '', engines, exists: () => true }).engine.id, 'a');
});
test('직접 고르면 검증 전 엔진도 쓴다', () => {
  assert.equal(pickEngine({ want: 'new', engines, exists: () => true }).engine.id, 'new');
});
test('고른 엔진을 못 쓰면 기본으로 돌아가고 이유를 남긴다', () => {
  for (const r of [pickEngine({ want: 'new', engines, exists: has('n.gguf', 'a.gguf', 'a.exe') }), pickEngine({ want: 'zzz', engines, exists: () => true })]) {
    assert.equal(r.engine.id, 'a'); assert.ok(r.note);
  }
});
test('실행기가 없으면 다음 엔진, 아무것도 없으면 마지막 검증 엔진', () => {
  assert.equal(pickEngine({ want: '', engines, exists: has('a.gguf', 'b.gguf') }).engine.id, 'b');
  assert.equal(pickEngine({ want: '', engines, exists: () => false }).engine.id, 'b');
});
test('설정 변환: 그림 부품과 템플릿을 붙이고 원본 args 는 바꾸지 않는다', () => {
  const s = engineSettings(N, () => true);
  assert.deepEqual(s.extraArgs, ['-cmoe', '--mmproj', 'n.mm', '--no-mmproj-offload', '--jinja', '--chat-template-file', 'n.jinja']);
  assert.equal(s.vision, true);
  assert.equal(engineSettings(N, () => false).vision, false);
  assert.deepEqual(N.args, ['-cmoe']);
});
test('등록된 엔진 id 는 겹치지 않는다', () => {
  assert.equal(new Set(ENGINES.map((e) => e.id)).size, ENGINES.length);
});
