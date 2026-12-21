# 루프 버전 (run_nightN 폴더 = vN). 결과 JSON 의 loopHash 는 v3 부터 기록(v1·v2 는 폴더로 구분).
- v1 (run_night1): 도구 루프 초판. bug1~3 해결. 종료는 모델의 final 에만 의존.
- v2 (run_night2): 수정 뒤 같은 play.run 관찰이 반복되면 루프가 자동 final, 같은 호출·실패한 호출 반복 거절, 오류 시 "반복하지 마라" 안내.
- v3 (run_night3~): 프롬프트에 "먼저 코드를 읽고 원인이 보이면 바로 수정", 3턴 연속 진전이 없으면 수정 재촉. (v2 에서 health_isdead 가 조사만 반복하다 실패한 것에 대한 대응)
집계: `PYTHONIOENCODING=utf8 python analyze.py` (버전별 통과율·평균 스텝, 시나리오별 이력, "재시도 통과" 표시).

- night3 = v3 (해시 6c3814c930). 이후 toolloop/service 에 대화 기록(msgs 반환)만 추가 -> 해시 27ebdbe45d, 동작은 v3 와 같음(night4 시작 시점, 2세대 시나리오 50개).
- v4 (해시 b0670e5cfe, night5~): 응답 파서 관대화(도구이름만/설명 속 중괄호 허용), 무변경 패치 피드백, TOOL_INSTR 에 m_Enabled/참조/프리팹 경로 안내, 브리지 object.set 확장(참조 값·enum·프리팹 에셋 경로, object.inspect 프리팹). night4(v3 동작, 2세대 앞 10건)에서 확인된 약점: ①도구이름만 쓴 응답이 invalid ②빈 참조/비활성 컴포넌트/프리팹 값을 object.set 으로 못 고침 ③무변경 패치 반복.

- v4 변형(해시 0760ba46eb, 39158a382e): v4 와 같은 루프에 앱 쪽 수정(Editor 범위 가드, why 전달, 정책)만 추가. held-out 15개(run_g3_keep35_v4*)가 이 해시.
- v5 (해시 34a4def021, 앱이 쓰는 루프 toolloop_v5.js): (a) 조사 예산(4회 재촉, 5회 이후 조사 도구 차단), (b) 수정 뒤 play.run 없이 final 하면 보류, 기능 모드(plan 카드·NEWFILE·회귀 가드·boot-nag), 에셋 값(object.inspect/set 이 .asset 지원)·프로젝트 설정(settings.get/set) 도구, 프롬프트에 에셋 목록.
  - 비교(1회씩, 시드 8001/7001): v4 미해결 2세대 5개 5/5 통과(v4 는 최대 2회 시도에도 0/5), held-out 비에셋 실패 3개 2/3 통과(v4 0/3), 에셋 2개 2/2(도구 설계 후라 순수 held-out 아님). layer_matrix_row 는 앱 E2E 로 통과(승인 카드 경유).
  - 주의: 비교 대상이 v4 가 못 푼 시나리오라 선택 편향(평균 회귀)이 있고, 같은 시나리오를 도구가 없던 v4 와 도구가 있는 v5 로 비교했으므로 개선이 루프 규칙 때문인지 새 도구(object.set 에셋·settings) 때문인지는 분리하지 못했다. 이미 풀리던 시나리오의 회귀 여부는 이번에 다시 재지 않았다.
