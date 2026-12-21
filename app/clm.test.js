'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareContext } = require('./clm');

const count = async (messages) => messages.reduce((n, m) => n + m.content.length + 4, 0);
const options = { limit: 270, reserve: 30, margin: 10 };
test('short history is kept exactly and is not mutated', async () => {
  const messages = [{role:'system',content:'S'}, {role:'user',content:'첫 요청'}, {role:'assistant',content:'답변'}, {role:'user',content:'현재 요청'}];
  const before = JSON.stringify(messages);
  const result = await prepareContext(messages, count, options);
  assert.equal(result.omitted, 0); assert.equal(JSON.stringify(messages), before);
  assert.deepEqual(result.messages, messages);
});
test('long history preserves first and latest requests and marks omitted context', async () => {
  const messages = [{role:'system',content:'규칙'}, {role:'user',content:'반드시 지켜야 할 첫 요청'}];
  for (let i=0; i<8; i++) messages.push({role:'assistant',content:'예전 답변 '.repeat(10)}, {role:'user',content:`예전 요청 ${i} `+'내용 '.repeat(10)});
  messages.push({role:'assistant',content:'최근 답'}, {role:'user',content:'현재 요청'});
  const before = JSON.stringify(messages);
  const result = await prepareContext(messages, count, options);
  assert.ok(result.omitted > 0); assert.ok(result.promptTokens <= options.limit-options.reserve-options.margin);
  assert.equal(result.messages[1].content, messages[1].content); assert.equal(result.messages.at(-1).content, '현재 요청');
  assert.match(result.messages[0].content, /생략/); assert.equal(JSON.stringify(messages), before);
});
test('fails closed if required requests or token measurement cannot fit', async () => {
  const messages = [{role:'system',content:'S'}, {role:'user',content:'중요 '.repeat(200)}, {role:'user',content:'끝'}];
  await assert.rejects(prepareContext(messages, count, options), /한도/);
  await assert.rejects(prepareContext(messages, async () => NaN, options), /토큰/);
});
test('reuses relevant older user text verbatim when there is room', async () => {
  const messages = [
    {role:'system',content:'S'}, {role:'user',content:'원래 목표'},
    {role:'assistant',content:'오래된 답 '.repeat(50)}, {role:'user',content:'DragonGate 클래스는 공개 API를 유지해 주세요.'},
    {role:'assistant',content:'다른 긴 답 '.repeat(60)}, {role:'user',content:'마지막에 DragonGate를 수정하세요.'},
  ];
  const result = await prepareContext(messages, count, {limit:220,reserve:20,margin:10});
  assert.ok(result.omitted > 0);
  assert.ok(result.messages.some((m) => m.content === messages[3].content));
});
