# Claude 결과 · Genesis 126~130 (2026-12-21)

파일: `policy.cjs`, `policy.test.cjs`, 이 문서. 실행: `node --test experiments/genesis/perception/policy.test.cjs` → **19/19 통과** (Node 24, 합성 입력만).

| 단계 | 함수 | 통과 | 기본값 |
|---|---|---|---|
| 126 | detectChange | 6/6 | noiseFloor 0.05, medianMargin 0.05, strongDelta 0.25, isolatedFactor 2 |
| 127 | selectRegions | 5/5 | maxRegions 4, mergeGap 0 (맞닿음·모서리 접촉도 병합) |
| 128 | selectFrames | 5/5 | cutThreshold 0.15 (부호 없는 평균 밝기 차) |
| 129 | alignEvidence | 2/2 | 구간 양끝 포함, toleranceMs 음수·비수치 → 0 |
| 130 | 독립 검증 | 1/1 (수치 보고만, 품질 기준 아님) | – |

## 규칙 요약
- 126: 기준선 = max(noiseFloor, 중앙값 + 0.05). 기준선 이상이면서 (≥0.25 또는 ≥기준선×2 또는 이웃 타일도 기준선 이상)인 타일을 채택. score = 0.7·최대 delta + 0.3·√(채택 면적비).
- 127: 화면으로 자른 뒤 맞닿은 영역을 안정될 때까지 병합. score 같은 식(면적비는 화면 기준). score↓, 면적↓, y, x 순 정렬.
- 128: 직전 프레임 또는 장면 첫 프레임과의 차가 ≥0.15면 새 장면. 장면마다 score 최고 프레임 1개. 장면이 limit보다 많으면 0.5·score + 0.5·직전 장면 대비 변화량 순으로 남기고 시간순 반환. 첫 장면 변화량은 0.
- 129: 각 프레임 t에 대해 start−tol ≤ t ≤ end+tol 인 원본 인덱스만. 잘못된 항목은 무시, 새 근거 생성 없음.

## 130 독립 검증 (튜닝에 안 쓴 시드·격자 10×8, 128×90)
| 항목 | 결과 |
|---|---|
| 변화 오탐 (잡음만) | 0/50 |
| 변화 미탐 | **50/150** — 전부 "희미한 단일 타일(delta 0.06~0.10)" 유형. 팝업 0/50, 2×2 창 0/50 |
| 영역 IoU≥0.5 적중 | 100/100 (검출된 것 기준) |
| 핵심 장면 누락 | 0/261 장면, 중복 선택 0/261 |
| 시간 연결 누락 / 잘못된 연결 | 0/918, 0건 |

실패 보존: 희미한 단일 타일은 설계상 버림(고립 타일은 ≥0.10 필요). 커서 깜빡임 억제와 맞바꾼 것. 시간 정렬 검증은 같은 정의로 정답을 만들어서 거의 자기검증에 가깝다. 장면 합성은 변화량 0.2~0.5로 기준선보다 커서 쉬운 편.

## 한계
- 실제 캡처·앱 성능과 무관한 합성 결과. 전체 화면 테마 전환처럼 모든 타일이 함께 바뀌면 중앙값 기준선이 올라가 놓칠 수 있음.
- 128은 서서히 변하는 화면에서 0.15마다 장면이 나뉨. 점진 페이드가 많으면 장면 수가 늘어남.
- 127은 limit 초과 영역을 버림(병합 안 함).

## Codex 연결 시 주의
- delta는 0~1로 정규화해서 넘길 것(범위 밖은 잘림). 타일 격자 크기가 바뀌면 isolatedFactor·noiseFloor 재확인.
- detectChange의 indices를 그대로 selectRegions에 넘기면 됨. width/height는 원본 픽셀.
- signature는 프레임 간 같은 길이여야 함. 길이가 다르거나 없으면 거리 1(새 장면)로 처리됨.
- selectFrames 반환은 원본 인덱스. alignEvidence에는 그 프레임들의 {t}만 넘기고, 결과 순서는 입력 프레임 순서와 같음.
- 옵션은 `DEFAULTS`를 덮어써서 조정 가능(detectChange options, selectRegions의 mergeGap, selectFrames 3번째 인자 cutThreshold).
