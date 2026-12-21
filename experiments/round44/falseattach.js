'use strict';
// 개발과 상관없는 질문(영어 낱말이 섞인)에 자료가 엉뚱하게 붙는지 센다. node experiments/round44/falseattach.js
const path = require('path'); const { create } = require('../../app/kb/store'); const { expand } = require('../../app/kb/query'); const { buildContext } = require('../../app/kb/attach');
const dir = path.join(process.env.APPDATA, 'Polychrome', 'kb'); const store = create({ dir: path.join(dir, 'packs'), trash: async () => {} });
const Q = ['iPhone 15 배터리 오래 쓰는 법', 'Netflix 에서 볼만한 드라마 추천', 'YouTube 영상 편집 팁', 'Google 지도로 길 찾는 법', 'BTS 노래 추천해줘', 'Instagram 팔로워 늘리는 방법', 'ChatGPT 와 차이가 뭐야', 'MBTI 별 성격 설명', 'KTX 서울 부산 시간표', 'Excel 에서 합계 구하는 법', 'Word 문서 목차 만들기', 'Zoom 회의 배경 바꾸기', 'Wi-Fi 비밀번호 바꾸는 법', 'Windows 11 화면 캡처 단축키', 'PDF 합치는 방법', 'OK 라는 말 어원', 'IQ 높이는 방법', 'Apple 과 Samsung 비교', 'DNA 복제 과정 설명', 'NASA 달 탐사 계획'];
(async () => { let n = 0; for (const q of Q) { const ex = expand(q); const r = buildContext(store, q, { head: 'amber', extra: ex.terms || [] }); if (r.refs.length) { n++; console.log(q, '->', r.refs.map((x) => x.heading).join(' | ')); } } console.log(`엉뚱하게 붙음 ${n}/${Q.length}`); })();
