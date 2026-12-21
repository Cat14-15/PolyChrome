'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { extractTexts, parseLayout, fallbackLayout } = require('./imgtext');
test('TEXT 줄 뽑기', () => {
  const r = extractTexts('PROMPT: a\nSAY: 네\nTRANSPARENT: no\nTEXT: "여름 세일"\nTEXT: 50% OFF\nTEXT: 없음');
  assert.deepStrictEqual(r.texts, ['여름 세일', '50% OFF']);
  assert.ok(!/TEXT:/.test(r.rest) && /TRANSPARENT: no/.test(r.rest));
});
test('자리 검증: 정상', () => {
  const r = parseLayout('```json\n{"items":[{"text":"A","x1":100,"y1":50,"x2":900,"y2":200,"color":"#112233","align":"left","weight":700}]}\n```', ['A']);
  assert.strictEqual(r.used, 'model'); assert.strictEqual(r.items[0].align, 'left');
});
test('자리 검증: 깨지면 기본 자리, 문구는 요청한 것만', () => {
  for (const raw of ['', 'x', '{"items":[{"text":"A","x1":5,"y1":5,"x2":6,"y2":6}]}']) {
    const r = parseLayout(raw, ['A', 'B']); assert.strictEqual(r.used, 'fallback'); assert.deepStrictEqual(r.items.map((i) => i.text), ['A', 'B']);
  }
  assert.strictEqual(fallbackLayout(['A']).length, 1);
});
