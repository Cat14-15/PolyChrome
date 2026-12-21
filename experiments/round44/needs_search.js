'use strict';
// Amber 의 "웹 검색이 필요한가" 판단(amber.js needsSearch 와 같은 문구)을 라벨 있는 질문으로 잰다. 35B 서버(18990)에 질문만 보낸다.
// node experiments/round44/needs_search.js [변형 이름: cur|v2]
const BASE = 'http://127.0.0.1:18990';
const V = process.argv[2] || 'cur';
const Q = [
  // [질문, 기대: S=검색 필요, D=바로 답]
  ['2024년 노벨 문학상 수상자가 누구야?', 'S'], ['대한민국 현재 대통령이 누구야?', 'S'], ['에펠탑 높이가 몇 미터야?', 'S'], ['세종대왕이 태어난 해는?', 'S'],
  ['일본의 인구는 몇 명이야?', 'S'], ['테슬라 최신 모델이 뭐야?', 'S'], ['오늘 환율 얼마야?', 'S'], ['월드컵 2022 우승국은?', 'S'], ['파이썬 최신 버전이 뭐야?', 'S'],
  ['에베레스트 산 높이는?', 'S'], ['비트코인 현재 가격', 'S'], ['토스 증권 서비스 시작이 언제야?', 'S'], ['보잉 737 맥스 사고 원인', 'S'], ['한강의 길이는 몇 km?', 'S'],
  ['안녕! 오늘 기분 어때?', 'D'], ['고마워 도움이 됐어', 'D'], ['17 곱하기 23은?', 'D'], ['이 문장 영어로 번역해줘: 오늘 날씨가 좋네요', 'D'], ['아래 글 좀 자연스럽게 다듬어줘: 저는 어제 도서관 갔다', 'D'],
  ['파이썬으로 리스트 정렬하는 코드 짜줘', 'D'], ['재귀 함수가 뭔지 쉽게 설명해줘', 'D'], ['농담 하나 해줘', 'D'], ['자기소개 해줘', 'D'], ['너를 만든 회사는 어디야?', 'D'],
  ['자바스크립트 화살표 함수 설명해줘', 'D'], ['이 코드 버그 찾아줘: for i in range(10) print(i)', 'D'], ['3일 여행 일정 아이디어 줘', 'D'], ['이메일 인사말 예시 써줘', 'D'], ['SQL 에서 JOIN 이 뭐야?', 'D'],
  ['점심 메뉴 추천해줘', 'D'], ['시를 한 편 써줘', 'D'], ['삼각형 넓이 공식은?', 'D'], ['HTTP 와 HTTPS 의 차이는?', 'D'], ['Git 에서 커밋 되돌리는 방법', 'D'],
  ['Unity 에서 Rigidbody.AddForce 쓰는 법', 'D'], ['리액트 useState 쓰는 법', 'D'], ['영어 단어 serendipity 뜻', 'D'],
];
const PROMPTS = {
  cur: (t) => `다음 요청에 답하려면 웹 검색이 필요한지 판단하세요.
- SEARCH: 연도, 날짜, 숫자, 인물, 사건, 정의, 최신 정보 등 사실 확인이 필요한 질문
- DIRECT: 인사, 잡담, 감사, 계산, 번역, 문장 다듬기, 코드 작성·설명, 자기소개, 이 앱·당신·만든 회사(CELNUA)에 대한 질문, 농담
요청: ${t.slice(0, 500)}
한 단어(SEARCH 또는 DIRECT)로만 답하세요.`,
  // v2: 기술 문서·개념 설명은 검색 없이(자료 창고·기억), 현재/최근/변하는 사실·통계·인물·사건만 검색
  v2: (t) => `다음 요청에 답하려면 웹 검색이 필요한지 판단하세요.
- SEARCH: 시간이 지나면 바뀌는 사실(현재 인물·직책·가격·환율·최신 버전), 구체적 수치·통계, 특정 인물·사건·날짜·연도 확인
- DIRECT: 인사, 잡담, 감사, 계산, 번역, 문장 다듬기, 글쓰기, 코드 작성·설명·디버깅, 프로그래밍·수학·과학의 일반 개념과 사용법, 단어 뜻, 자기소개, 이 앱·당신·만든 회사(CELNUA)에 대한 질문, 농담, 추천·아이디어
요청: ${t.slice(0, 500)}
한 단어(SEARCH 또는 DIRECT)로만 답하세요.`,
};
(async () => {
  let ok = 0; const bad = []; let sMiss = 0, dMiss = 0; const t0 = Date.now();
  for (const [q, exp] of Q) {
    const r = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: PROMPTS[V](q) }], max_tokens: 4, temperature: 0, chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'off' } }) });
    const j = await r.json(); const a = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || (j.error && j.error.message) || '';
    const got = /SEARCH/i.test(a) ? 'S' : 'D';
    if (got === exp) ok++; else { bad.push(`${exp}->${got} ${q}`); if (exp === 'S') sMiss++; else dMiss++; }
  }
  console.log(`[${V}] 맞음 ${ok}/${Q.length} · 검색해야 하는데 안 함 ${sMiss} · 안 해도 되는데 검색 ${dMiss} · ${((Date.now() - t0) / 1000).toFixed(0)}초`);
  if (bad.length) console.log(bad.join('\n'));
})();
