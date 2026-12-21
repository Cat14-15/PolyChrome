'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classifyIntent, isSmallTalk, isStopCommand, answerToClarify } = require('./intent');

const QUESTIONS = [
  '지금 폴더에 어떤게 만들어져있어?', '이 프로젝트에 스크립트가 뭐가 있어?', 'Player 스크립트는 뭘 하는 거야?', '씬에 오브젝트가 몇 개 있어?',
  '코루틴이 뭐야?', 'Rigidbody와 CharacterController 차이 설명해줘', '폴더 구조 알려줘', 'EnemyAI는 어디서 체력을 깎아?', '왜 적이 플레이어를 못 찾는지 설명해줘', 'What is in this folder?',
];
const EDITS = [
  '적이 너무 빨리 공격해서 체력이 바로 0이 돼', '적 공격이 매 프레임 들어가요. 고쳐주세요', 'NullReferenceException이 떠요', 'Player 태그를 Player로 바꿔줘', '체력 회복 아이템을 추가해줘',
  '점프가 안 돼요', '이 버그 수정해줘', '일시정지 메뉴를 만들어줘', 'fix the bug in EnemyAI', '코인을 먹어도 점수가 안 올라요',
];

test('질문 10개는 question', () => { for (const q of QUESTIONS) assert.strictEqual(classifyIntent(q), 'question', q); });
test('수정 요청 10개는 edit', () => { for (const q of EDITS) assert.strictEqual(classifyIntent(q), 'edit', q); });
test('애매하면 ambiguous', () => {
  for (const q of ['', '음', '이거 고쳐줄 수 있어?', '플레이어']) assert.strictEqual(classifyIntent(q), 'ambiguous', q);
});
test('되묻기 답', () => {
  assert.strictEqual(answerToClarify('네 고쳐줘'), 'edit'); assert.strictEqual(answerToClarify('설명만 해줘'), 'question'); assert.strictEqual(answerToClarify('글쎄'), null);
});

test('인사·감사는 되묻지 않고 대화로', () => {
  for (const q of ['안녕', '안녕하세요', '고마워', '하이', 'hello']) assert.strictEqual(classifyIntent(q), 'question', q);
});

test('가벼운 대화는 Prism 이 직접(코드·게임 낱말이 있으면 아님)', () => {
  for (const q of ['안녕?', '반가워 너 이름이 뭐니', '너 뭐 할 수 있어?', '누구야', '고마워']) assert.ok(isSmallTalk(q), q);
  for (const q of ['안녕 플레이어 점프 고쳐줘', '점프가 안돼', '이 코드 설명해줘', '유니티 씬 열어줘']) assert.ok(!isSmallTalk(q), q);
});

test('일 낱말 없는 짧은 말도 Prism, 그만은 멈춤 명령', () => {
  for (const q of ['일단 그만', '응 알겠어']) assert.ok(isSmallTalk(q), q);
  for (const q of ['왜 안 돼?', '프로젝트 구조 알려줘']) assert.ok(!isSmallTalk(q), q);
  for (const q of ['그만', '일단 그만', '멈춰', '됐어요']) assert.ok(isStopCommand(q), q);
  for (const q of ['그만두기 버튼 만들어줘', '안녕']) assert.ok(!isStopCommand(q), q);
});

test('짧은 증상 신고는 가벼운 말이 아니다(검토 지적)', () => {
  for (const q of ['적이 안 죽어', '총알이 안 나가', '소리가 안 나요', '점수가 안 올라가', '문이 안 열려', 'Enemy does not die', '감사 보고서 작성해줘']) assert.ok(!isSmallTalk(q), q);
});

test('짧은 사실 질문은 가벼운 말이 아니다(8자 이하 규칙 오발동 방지)', () => {
  for (const q of ['세종대왕은?', 'HTTP란?', '도르래 뜻', 'git이 뭐야', '오늘 날씨', '삼성전자', 'Rust란', '환율']) assert.ok(!isSmallTalk(q), q);
  for (const q of ['응 알겠어', '일단 그만', '네 계속', '고마워']) assert.ok(isSmallTalk(q), q);
});
