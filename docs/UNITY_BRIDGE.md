# Unity 연결 통로 설계 (3단계, 12-03 초안)

## 목표
에이전트가 Unity 에디터 안을 보고, 코드를 바꾸고, 플레이 모드로 실행해서 결과를 확인한다.
완전 오프라인이고 로컬 루프백(127.0.0.1)만 쓴다.

## 구조
```
PolyChrome 앱(에이전트 루프)
   │  HTTP JSON, 127.0.0.1:7777 (토큰 헤더)
   ▼
Unity 에디터 패키지 "com.polychrome.bridge" (Editor 전용 C#)
   └─ 메인 스레드 큐(EditorApplication.update)에서 Unity API 실행
```
- 패키지는 시연 프로젝트의 Packages/에만 넣는다. 사용자 프로젝트는 건드리지 않는다.
- 사용자가 쓰는 다른 MCP 도구(Dalmaru)와 포트·이름이 겹치지 않게 한다.
- 에디터가 없을 때 쓸 수 있도록 같은 기능을 배치 모드로도 실행한다(`Unity.exe -batchmode -projectPath ... -executeMethod Polychrome.Bridge.Batch.Run`).

## 도구 목록 (에이전트가 부르는 이름)
| 도구 | 하는 일 | Unity API |
|---|---|---|
| `scene.tree` | 열린 씬의 오브젝트 계층(이름, 활성, 태그, 레이어, 컴포넌트 이름) | SceneManager, GameObject, GetComponents |
| `object.inspect` | 한 오브젝트의 컴포넌트 직렬화 값(Transform, Collider, Rigidbody, 스크립트 public 필드) | SerializedObject 순회 |
| `object.set` | 직렬화 필드 값 변경(Undo 기록) | SerializedProperty, Undo |
| `console.read` | 최근 콘솔 로그와 오류(파일:줄 포함) | Application.logMessageReceived 버퍼 |
| `code.apply` | 파일 패치 적용 → 자산 새로고침 → 컴파일 완료 대기 → 오류 목록 반환 | AssetDatabase.Refresh, CompilationPipeline 이벤트 |
| `play.run` | 플레이 모드 진입 → N초 실행(또는 조건 충족까지) → 관찰 값 기록 → 종료 | EditorApplication.EnterPlaymode, 관찰 훅 |
| `play.watch` | 플레이 중 기록할 값 지정(예: Enemy.hp, 오브젝트 위치, 특정 로그) | 리플렉션으로 주기 샘플링 |
| `test.run` | Unity Test Framework EditMode/PlayMode 테스트 실행과 결과 | TestRunnerApi |

## 검증 흐름 (시연)
1. 사용자: "적이 데미지를 안 받아요."
2. 에이전트: `scene.tree` → `object.inspect Enemy` → `console.read`로 관련 스크립트와 설정을 찾는다.
3. 창고에서 관련 스크립트를 골라 원인을 추정하고 패치를 만든다.
4. `code.apply`로 컴파일한다. 실패하면 오류(파일:줄)로 다시 고친다(shim으로 먼저 30ms 사전 검사).
5. `play.watch Enemy.hp` + `play.run 5초`: 공격 뒤 hp가 줄어드는지 확인한다.
6. 결과를 증거와 함께 보고한다: "고쳤고, 실행해서 hp가 100→80으로 주는 것을 확인했습니다."

## 안전 규칙
- 루프백 전용, 시작할 때 만든 임의 토큰이 없으면 거부한다.
- 파일 쓰기는 프로젝트의 Assets/ 아래만 허용한다.
- 모든 변경에 Undo를 기록하고, `code.apply` 전에 원본을 백업한다.
- 플레이 실행은 시간 제한(기본 10초)을 둔다.

## 시연 프로젝트
- 새 Unity 6000.6.10f1 프로젝트(예: `demo/UnityDemo`)에 작은 게임(플레이어, 적, 체력, 공격, 웨이브)을 만든다.
- v3 과제처럼 버그를 심은 시나리오 5~10개를 만든다. 코드 버그와 씬 설정 버그(콜라이더 꺼짐, 태그 틀림, 레이어 충돌)를 섞는다.
- 씬 설정 버그는 코드만 보는 도구로는 풀 수 없다. 이것이 차별점을 보여 주는 시험이다.

## 구현 순서
1. 패키지 뼈대 + `console.read`, `scene.tree`, `object.inspect`(읽기 전용)
2. `code.apply` + 컴파일 대기
3. `play.run`/`play.watch`
4. `object.set`, `test.run`
5. 앱 에이전트 루프와 연결해 시연 시나리오를 실행
