const test = require('node:test');
const assert = require('node:assert');
const { normalize, readInt } = require('./tts');
test('숫자를 한국어로 읽는다', () => {
  assert.strictEqual(readInt('0'), '영'); assert.strictEqual(readInt('10'), '십'); assert.strictEqual(readInt('1010'), '천십');
  assert.strictEqual(readInt('10000'), '만'); assert.strictEqual(readInt('15000'), '만 오천'); assert.strictEqual(readInt('100000000'), '일억');
  assert.strictEqual(normalize('12,000원'), '만 이천원'); assert.strictEqual(normalize('1.5%'), '일 점 오 퍼센트'); assert.strictEqual(normalize('010'), '공 일 공');
});
test('영어를 한글 발음으로: 3D·약어·CamelCase·C#, 사전에 없는 낱말은 그대로', () => {
  assert.strictEqual(normalize('3D 게임과 2D'), '쓰리디 게임과 투디');
  assert.strictEqual(normalize('Vector3, C#, API'), '벡터 쓰리, 씨샵, 에이피아이');
  assert.strictEqual(normalize('OnTriggerEnter 와 GameObject.Find'), '온 트리거 엔터 와 게임 오브젝트 파인드');
  assert.strictEqual(normalize('PlayerController.cs'), '플레이어 컨트롤러 닷 씨에스');
  assert.strictEqual(normalize('Zorblax 3개'), 'Zorblax 삼개');
});
