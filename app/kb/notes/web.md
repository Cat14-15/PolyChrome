# 웹 기본 정리: HTML, CSS, JavaScript, TypeScript (직접 작성)

## HTML 뼈대
<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>제목</title><link rel="stylesheet" href="style.css"></head><body>...<script src="app.js" defer></script></body></html>
의미 있는 태그를 쓴다: header, nav, main, section, article, footer, button(클릭 동작은 div 가 아니라 button), a(이동), label 과 input 을 for/id 로 연결, 이미지에는 alt. 목록 ul/ol/li, 표 table/thead/tbody/tr/th/td. form 은 submit 이벤트로 처리하고 event.preventDefault() 로 새로고침을 막는다.

## CSS 핵심
- 박스 모델: content + padding + border + margin. 전체에 * { box-sizing: border-box; } 를 주면 width 계산이 쉽다.
- 선택자 우선순위: 인라인 > #id > .class/[attr]/:pseudo > 태그. 같으면 나중 것이 이긴다. !important 는 최후의 수단.
- Flexbox(한 줄 배치): display:flex; justify-content(주축 정렬); align-items(교차축 정렬); gap; flex-wrap; 자식 flex:1 로 남는 공간 나눔. 가운데 정렬: display:flex; justify-content:center; align-items:center.
- Grid(2차원): display:grid; grid-template-columns: repeat(3, 1fr); gap:16px; 반응형 repeat(auto-fit, minmax(200px, 1fr)).
- 위치: position:relative(기준), absolute(가장 가까운 relative 부모 기준), fixed(화면 기준), sticky(스크롤 따라 붙음). z-index 는 position 이 있어야 의미가 있다.
- 단위: px, rem(루트 글자 크기 기준), em, %, vw/vh, dvh(모바일 주소창 고려).
- 변수: :root { --main: #3366ff; } 사용 var(--main). 반응형: @media (max-width: 600px) { ... }.
- 전환/애니메이션: transition: transform .2s ease; @keyframes 와 animation.
- 흔한 문제: 가운데 정렬이 안 됨(margin:0 auto 는 width 가 있는 block 에만), 이미지 아래 빈틈(img 가 inline 이라 display:block), 긴 글이 넘침(overflow-wrap:anywhere, min-width:0 을 flex 자식에).

## JavaScript 기본
let(바뀜) / const(재할당 불가, 객체 내부는 바뀜), var 는 쓰지 않는다. 자료형: number, string, boolean, null, undefined, object, bigint, symbol. 비교는 === 를 쓴다. falsy: false, 0, "", null, undefined, NaN. 옵셔널 체이닝 a?.b, 널 병합 a ?? 기본값.
함수: function f(a){} / 화살표 (a) => a * 2. 화살표 함수는 자기 this 가 없다. 구조분해 const {x, y} = p, 전개 [...a, ...b], {...o, k: 1}.
배열 메서드: map(변환), filter(거르기), reduce(접기), find, some, every, includes, sort((a,b)=>a-b)(sort 는 원본을 바꾼다), slice(복사)/splice(수정). 객체: Object.keys/values/entries, JSON.stringify/parse.
DOM: document.querySelector('.card'), querySelectorAll, el.addEventListener('click', fn), el.textContent(안전) / innerHTML(사용자 입력을 넣으면 XSS 위험), el.classList.toggle('on'), el.dataset.id, createElement 와 append.
비동기: Promise, async/await. const res = await fetch(url); if (!res.ok) throw new Error(res.status); const data = await res.json(); try/catch 로 오류 처리. Promise.all 로 동시 실행. setTimeout/setInterval, 이벤트 루프는 한 스레드라 긴 반복이 화면을 멈춘다.
모듈: <script type="module">, export / import. 저장: localStorage.setItem(k, JSON.stringify(v)) (문자열만 저장).
흔한 오류: "Cannot read properties of undefined" 는 앞 값이 비어 있음(?. 또는 존재 확인). "x is not a function" 은 이름 오타 또는 undefined. fetch 의 CORS 오류는 서버가 허용 헤더를 안 준 것이고 브라우저 코드로는 못 푼다. 0.1 + 0.2 !== 0.3 (부동소수점).

## TypeScript 기본
JavaScript 에 정적 타입을 더한 것이고 tsc 가 JS 로 바꾼다. 기본형 string, number, boolean, 배열 number[], 튜플 [string, number], 유니온 string | number, 리터럴 'a' | 'b'. 객체 모양은 interface User { id: number; name?: string } 또는 type. 함수 function add(a: number, b: number): number. 제네릭 function first<T>(a: T[]): T | undefined.
tsconfig 의 "strict": true 를 켜면 null 검사가 엄격해진다. any 는 검사를 끄므로 피하고 모르면 unknown 으로 받아 좁힌다(typeof, in, instanceof 로 좁히기). 유틸리티 타입: Partial<T>, Required<T>, Pick<T,K>, Omit<T,K>, Record<K,V>, ReturnType<F>. 타입 단언 as 는 확신할 때만. enum 보다 리터럴 유니온 + as const 를 많이 쓴다.
흔한 오류: "Object is possibly undefined" 는 확인 후 사용(if 또는 ?.). "Type X is not assignable to type Y" 는 모양이 다름, 에러 메시지의 마지막 줄이 실제 차이를 알려 준다. 타입은 실행 중에 사라지므로 JSON 응답은 검증이 따로 필요하다.

## 개발 도구
Node.js 로 실행 node app.js, 패키지 npm install 이름 / package.json 의 scripts 로 npm run dev. 번들러/개발 서버는 Vite 가 흔하다(npm create vite@latest). 브라우저 개발자 도구(F12): Console(오류), Elements(DOM/CSS), Network(요청), Sources(중단점).
