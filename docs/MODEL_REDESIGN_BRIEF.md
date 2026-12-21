# Polychrome 모델 재설계 인계 문서 (2026-11-18 작성, Claude)

새 세션이 이 문서만 읽고 이어갈 수 있게 정리했다. 확인된 사실과 미확인·추정은 구분해 적었다.

## 1. 목표

CELNUA Polychrome: 로컬(노트북 GPU 8GB, RAM 32GB) 컨트롤 타워 앱에서 용도별 헤드를 교체하며 쓰는 모델 묶음.
- Prism(오케스트레이터) → Quartz(0.8B 라우터)가 분류 → Cyan(Unity C#), Crimson(Unreal C++), Amber(웹 검색·일반 대화·이미지 읽기).
- 사용자 목표: 코딩 보조에서 상용 모델에 최대한 가까운 성능. "해 보는 것이지 가능하다고 확신하는 것은 아님" (사용자 말).
- 사용자는 한국어, 짧고 쉬운 설명을 원한다. 과장·확정 금지, 안 된 것은 안 됐다고 말한다.

## 1-1. 최종 목표 (사용자 지시, 2026-11-18)

"유니티에 한해서 Opus 5.5 수준의 성능을 내는 로컬 AI. 노트북이나 컴퓨터에서, 내장 그래픽 + 32GB 메모리 환경에서 돌릴 수 있어야 한다." 달성 가능성은 미확인이며 가정하지 않는다. 모든 설계·구현 세션은 `claude-opus-5-5`로 진행한다(Fable 5.2는 이 계정에서 크레딧 부족으로 불가).

## 2. 역할 (2026-11-18 변경)

- Claude = AI 모델 개발·학습·평가·앱 연결. Codex = Unity 수정(화면·물리엔진). Codex의 32~39차 기록(`WORK_STATE.md`)은 과거 기록이므로 고치지 않는다.

## 3. 환경·제약

- 노트북: RTX급 8GB VRAM(Vulkan1), RAM 32GB, Windows. 집 데스크톱은 내장 그래픽 + 32GB. 최종 사용 PC 사양 미확정.
- 앱: `app/` (Electron, `main.js` / `heads.js` / `amber.js` / `web.js` / `clm.js`, renderer). llama.cpp b12428 `runtime/llama-server.exe`, 메인 포트 18990, 라우터(CPU, Quartz) 18991.
- 모델 파일(`models/`): Qwen3.5-9B IQ2_M(앱 기본, 모든 헤드 공용), Q3_K_M, Q4_K_M, IQ2_XXS, 0.8B Q4_K_M(라우터), Q6_K는 `.partial`(미완), 학습용 HF 가중치 `models/Qwen3.5-9B-training`.
- 학습: `.venv-training` (PEFT + bitsandbytes NF4). 8GB에서 rank 16은 OOM, rank 8 + `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`로 가능. 속도는 분당 약 4~5단계(검색 결과가 긴 기록이 느림). 임베딩을 CPU에 두는 방식 사용(`amber/train_amber.py`, `experiments/round39/train.py`).
- 어댑터 → GGUF: `tools/llama.cpp-b12428/convert_lora_to_gguf.py --base models/Qwen3.5-9B-training <adapter_dir> --outfile x.gguf`, 서버에 `--lora x.gguf`. 앱은 `heads.js`의 `lora` 필드로 붙인다.
- 규칙: 다운로드(Q6 7.46GB, mmproj 0.92GB 등)는 파일명·출처·크기를 말하고 허락받는다. 이미지 이름으로 프로세스를 죽이지 말고 PID로만 끈다. GPU를 쓰는 학습이 돌 때는 다른 GPU 작업 금지. 웹 접근은 기본 꺼짐(켜야 사용). 원본 게임 프로젝트는 읽기만.

## 4. 지금까지 확인된 것 (근거 위치 포함)

**Cyan / Unity 쪽 (Codex 32~39차, `WORK_STATE.md`, `experiments/round39/RESULTS.md`)**
- 39차: 평가 48개 변형(8개 메서드 계열), 원본 두 번 중 한 번 이상 성공 39/48, LoRA 38/48, 4전문가 40/48, 10전문가 39/48. 차이는 1문제 안팎이라 향상 입증 아님. 평가는 NF4 HF 기준이고 앱의 IQ2 GGUF 기준 평가는 없다. 전문가 구조(4·10)는 PyTorch 실험 가중치로 llama.cpp에 못 올린다.
- 37차 원인 조사(`ROUND37_DIAGNOSIS.md`): 4전문가와 10전문가가 같은 점수인 이유는 새 전문가가 선택되지 않고(집중), 학습 40개, 평가 6개, 기반 이미 4/6 등 표본·구조 문제. 라우터 기울기 0 버그를 찾았다.
- 반복해서 실패하는 유형: int 오버플로 경계, 새 API 환각은 확인 안 됨, `Math` 네임스페이스 누락 컴파일 오류, 과거 경험이 현재 요구와 충돌할 때의 오류.
- 현재 앱의 Cyan은 39차 LoRA(`cyan_adapter.gguf`)를 붙였지만 "개선 미입증".

**Amber (Claude, `amber/`)**
- 웹 도구 루프(`app/amber.js`): 검색 필요 판단(gate) → 검색어 작성 → 앱이 직접 위키백과 검색 → 근거로만 답하고 출처 주소 → 못 찾으면 "찾지 못했습니다". tool_choice는 이 서버가 무시해서 앱이 첫 검색을 강제한다.
- 평가 `amber/eval.js --set v2`(45문제, 1회): Q4 30/43, IQ2_M 37/43, IQ2_M + Amber LoRA 1에폭 40/43(검색 11/12, 긴 답 0, 지어낸 주소 1). 표본이 작아 방향만 의미. Q4의 "실패"는 맞는 답을 검색 없이 해서 채점 규칙에 걸린 것이 다수.
- 학습 자료 `amber/data/amber_train.jsonl`(386개): 규칙으로 검증된 것만(계산 재계산, 코드 실행, 출처는 저장된 실제 검색 결과 안의 주소), 평가 문장과 겹치면 걸러냄. 어댑터 `amber/runs/amber-lora-20261118T002949Z/`(adapter_e1 완료, 2에폭은 미실행).
- 아직 안 한 것: 2에폭 실험, 이미지 읽기(mmproj 필요, 다운로드 허락 필요), 앱에서 Amber 실채팅 확인.

**앱 기능(Claude)**: CLM 1차(`app/clm.js`)·유휴 prefill·생각 정도 선택·마크다운/구문 강조·웹 토글·채팅 중 Enter(끼어들기)/Ctrl+Enter(대기열). 일부는 모델을 안 올리고 확인했다(실제 답변 중 동작은 미확인).

## 5. 열린 질문 (설계 단계에서 답해야 할 것)

1. 헤드를 정말 분리할 가치가 있는가? 현재 모든 헤드는 같은 9B IQ2_M에 시스템 프롬프트(및 일부 어댑터)만 다르다. 헤드별 어댑터 교체 vs 하나의 모델 + 어댑터 병합/가중치 조합.
2. 성능 병목이 양자화(IQ2)인가, 모델 크기인가, 데이터인가, 컨텍스트/도구 사용인가. 지금까지의 평가는 표본이 작아 구분하지 못했다.
3. 허용 가능한 최대 모델(사용자는 Q6를 상한으로 잡았다)에서 8GB·32GB 환경의 속도/메모리 예산(속도와 성능의 균형점 측정이 필요).
4. 데이터 전략: 컴파일러·테스트로 검증되는 합성/변형 데이터를 대량 생성(거부 샘플링), 독립 과제 수를 늘리는 평가셋 설계(48 변형 ≠ 48 과제).
5. 아키텍처 아이디어(사용자 요청): 전문가 혼합/공유층 반복 등. 지금까지 `experiments/unity_experts`, `experiments/model_architecture` 실험이 있고 이득은 입증 안 됐다. 새로 한다면 무엇을 어떤 조건에서 반증 가능하게 시험할지.
6. 이미지 판별(비전)용 mmproj를 어느 모델로 할지와 용량.

## 6. 제안 작업 흐름

- (1단계, 설계 전용 세션) 위 문서와 `WORK_STATE.md`, 39차·37차 문서, `amber/` 결과를 읽고 설계안과 필요 목록을 쓴다. 코드는 만들지 않는다. 산출물: 설계안(가설, 반증 조건, 측정 지표, 자료 계획, 필요한 다운로드, GPU 시간 예산). 이 단계에서 사용자 확인을 받는다.
- (2단계, 구현 세션) 확정된 설계대로 데이터 생성기·학습·평가·앱 연결을 구현하고, 각 단계에서 측정해 결과를 있는 그대로 기록한다.
- 기존 규칙: 평가 표본이 작으면 작다고 쓰고, 향상을 단정하지 않는다.

## 7. 주요 파일 지도

- 앱: `app/main.js`, `app/heads.js`, `app/amber.js`, `app/web.js`, `app/clm.js`, `app/renderer/*`
- Amber: `amber/eval.js`, `amber/candidates*.json`, `amber/make_amber_data.py`, `amber/train_amber.py`, `amber/data/`, `amber/results/`, `amber/runs/`
- Codex 실험: `experiments/round32..39/`, `experiments/unity_experts/`, `experiments/model_architecture/`, `WORK_STATE.md`
- 학습/변환 도구: `.venv-training/`, `tools/llama.cpp-b12428/`, `runtime/`
