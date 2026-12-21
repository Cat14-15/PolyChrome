'use strict';
// 요청 의도 판별(순수 함수, intent.test.js): 질문/설명이면 'question'(답변 모드: 파일을 쓰지 않음),
// 고쳐 달라는 요청이면 'edit'(에이전트 수정 모드), 어느 쪽인지 알 수 없으면 'ambiguous'(되묻기).
// 어떤 권한 모드에서도 'question' 에는 파일을 쓰지 않는다(호출 쪽이 보장).

// 명령형 수정 동사: 이것이 있으면 수정 요청. ("만들어져있어"의 "만들어"는 포함하지 않도록 명령형 어미만 인정)
const EDIT_VERB = /(고쳐|고치자|고쳐줘|수정\s*(해|좀|부탁)|수정해|바꿔|바꿔줘|바꾸자|변경해|추가해|추가\s*좀|구현해|넣어\s*(줘|주세요|봐|라)|넣어줘|붙여\s*줘|붙여줘|생성해|만들어\s*(줘|주세요|봐|라|달라)|만들어줘|작성해|해결해|리팩터|리팩토링\s*해|지워|삭제해|\bfix\b|\bimplement\b|\brefactor\b|\bmodify\b|\bcreate (a|an|the)\b|\badd (a|an|the)\b|\bchange (it|this|the)\b|\bwrite (a|an|the)\b)/i;
// 증상 설명(고쳐 달라는 뜻): "안 돼요", "버그", "오류가 나요", "너무 빨리 …돼", "않아요"
const SYMPTOM = /(exception|nullreference|CS\d{4}|안\s*(돼|되|나|움직|줄|올|보|먹|죽|맞)|않(아|는|네|음)|못\s*(해|하|움직|먹)|버그|오류|에러|예외|이상(해|하)|문제가|멈춰|튕겨|너무\s*\S+\s*(돼|되|해)|바로\s*0|\bbug\b|\berror\b|\bbroken\b|\bcrash|doesn'?t work|not working)/i;
// 질문/설명/목록 요청
const QUESTION = /(뭐|뭘|무엇|무슨|어떤|어떻게|어디|어느|언제|누가|왜|몇|있어\??|있나|있니|있는지|인지\b|알려\s*줘|알려줘|설명|보여\s*줘|보여줘|목록|구조|차이|뭐야|뭔가요|\?\s*$|\bwhat\b|\bwhich\b|\bwhere\b|\bwhy\b|\bhow\b|\bexplain\b|\bshow\b|\blist\b|\bdifference\b)/i;

function classifyIntent(text) {
  const t = String(text || '').trim();
  if (!t) return 'ambiguous';
  const edit = EDIT_VERB.test(t), symptom = SYMPTOM.test(t), question = QUESTION.test(t);
  if (edit && question && /(수 있|할까|해도|될까|\?\s*$)/.test(t) && !/(고쳐|수정해|바꿔)\s*(줘|주세요|라)/.test(t)) return 'ambiguous'; // "고쳐줄 수 있어?" 류
  if (edit) return 'edit';
  if (question && !symptom) return 'question';
  if (question && symptom) return /(왜|이유|원인|어떻게)/.test(t) ? 'question' : 'edit';
  if (symptom) return 'edit';
  // 12-06 인사·짧은 잡담("안녕", "고마워")은 고칠 일이 아니라 대화다. 되묻지 않고 답한다.
  if (/^(안녕|하이|헬로|hib|hello|hey|ㅎㅇ|반가|고마|감사|땡큐|thanks|좋은\s*(아침|밤|저녁)|잘\s*(자|있|지내)|수고)/i.test(t)) return 'question';
  return 'ambiguous';
}

// 새 기능 만들기 요청(버그 증상이 아니고 생성 동사가 있음): 'edit' 의 하위 종류. 기능 모드(계획 카드 → 새 파일 생성 → 컴파일 → 플레이 확인)로 보낸다.
const FEATURE_VERB = /(만들어\s*(줘|주세요|봐|라|달라)|만들어줘|넣어\s*(줘|주세요|봐|라)|넣어줘|추가해|추가\s*좀|추가\s*(해\s*)?(줘|주세요)|구현해|생성해|붙여\s*줘|붙여줘|\badd (a|an|the)\b|\bcreate (a|an|the)\b|\bimplement\b|\bmake (a|an|the)\b)/i;
function isFeatureRequest(text) {
  const t = String(text || '').trim();
  return !!t && FEATURE_VERB.test(t) && !SYMPTOM.test(t) && classifyIntent(t) === 'edit';
}

const CLARIFY = '고칠까요, 설명만 할까요?';
// 되묻기 뒤의 짧은 답: 'edit' | 'question' | null
function answerToClarify(text) {
  const t = String(text || '').trim();
  if (/^(네|응|어|ㅇㅇ|예|그래|고쳐|고쳐줘|수정|수정해|해줘|고쳐 ?주세요)\b/.test(t) || /(고쳐|수정)/.test(t)) return 'edit';
  if (/(설명|아니|말만|알려)/.test(t)) return 'question';
  return null;
}

// 12-07 가벼운 대화(인사·이름·자기소개·고마움 등)인지. 코드/게임 낱말이 있으면 아니다. Prism 이 직접 답하고 Cyan 으로 보내지 않는다.
const TALK = /^(안녕|하이|헬로|hib|hello|hey|ㅎㅇ|반가|고마|감사|땡큐|thanks|좋은\s*(아침|밤|저녁)|잘\s*(자|있|지내)|수고|굿모닝|굿나잇)|(이름이?\s*(뭐|머)|(넌|너는?|당신은?|너희는?|네가)\s*누구(야|니|세요|예요)?|넌\s*뭐|너는\s*뭐|자기\s*소개|뭘?\s*할\s*수\s*있|뭐\s*할\s*줄|기분\s*(어때|좋)|심심|잘\s*지냈|오랜만)/i;
const WORK = /(유니티|unity|언리얼|unreal|코드|스크립트|버그|오류|에러|씬|scene|게임|프리팹|prefab|컴포넌트|함수|클래스|변수|\.cs\b|\.cpp\b|c#|c\+\+|고쳐|수정|만들어|추가해|바꿔|플레이어|점프|체력|콜라이더|프로젝트|폴더|파일|구조|빌드|실행|작동|동작|안\s*(돼|되|됨|나와|움직)|느려|크래시|튕|몬스터|코인|아이템|ui\b|hud|카메라|애니메이션|물리|충돌|블루프린트|blueprint|에셋|asset|셰이더|shader|머티리얼|material|레벨)/i;
// 12-08 짧은 말은 '맞장구·진행 말'일 때만 잡담이다. 이전에는 8자 이하면 무조건 잡담이라 '세종대왕은?', 'HTTP란?', 'git이 뭐야', '오늘 날씨' 도 자료·웹 검색 없이 답했다.
const ACK = /^(응|네|넵|넹|예|아|어|음|흠|오|와|헐|ㅇㅋ|ㅇㅇ|ㅋ+|ㅎ+|오케이|ok|okay|좋아|좋네|그래|그렇구나|맞아|아니|아냐|알겠|알았|이해|계속|그만|일단|잠깐|다시|괜찮|미안|죄송|굿|ㄱㅅ)/i;
const LOOKUP = /(\?|뭐|뭔|뜻|란$|이란|누구|어디|언제|왜|어떻게|알려|날씨|환율|가격|주가|검색)/;
function isSmallTalk(text) {
  const t = String(text || '').trim();
  if (!t || WORK.test(t) || /[{}();=<>`]/.test(t)) return false;
  if (EDIT_VERB.test(t) || SYMPTOM.test(t) || classifyIntent(t) === 'edit') return false; // "적이 안 죽어" 같은 증상은 일이다
  if (/(안\s*\S|않|못\s*\S|이상해|문제|왜)/.test(t) && !TALK.test(t)) return false;
  return (t.length <= 60 && TALK.test(t)) || /^누구(야|니|세요|예요)?[?!\s]*$/.test(t) || (t.length <= 8 && ACK.test(t) && !LOOKUP.test(t)); // 인사·자기소개, 또는 일 낱말이 없는 아주 짧은 말("일단 그만", "응 알겠어")
}
// 12-07 음성 대화에서 말하는 중단 명령(보내지 않고 그 자리에서 멈춘다)
const STOP = /^(일단\s*|잠깐\s*|아\s*)?(그만|멈춰|멈춰\s*봐|스톱|stop|됐어|됐다|조용|그만해|그만\s*말해|취소)[\s.!~요]*$/i;
function isStopCommand(text) { return STOP.test(String(text || '').trim()); }

module.exports = { isFeatureRequest, classifyIntent, answerToClarify, isSmallTalk, isStopCommand, CLARIFY };
