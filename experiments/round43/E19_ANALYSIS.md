# E19-1·2 분석 (모델 안 씀; 기존 기록·shim만 사용)

## 1. 검사기(shim) 점검
- v3 110과제 전부: 정답 파일 → `pass` 110/110, 버그 상태 → `test_fail` 110/110 (shim 재실행, GenTest 포함). **shim 버그 없음.**
- `h5_fight_sim`의 `initial_broken`("MonoBehaviour/Transform/Mathf 형식을 찾을 수 없음")은 shim 스텁 문제가 아니다. 이 과제의 세 파일(EnemyAI.cs, Cooldown.cs, DamageCalculator.cs)은 `using UnityEngine`이 없는데 **모델이 고친 답에서 스스로 `MonoBehaviour`·`Mathf`를 쓰거나 필드를 지어냈다**(예: `EnemyData.attackInterval` 없음). 즉 후보 코드의 컴파일 오류다. 이름이 `initial_broken`인 이유는 shim이 "GenTest.cs 밖의 오류"를 전부 그렇게 부르기 때문(Program.cs:269). 시험 기록 중 이 판정이 난 시도는 v3 결과 전체에서 약 60건.
- **실제 문제는 피드백 문구:** 모델이 받는 문장이 "errors only outside GenTest.cs: CS…"라서 "내 패치가 컴파일 안 됨"이라는 뜻이 전달되지 않고, 오류 파일·줄도 없다(앞 3개 오류, 파일 이름 없음). → E19-3에서 "Your patched code does not compile: <파일(줄) 코드 메시지>"로 바꿀 것.
- `h3_quest_item_sell`의 `format_fail`("wrong filenames or format")은 모델 쪽: 파서(`set(files)!=set(bug_files)`)가 고칠 파일 3개 중 일부만 돌려주거나 다른 파일을 끼우면 거부한다. 교정 기록 55개 중 3개가 "일부 파일만 반환"(h1_kill_chain, h3_two_quests_stack, h4_save_roundtrip_full: 마지막 답에서 PlayerStats/Inventory 등 한 파일 빠짐), 1개는 JSON 잘림. 파서가 부족한 파일을 원본(버그 상태) 그대로 채워 주는 관대 모드가 가능(옵션으로 제안; 켜면 이전 결과와 비교성이 달라짐).

## 2. 늘 실패하는 6개 (원본·prune35·prune35_imat, 총 5회 × 시도 3회 기록)
공통: 고칠 파일(fix_files = bug_files)은 항상 프롬프트에 들어 있고 `ctx_files`에도 관련 정의(ItemData, WaveManager 등)가 있어 **(a) 파일 부재는 해당 없음**. 각 과제는 서로 다른 파일의 버그 3개이고, 매 시도의 실패 메시지는 **세 시도 모두 같다**(예: door_sell "all keys gone, got 2" ×3) → 모델이 같은 패치를 되풀이한다.
| 과제 | 심어진 버그 3개 (정답 대비 차이) | 실패 메시지 | 분류 |
|---|---|---|---|
| h2_door_sell | Door: `if (open) return true;` 삭제 / Inventory.Remove 루프가 뒤→앞에서 앞→뒤로(앞에서 지우면 인덱스가 밀려 칸을 건너뜀) / Utils.RoundToInt가 Floor(v+0.5)→Ceiling | all keys gone, got 2 | (c) 이해 못함 + (b) 증상만 알려 줌(원인=루프 방향) |
| h2_level_attack | PlayerStats `level++` 위치 / Equipment.AttackBonus가 `bonus` 대신 `value` / DamageCalculator가 `w.damage`로 방어 계산 | attack 10+4+5=19, got 44 ; (고치면) 350 xp gives level 3… | (c) + (b): 3개 중 첫 어긋남만 보임; 다른 두 실행은 시그니처 오해로 컴파일 실패 3회(CS1503) |
| h2_loot_equip | LootTable `Next(total-1)` / Equipment.Get 인덱스 `-1` 누락 / Tooltip이 SellPrice 대신 BuyPrice | attack 10+2+5=17, got 12 | (c)+(b): 지시문 "tooltip shows what a shop would pay"와 인덱스 오프셋은 코드 읽기 필요 |
| h3_levelup_events | RaiseLevelUp이 `level++` 앞(이전 레벨 보고) / XpForLevel `level+1` 곱 / Reset이 LevelUp 핸들러를 안 지움 | 650 xp… gives 3 level-ups, got [2 3] / [1 2] | (c)+(b): 세 버그 중 Reset은 다른 둘을 고쳐야 비로소 드러남 |
| h4_items_db_roundtrip | Serializer가 항목 구분자를 `,`→`;`로 바꿔 필드 구분자와 충돌(읽을 때 첫 항목만) / Register가 덮어쓰기 안 함 / Inventory 빈칸 계산 `!=` | 2 item kinds back, got 1 (+ 한 번 format_fail) | (b): 증상만 있음, 원인은 직렬화 형식 대칭성 |
| h5_alive_budget | Spawner가 `Min(…, maxAlive-alive)` 제거 / Health `hp<=0`→`<0` | spawn sequence should be 3,5,7,6,4, got 3,2,2,2,1 (또는 3,5,6,6,5) | (c): 요구 문장은 명확, 한도 계산을 못 짬 |
**(d) 과제·테스트 자체 문제는 확인 못 함**(정답은 모두 통과, 요구 문장과 테스트 기대값이 일치). 과제는 "버그 3개 동시"라 한 번에 하나씩만 보이는 실패 메시지와 맞물려 어렵다.
**제안(E19-3·4로 연결):** ① 같은 실패가 반복되면 재시도 프롬프트에 "이전 답과 같은 실패가 났으니 다른 부분을 고쳐라, 아직 고치지 않은 파일은 어느 것인지 점검하라" 추가(정답 누설 없음). ② 컴파일 오류는 파일·줄을 붙여 "패치 컴파일 실패"로 표기. ③ 후보 k개 샘플링은 "같은 답 반복"을 깨는 데 직접 효과 예상.

## E19-3·4 시험 결과 (prune35, 20과제 = 흔들리는 14 + 항상 실패 6, rep0 1회, 정상 모드 np2)
| 설정 | 첫시도 | 루프 해결 | 총 생성 횟수 | 벽시계 |
|---|---|---|---|---|
| base (기존 방식) | 2/20 | 9/20 | 52 | 2052 s |
| fb (자세한 피드백: 컴파일 실패 표기+파일·줄, 변경 안 된 파일 지적, 같은 실패 반복 경고) | 1/20 | 10/20 | 52 | 2178 s |
| fbk3 (fb + 시도마다 후보 3개, 검사기로 선택) | 4/20 | 12/20 | 118 | 3981 s |
미리 정한 기준(루프 +3과제 이상 = 12/20 → 13/20 이상)에 못 미쳐 sub55 확장은 하지 않는다. fb +1, fbk3 +3과제(오차 범위 안; 20과제 1회). fbk3는 생성 2.3배·시간 1.9배를 쓰고도 +3 → 효율은 낮다. 이 20과제는 선택된(흔들리는·항상 실패) 집합이라 전체 성적으로 일반화하지 말 것. 1회 첫 시도 수치(2/20 등)는 이 집합이 원래 어려운 것들이라 낮다. 팰월드 공존 시도 1회(16:21)와 감시 종료 1회(17:06)가 있었으나 최종 3단계는 방해 없이 완주했다.
