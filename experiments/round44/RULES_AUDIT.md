# 낱말 규칙으로 의도를 정하는 곳 전수 조사 (12-14)

원칙(12-13 기록): 의도 판단은 낱말 규칙이 아니라 모델 이해로. 꼭 필요한 안전 규칙만 고정.

## A. 만들기 도구(노래/효과음/문서/도표/3D/그림/영상) 앞단  — main.js 1440~1520, route.js 48~54
막는 규칙(오작동 위험 큼):
- 폴더가 연결된 대화면 대부분 도구 건너뜀 (노래/효과음만 12-14 고침)
- 끝이 물음표면 건너뜀 / 글자 수 160·200·300자 넘으면 건너뜀
- "코드, 스크립트, 유니티, 언리얼, c#, react" 낱말이 있으면 건너뜀
- MODEL3D_ASK, DESIGN_ASK 낱말 패턴으로 3D·디자인 시안 먼저 가로챔
- IMAGE_ASK / IMG_EDIT_ASK / IMG_EDIT_LOOSE / IMG_EDIT_NOT: 그림 만들기·고치기를 낱말 목록으로 판단
- VIDEO_EDIT_ASK / VIDEO_EDIT_NOT: 영상 편집을 낱말로 판단(설명·요약·알려 있으면 제외)
- SCREEN_Q: "화면 봐줘" 문장 틀 맞아야만 화면 캡처
- 후속 수정("~빼줘")은 이미 모델 판단(judgeFollowUp)이나, 앞단 조건(물음표·길이·폴더)이 같이 막음

## B. 헤드 고르기 — route.js
- UNITY / UNREAL / WEB / PROJ_WORDS / FOLLOW / isFollowUp(50자 이하)
- 12-07 에 0.8B 분류기가 나빠서 규칙으로 바꾼 것. 지금은 전 헤드가 35B 라 모델 판단을 쓸 수 있음.

## C. 고치기 vs 질문 vs 잡담 — intent.js
- EDIT_VERB, SYMPTOM, QUESTION, FEATURE_VERB, TALK, WORK, ACK, LOOKUP
- answerToClarify: "고쳐/수정" 있으면 edit, "설명/아니/알려" 있으면 question (한 낱말로 갈림)

## D. 기타
- amber.js FRESH: 오늘/지금/가격/뉴스 낱말이 있어야 웹 검색 (최신 정보 필요 여부를 낱말로)
- main.js FMT_ASK(말투·형식 요구), kbCovers 최신 낱말 제외
- jade/commands.js, gcmds.js, mood.js, people.js, work.js: 비서 음성·문장 명령 규칙 (일부는 12-09 에 모델 보조 추가됨)

## 그대로 둘 것(안전·필수)
- STOP 낱말(그만/멈춰/취소), 승인 카드, 위험 낱말 차단(BLENDER_BAD 등), 이모지 제거, 폴더 접근 한도, 파일 경로 검사

## 제안 (단계별, 각 단계마다 시험 세트로 전후 비교)
1. 만들기 도구 앞단: 물음표·길이·코드낱말·폴더 차단을 없애고, 한 번의 모델 판단(최근 대화 3~4줄 포함)이
   CHAT/CODE/MUSIC/SFX/DOC/DIAGRAM/MODEL3D/DESIGN/LOGO/IMAGE/VIDEO_EDIT/SCREEN 중 고르게 함.
   인사·STOP·확인("응") 같이 뻔한 것만 규칙으로 즉시 처리해 속도 유지.
2. 헤드 고르기(route.js): 엔진 낱말이 분명하면 그대로, 애매하면 모델 판단.
3. intent.js 와 FRESH: 모델 판단 + 낱말은 힌트로만.
주의: route.test.js·intent.test.js·벤치마크가 이 규칙에 맞춰 튜닝돼 있어 바꾸면 점수가 흔들릴 수 있음 → 단계마다 재측정.
