const test = require('node:test');
const assert = require('node:assert');
const { routeRule, keywordRoute } = require('./route');
const { classifyIntent } = require('./intent');

const U = { label: 'unity' }, R = { label: 'unreal' };
const go = (text, folder) => routeRule(text, folder || null, classifyIntent(text) === 'edit').label;
const TO_AMBER = (l) => l === 'chat' || l === 'web';

test('일반·회사·앱 질문은 폴더가 없으면 Amber(chat/web)', () => {
  for (const q of [
    'PolyChrome을 만든 회사는?', '너를 만든 회사는 어디야', '이 앱 누가 만들었어', '졸업작품전을 알아?', 'localhost 와 127.0.0.1 이 뭐가 다른지 쉽게 설명해줘',
    'TCP 와 UDP 의 차이를 비유로 설명해줘', '영어 이메일을 정중하게 다듬어줘', '파이썬으로 폴더 안 사진 파일 이름을 날짜순으로 바꾸는 코드를 짜줘', '인공지능이 학습한다는 게 무슨 뜻이야',
    '오늘 점심 뭐 먹지', '내일 발표 자료의 핵심 흐름을 3장으로 잡아줘', 'git 에서 실수로 올린 커밋을 되돌리는 방법', '정규식 쓰는 법 알려줘', 'CELNUA 가 뭐야',
  ]) assert.ok(TO_AMBER(go(q)), q + ' -> ' + go(q));
});

test('일반 질문은 Unity 폴더 안에서도 Amber (엔진·프로젝트 이야기가 없으면)', () => {
  for (const q of ['PolyChrome을 만든 회사는?', 'TCP 와 UDP 의 차이를 비유로 설명해줘', '영어 이메일을 정중하게 다듬어줘', '졸업작품전을 알아?', '오늘 점심 뭐 먹지']) {
    assert.ok(TO_AMBER(go(q, U)), q + ' -> ' + go(q, U));
  }
});

test('엔진 낱말이 있으면 폴더가 없어도 그 엔진', () => {
  assert.strictEqual(go('Unity 에서 점프할 때 바닥에 닿았는지 확인하는 코드를 알려줘'), 'unity');
  assert.strictEqual(go('유니티 코루틴이 뭐야'), 'unity');
  assert.strictEqual(go('MonoBehaviour 의 Update 와 FixedUpdate 차이'), 'unity');
  assert.strictEqual(go('c# 에서 인터페이스가 뭐야'), 'unity');
  assert.strictEqual(go('Unreal 에서 블루프린트로 문 여는 법'), 'unreal');
  assert.strictEqual(go('UPROPERTY 지정자 알려줘'), 'unreal');
  assert.strictEqual(go('언리얼 나이아가라 이펙트 만드는 순서'), 'unreal');
});

test('두 엔진이 같이 나오면 먼저 말한 쪽', () => {
  assert.strictEqual(go('Unity 와 Unreal 중 뭐가 쉬워?'), 'unity');
  assert.strictEqual(go('언리얼이랑 유니티 차이'), 'unreal');
});

test('엔진 폴더 + 프로젝트 이야기는 그 엔진', () => {
  assert.strictEqual(go('적이 플레이어를 따라오게 해줘', U), 'unity');
  assert.strictEqual(go('이 스크립트 버그 고쳐줘', U), 'unity');
  assert.strictEqual(go('점프가 안 돼', U), 'unity');
  assert.strictEqual(go('충돌 처리가 이상해', R), 'unreal');
  assert.strictEqual(go('이 프로젝트 구조 설명해줘', R), 'unreal');
});

test('엔진 폴더가 아니면 게임 낱말만으로는 엔진으로 가지 않는다', () => {
  assert.ok(TO_AMBER(go('게임에서 적이 플레이어를 따라오게 하는 스크립트를 만들어줘')));
  assert.ok(TO_AMBER(go('2D 게임에서 총알이 화면 밖으로 나가면 사라지게 해줘')));
});

test('웹·문서 낱말은 web(Amber)', () => {
  assert.strictEqual(go('HTML 과 CSS 로 포트폴리오 만들어줘'), 'web');
  assert.strictEqual(go('이 논문 요약해줘'), 'web');
  assert.strictEqual(keywordRoute('안녕'), null);
});

test('앞 대화가 엔진 이야기고 짧은 이어 말이면 같은 엔진, 새 주제면 이어가지 않는다', () => {
  const prev = 'Unity 에서 코루틴을 쓰면 yield return 으로 쉬었다 이어갑니다';
  const r = (t, p) => routeRule(t, null, false, p).label;
  assert.strictEqual(r('그거 좀 더 쉽게 설명해줘', prev), 'unity');
  assert.strictEqual(r('왜 안 돼?', prev), 'unity');
  assert.ok(TO_AMBER(r('오늘 저녁 뭐 먹지', prev)));
  assert.ok(TO_AMBER(r('그거 좀 더 쉽게 설명해줘', '오늘 날씨 얘기를 했어요')));
  assert.ok(TO_AMBER(r('TCP 와 UDP 의 차이를 비유로 설명해주고 그 차이가 왜 생겼는지 역사적인 배경까지 이어서 자세하게 정리해서 알려줘', prev)));
});

test('여러 프로그래밍 언어 질문은 Amber(범용)로 간다', () => {
  for (const q of ['파이썬 리스트 컴프리헨션 쓰는 법', 'Rust 에서 소유권이 뭐야', 'Go 언어 goroutine 과 channel', 'Kotlin coroutine launch 사용법', 'Swift optional unwrap 하는 법', 'SQL JOIN 종류 설명해줘', 'Lua metatable 이 뭐야', 'C++ unique_ptr 와 shared_ptr 차이', 'TypeScript 제네릭 제약 조건', 'Node.js fs.readFile 예제', 'CSS grid 로 3열 만들기', 'Java 의 interface 와 abstract class 차이']) {
    assert.ok(TO_AMBER(go(q)), q + ' -> ' + go(q));
  }
});

test('그림 요청 감지(IMAGE_ASK): 스프라이트·텍스처·아이콘 만들기는 맞고, 유니티 코드 작업은 아니다', () => {
  const { IMAGE_ASK } = require('./route');
  for (const t of ['고양이 그려줘', '풀밭 타일 텍스처 만들어줘', '점프하는 토끼 스프라이트 하나 만들어줘', '아이콘 이미지 좀 만들어줘', '파란 sprite 만들어줘']) assert.ok(IMAGE_ASK.test(t), t);
  for (const t of ['유니티 캐릭터 만들어줘', '이미지를 봐줘', 'HTML로 버튼 만들어줘', '텍스처 적용해줘', '스프라이트 렌더러 색을 바꿔줘', 'Player 스크립트 만들어줘']) assert.ok(!IMAGE_ASK.test(t), t);
});

test('그림 고치기 요청(IMG_EDIT_ASK): 스타일 바꾸기는 맞고 UI·코드 수정은 아니다', () => {
  const { IMG_EDIT_ASK } = require('./route');
  for (const t of ['이 그림을 수채화 스타일로 바꿔줘', '만화 풍으로 변환해줘', '다시 그려줘', '픽셀 아트로 만들어줘']) assert.ok(IMG_EDIT_ASK.test(t), t);
  for (const t of ['이 화면 버튼 색 바꿔줘', '이 UI 코드 고쳐줘', '이 사진이 뭐야', '이 에러 로그 봐줘']) assert.ok(!IMG_EDIT_ASK.test(t), t);
});

test('PROJ_WORDS: 씬/장면에 올리기·배치(오타 포함)', () => {
  const { PROJ_WORDS } = require('./route');
  for (const q of ['씬에 올려줘', '씨에 올려서 확인해줘', '방금 그린 그림 장면에 배치해줘', '그 이미지를 씬에 놓아줘', 'Hierarchy에 추가해줘']) assert.ok(PROJ_WORDS.test(q), q);
  for (const q of ['오늘 날씨 어때', '유튜브에 올려줘']) assert.ok(!PROJ_WORDS.test(q), q);
});
