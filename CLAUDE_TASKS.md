# Claude 현재 작업 · Genesis 130-A~E

루트 C:/Users/user/Desktop/Data/Project/PolyChrome. AGENTS.md 준수. 아래 A부터 E까지 순서대로 구현·측정한다. 이전 126~130은 완료했으므로 다시 실행할 필요 없다.

**Claude 전용** experiments/genesis/perception/stream/ 안에만 작성한다. Node 내장 모듈과 CommonJS 사용. 기존 policy.cjs는 비교용으로 읽기만 한다. 설치·외부 전송·실제 화면 수집·서브에이전트 금지.

**Codex 담당** 연속 캡처, 타일 추출, 비동기 처리, 예측 영역 선행 계산, 앱 연결, 실제 반응 시간 측정. Claude는 합성 시퀀스로 즉시 진행한다.

1. **130-A** 정지·잡음·스크롤·희미한 알림·이동·가림 장면 생성기와 정답을 만든다. 학습·검증·최종 평가의 시드와 장면 구성을 먼저 분리한다.
2. **130-B** 영역을 시간순으로 추적해 ID·위치·속도를 유지한다. 이동과 가림 후 ID가 바뀐 횟수를 기록한다.
3. **130-C** 변화량·주변 타일·지속 시간을 이용하는 소형 분류기를 학습한다. 기존 규칙 대비 미탐·오탐을 각각 비교하고 가중치와 재학습 명령을 남긴다.
4. **130-D** 100ms 뒤 위치와 신뢰도를 예측한다. 정지 가정과 비교하고 급정지·방향 전환 시 예측을 취소하거나 교정한다. 실제 입력 동작은 실행하지 않는다.
5. **130-E** 미사용 시퀀스에서 두 경로의 오류율·위치 오차·처리 지연 중앙값과 p95를 측정한다. 품질 하락 시 기존 경로 유지를 권고한다.

**연결 계약** stream/index.cjs에서 createTracker()를 내보낸다. 반환 객체는 동기 update({t,width,height,tiles})와 reset()을 제공한다. t는 단조 증가 ms, tiles는 기존 {x,y,w,h,delta} 배열이며 delta는 0~1이다. update 결과는 {changed,tracks,predictions}다. tracks 항목은 {id,x,y,w,h}, predictions 항목은 {id,x,y,w,h,confidence}이며 좌표는 픽셀, confidence는 0~1이다. 미래 프레임·정답은 추론에 사용하지 않는다.

단계별 테스트 후 stream/RESULTS.md에 실행 명령, 실제 수치와 분모, 실패 사례, 채택 의견만 간단히 남긴다. 알고리즘 처리 시간과 앱 전체 반응 시간을 구분한다. 완료하면 한국어로 짧게 보고한다.

---

## 이전 작업 기록 · Genesis 126~130 완료

루트 C:/Users/user/Desktop/Data/Project/PolyChrome. AGENTS.md 준수. 지금 126부터 순서대로 직접 구현하고 테스트한다. Codex 작업을 기다릴 필요 없이 합성 입력을 사용한다.

## 작업 경계

- Claude는 experiments/genesis/perception/ 아래 policy.cjs, policy.test.cjs, CLAUDE_RESULTS.md 세 파일만 생성·수정한다. 기존 파일이 있으면 변경 사항을 보존한다.
- Codex는 실제 캡처·프레임 추출·모델 연결·성능 측정·앱 통합과 WORK_STATE.md를 담당한다. 공용 파일은 읽기 전용이다.
- 필요할 때만 docs/POLYCHROME_ROADMAP.md의 126~130, app/screenrec.js의 shot, app/renderer/app.js의 videoFrames, app/screenAgent.js의 run을 rg로 확인한다.
- Node 내장 모듈과 CommonJS만 사용한다. 설치·업로드·외부 API·원본 프로젝트 변경·서브에이전트·실제 화면 수집 금지.

## 순서와 함수 계약

policy.cjs에서 아래 네 순수 함수를 내보낸다. 입력 변경 금지. 시간은 밀리초, 사각형은 원본 픽셀 기준. 같은 입력은 같은 결과를 내야 한다.

1. **126 변화 판정** — detectChange(tiles, options = {}) → {changed, score, indices}. tiles는 {x,y,w,h,delta} 배열. delta는 Codex가 계산한 0~1 평균 색 차이. indices는 채택한 원본 타일 인덱스, score는 0~1. 미세 잡음 억제와 작은 고대비 변화 보존을 함께 시험한다. 임계값과 한계를 기록한다.
2. **127 영역 선택** — selectRegions(tiles, indices, {width,height,maxRegions}) → {x,y,w,h,score} 배열. 인접 변화 병합, 화면 경계 자르기, 중요도순 정렬, 개수 제한. 모서리·떨어진 영역·작은 팝업 시험.
3. **128 핵심 프레임** — selectFrames(frames, limit) → 원본 인덱스 배열. frames는 시간순 {t,score,signature} 배열. signature는 동일 길이의 0~1 밝기 숫자 배열. 중복 억제, 급변·짧은 장면 보존, 시간순 반환. 빈 입력·정지 영상·limit 0/1 시험.
4. **129 시간 정렬** — alignEvidence(frames, captions, speech, toleranceMs) → 프레임별 {t,captionIndices,speechIndices} 배열. frames는 선택된 {t} 배열, 나머지 두 입력은 {start,end,text} 배열. 원본 인덱스 유지. 구간 경계·중첩·누락·허용 오차 밖을 시험한다. 없는 근거를 생성하지 않는다.
5. **130 독립 검증** — 앞 단계에서 튜닝에 쓰지 않은 합성 사례로 오탐·미탐, 핵심 장면 누락, 시간 연결 오류를 분모와 함께 보고한다. 실패도 보존한다. 실제 앱 성능과 구분한다.

각 단계 후 node --test experiments/genesis/perception/policy.test.cjs 실행. CLAUDE_RESULTS.md에 단계별 통과 수, 실패 예시, 기본값, 한계, Codex 연결 시 주의점만 짧게 기록한다. 계약을 임의로 바꾸지 않는다. 마지막에 한국어로 수정 파일과 검증 결과만 보고한다.
