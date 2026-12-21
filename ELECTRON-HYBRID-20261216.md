# 폴리크롬 메인 전환 기록 · 2026-12-16

기존 바로가기와 app/Polychrome.bat 모두 app에서 Electron을 실행한다. 기본 userData, 앱 ID, 모델 경로, 18990·18991 포트를 유지했다. 실험 프로필은 가져오지 않았다. 영상 구간 편집과 후속 음악 요청은 최신 메인 구현을 유지했다.

## 구현과 재현

- app/main.js에서 files:list → app/core.cjs → app/list.rs로 연결한다. 첫 탐색은 비동기 JS가 처리한다. 60초 안에 4ms 이상 걸린 비어 있지 않은 탐색이 두 번 발생하면 Rust 작업자를 미리 시작한다. 실패하면 JS로 복귀한다. POLY_RUST_SCAN=0으로 Rust를 끌 수 있다.
- Windows에서 앱을 닫고 프로젝트 루트에서 `rustc -O app/list.rs -o app/core.exe`로 다시 빌드할 수 있다. 전환 당시 core.exe SHA256은 190C9F045B98619B0BCCA181C54174A5A9BCE636061589D83E6AFE44E8064D26.
- renderer/app.js에서 중복 요청을 합치고 검색 캐시와 미디어 URL을 해제한다. main.js의 모델 기동을 직렬화하고 screenAgent.js에서 Quartz가 일반 질문을 먼저 분류한다. 화면 작업 후보는 기존 분류와 승인을 거친다. stt.js에서 WAV 변환과 음량 측정을 합쳤다. screenrec.js, rec-preload.js와 mcp/client.js의 종료 처리 변경은 패치 참조.
- 기존 파일 7개의 전후 차이는 ELECTRON-HYBRID-20261216.patch에 기록했다. 루트에서 `git apply --reverse --check ELECTRON-HYBRID-20261216.patch`로 되돌릴 수 있는지 검사한다. 전환 직후 검사 통과. 새 파일 core.cjs, core.exe, list.rs는 패치에 포함되지 않는다.

## 검증

app에서 `node --test route.test.js agent/agent.test.js agent/projectagent.test.js approval.test.js store.test.js mcpChat.test.js mcp/mcp.test.js tts.test.js videoedit.test.js reels.test.js intent.test.js tier.test.js stream.test.js` 등 실행. 테스트 100개 통과. 기존 실행기로 창 응답과 종료 확인. 별도 프로필에서 7개 헤드, STT/TTS 준비 상태와 Quartz의 2 + 3 = 5 응답 확인.

메인 app 폴더 파일 605개를 Electron IPC로 17회 조회해 순서까지 대조했다. 최초 이후 16회 중 Rust 15회, 중앙값 5.35ms. 별도 직접 측정에서 JS 9.20ms, Rust 예열 후 7.24ms, 최초 110.92ms. 4MiB 미디어 12개 해제 후 남은 Blob 합계 48MiB → 0. 앱 전체 RAM 감소량은 미측정.

## 실험 기록

Tauri 실험은 기존 웹 UI와 Node 작업자를 WebView에 연결했다. 화면 입력과 WebGL 각 4초 시험에서 Electron과 Tauri 일반은 60/60fps, GPU 합성을 끈 Lite는 8/7fps였다. 모델 없는 10초 시점 Tauri 전용 메모리는 일반 405.2MiB, Lite 282.5MiB였다. 재검토 시 동일 프로필과 부하로 전체 프로세스 메모리, GPU, 프레임, 모델 동시 실행을 비교한다. 실험 빌드와 소스는 보관하지 않는다.

외부 계정 인증, 물리 마이크·화면 공유, GPU 대형 모델 추론과 장시간 부하는 이번 메인 전환에서 검증하지 않았다.
