import json,pathlib
H=pathlib.Path(__file__).resolve().parent
load=lambda p:json.loads(p.read_text(encoding='utf8'))
cases=load(H/'cases.json');groups=list(dict.fromkeys(c['group'] for c in cases));summary={}
for mode in ['full','patch','ko','translated']:
 attempts=[];cost=dict(calls=0,wall_seconds=0,inference_seconds=0,translation_seconds=0,response_chars=0,rejections=0,same_source=0)
 for folder in sorted((H/'runs'/mode).glob('attempt*')):
  if not (folder/'result.json').exists():continue
  data=load(folder/'result.json');expected=4 if mode in ('ko','translated') else 24
  if len(data['cases'])!=expected:continue
  rows=data['cases'];assert not any(r['status'] in ['pending_review','unity_not_run'] for r in rows.values()),'Unverified candidate'
  attempts.append(dict(attempt=data['attempt'],passed={g:sum(rows[c['id']]['status']=='pass' for c in cases if c['group']==g and c['id'] in rows) for g in groups},statuses={n:r['status'] for n,r in rows.items()},unity_seconds=data.get('unity_seconds',0)))
  for r in rows.values():
   if r.get('carried'):continue
   for field in ['calls','wall_seconds','inference_seconds','translation_seconds','response_chars']:cost[field]+=r.get(field,0)
   cost['rejections']+=r['status']=='format_fail';cost['same_source']+=r.get('same_source',False)
 summary[mode]=dict(attempts=attempts,cost={k:round(v,3) if isinstance(v,float) else v for k,v in cost.items()})
pilot_cost={}
for name in ['patch_pilot_nested','patch_pilot_flat','patch_backend_failure']:
 folder=H/'runs'/name/'attempt0'
 if not (folder/'result.json').exists():continue
 rows=load(folder/'result.json')['cases']
 prepared=[p for p in folder.iterdir() if p.is_dir() and (p/'prompt.txt').exists()]
 pilot_cost[name]=dict(completed_calls=sum(r.get('calls',0) for r in rows.values()),
                       prompt_records=len(prepared),completed_wall_seconds=round(sum(r.get('wall_seconds',0) for r in rows.values()),3),
                       uncompleted_prompt_records=sum(p.name not in rows for p in prepared))
(H/'pilot_cost.json').write_text(json.dumps(pilot_cost,indent=2),encoding='utf8')
(H/'summary.json').write_text(json.dumps(summary,indent=2),encoding='utf8')
for mode,arm in summary.items():
 print(mode,arm['cost'])
 for a in arm['attempts']:print(a['attempt'],a['passed'])
if not all(len(summary[m]['attempts'])==2 for m in ['full','patch']) or not all(len(summary[m]['attempts'])==1 for m in ['ko','translated']):raise SystemExit('Summary saved; awaiting remaining attempts')
labels={'reused_old_single':'21차 단일 파일 6개','reused_new_single':'22차 단일 파일 6개','reused_new_pair':'22차 쉬운 두 파일 4개','reused_old_multi':'기존 다중 파일 4개','new_three':'새 3파일 4개'}
lines=['# 23차: 문법 분석·호출 관계·본문 단위 수정과 언어 비교','',
 '동일한 IQ2_M 모델의 가중치는 유지하고 수정 도구의 구조를 변경했다. 전체 파일 생성 대신 문법 분석기로 추출한 본문만 교체하는 방식이다. 원본 모델·이전 실험·실제 게임 프로젝트는 변경하지 않았다.','',
 '## 수정 방식 비교','', '| 과제 | 전체 파일 첫 답변 | 오류 후 1회 포함 | 본문 수정 첫 답변 | 오류 후 1회 포함 |','|---|---:|---:|---:|---:|']
for g in groups:
 den=sum(c['group']==g for c in cases)
 scores=[str(summary[m]['attempts'][a]['passed'][g])+'/'+str(den) for m in ['full','patch'] for a in [0,1]]
 lines.append('| '+labels[g]+' | '+' | '.join(scores)+' |')
totals={m:[sum(a['passed'].values()) for a in summary[m]['attempts']] for m in ['full','patch']}
lines+=['| 전체 | '+' | '.join(str(v)+'/24' for m in ['full','patch'] for v in totals[m])+' |','',
 '24개 중 20개는 이미 본 개발용 과제이고 4개만 새 평가용 3파일 과제다. 새 과제는 재고·주문·영수증, 피해 규칙·체력·적용, 할인·계산·영수증, 이벤트 소스·전달·수신이다. 소규모 합성 평가이며 복잡한 프로젝트 일반화 근거가 아니다.','',
 '## 무엇을 바꿨나','',
 '- 설치된 Roslyn으로 실제 C# 선언·호출 관계·수신 객체의 멤버 목록·오류 위치와 해당 본문 ID를 추출한다. 선언과 호출이 맞지 않으면 실제 선언을 함께 보여준다. 테스트/기준 답안에서 수정 위치나 코드를 가져오지 않는다.',
 '- 모델은 ID와 교체할 C# 문장을 JSON 사전으로 출력하고 도구가 본문의 바깥 중괄호를 붙인다. 필요한 private 필드·보조 메서드 삽입만 별도 허용한다. 공개 시그니처·속성·기존 필드·레벨 데이터의 원문은 수정 범위 밖이다.',
 '- 패치 적용기는 존재하지 않는/중복 ID, 잘못된 C# 문법, 공개 멤버 삽입, 범위 탈출, 무변경, 12개/4000자 초과 수정을 거부한다. 이것은 도구의 구조적 제약이며 모델 자체의 지능/학습 효과가 아니다.',
 '- 전체 파일 대조군에도 시작부터 실제 영어 컴파일 오류를 준다. 본문 방식은 추가로 선언·관계와 편집 가능한 본문을 받는다. 따라서 출력 형식 하나만의 독립 효과가 아니라 전체 도구 묶음의 비교다.',
 '- 두 방식 모두 최대 1회 실제 오류 피드백을 준다. 22차에서 반복 횟수를 늘려도 개선이 없던 비용을 줄이기 위한 사전 결정이다. 22차 3회 결과와 직접 동일 조건 비교는 아니다.',
 '- temperature 0, seed 42, context 4096, max output 2048, reasoning off, Vulkan1/all layers. 과제·검사는 본시험 전에 고정했다. 개발용 중첩 배열 파일럿 5개와 사전 파일럿 12개에서 형식/문법 문제를 확인한 뒤 문장 사전·도구 중괄호·출력 문법 강제로 최종 구조를 정했다. 새 3파일 본문 수정 평가 결과로 튜닝하지 않았다. 파일럿 성적/비용은 본시험과 분리했다.',
 '- 기본 JSON-schema 옵션은 Qwen 채팅 접두어와 충돌했다. 실패 실행은 patch_backend_failure에 보존했다. 고정 접두어를 처리하는 output.gbnf를 사용하고 JSON 생성 smoke 검사를 통과한 뒤 본시험을 시작했다. 초기화 오류는 이제 배치를 중단한다. 이 어댑터는 현재 모델/템플릿에 한정된다.','',
 '## 언어 비교','',
 '| 과제 | 영어 요구사항 | 한국어 직접 | 한국어→모델 자동 영어 번역 |','|---|---|---|---|']
en=load(H/'runs/patch/attempt0/result.json')['cases'];ko=load(H/'runs/ko/attempt0/result.json')['cases'];tr=load(H/'runs/translated/attempt0/result.json')['cases']
for n in ['health','approach','pair_state','event']:
 lines.append('| '+n+' | '+' | '.join('통과' if arm[n]['status']=='pass' else arm[n]['status'] for arm in [en,ko,tr])+' |')
langtotals=[sum(arm[n]['status']=='pass' for n in ko) for arm in [en,ko,tr]]
lines+=['| 합계 | '+' | '.join(str(v)+'/4' for v in langtotals)+' |','',
 '영어 조건은 본문 수정 본시험의 첫 답변을 재사용했다. 나머지 조건은 요구사항 언어만 달리하고 C# 코드·ID·일반 프로토콜은 유지했다. 자동 번역은 같은 원본 로컬 모델을 실제 한 번 더 호출했다. 사람이 번역문을 고쳐서 넣지 않았다. 자세한 번역 검토는 translation_review.md에 기록한다. 네 과제로 모든 언어/모델의 우열을 판단할 수 없고, 모든 입력을 영어로 바꾸는 전역 기능을 활성화한 것은 아니다.','',
 '한국어를 반드시 영어로 번역한 뒤 이해하는 구조는 아니다. 텍스트를 토큰 ID로 나누고 수치 표현을 이용해 연산한다. 토큰화는 한국어를 실행 가능한 기계어로 컴파일하는 과정과 다르다. 언어별 토큰 수는 다를 수 있다. 코드/API 식별자까지 한국어로 번역하면 프로그램이 깨질 수 있으므로 사용자 설명과 코드 출력은 구분해야 한다. [OpenAI 토큰 설명](https://help.openai.com/en/articles/4936856-what-are-tokens), [Qwen 공식 다국어 모델 설명](https://huggingface.co/Qwen/Qwen3.5-9B). 모델 카드의 다국어 지원이 이 양자화 모델에서 영어 번역의 우월함을 증명하지는 않는다.','',
 '## 검증과 비용','',
 '기준 답안 24/24 Unity 통과, 초기 결함 24/24 감지(컴파일 12개·동작 12개). 쿨다운 인스턴스 독립성·음수 delta·명시적인 null 이벤트 요구를 본시험 전에 보강했다. 서로게이트 문자를 포함한 UTF-16 범위 보존, 범위/공개 API 탈출 거부, 중복/무변경 거부, private 보조 코드 허용, 실제 선언 연결 검사 5개 통과. Unity 6000.5.0f1 배치 모드의 별도 23차 프로젝트에서 편집 모드 동작을 검사했다. 기존 검증 코드를 복사 재사용하여 내부 실행 메서드와 마커 이름은 Round22Checks/R22지만 파일과 실행 경로는 round23이다.','']
for mode,arm in summary.items():lines.append('- '+mode+': '+json.dumps(arm['cost'],ensure_ascii=False))
for mode,cost in pilot_cost.items():lines.append('- 본시험 제외 '+mode+': '+json.dumps(cost,ensure_ascii=False))
lines.append('- backend_smoke와 backend_smoke_prefix: 모델 호출 2회 별도. 중단된 호출/이 두 smoke의 시간은 완료된 행 합계에 포함하지 못했다.')
lines+=['','시간은 초, response_chars는 생성 응답 문자 수이며 토큰 수가 아니다. 번역 시간은 해당 모드 비용에 포함된다. 정확한 토큰 총량·수동 검토 시간·Codex 비용은 위 모델 비용과 별도다.','',
 '생성 후보는 별도 코드 검토 후 Unity에서 실행했다. 무조건 자기 자신을 호출한 patch/pair_call 첫 후보는 스택 오버플로가 예상되어 실행 전에 review_rejected로 기록하고 다음 재시도에 정적 검토 오류를 전달했다. full/forward 재시도는 기존 ValueSink.Accept(int)를 제거해 공개 API 보존 요구를 위반했으므로 실행 전에 review_rejected 처리했다. Unity 동작 검사로 실패했다고 표시하지 않았다. 독립적인 사람의 코드 검토는 여전히 필요하다. 게임 전체·실제 입력/렌더링·플레이어 빌드·브라우저·임의 프로젝트 자율 탐색은 검증하지 않았다. 기준 답안/테스트 소스는 모델에 전달하지 않았고, 통과한 과제는 재생성하지 않았다.','',
 '이 결과에서는 정보와 제약을 더 주는 것만으로 정확도가 높아지지 않았다. 출력 문자는 줄었지만 대상 선택과 상태 연결을 모델이 맡는 부담이 남았다. 구체적 근거와 다음 구조 후보는 FAILURE_ANALYSIS.md에 기록했다. 새 방식의 성능 향상이나 발명적 신규성을 주장하지 않는다.','',
 '상세 실패/거부는 runs/*/attempt*/result.json, 적용 전 분석은 과제별 analysis.json, 모델 입력은 prompt.txt, 원문 응답은 raw.txt·answer.txt, 실제 검사는 compile.log와 unity.log, 합계는 summary.json에 보존했다. 재현 명령은 PROTOCOL.md 참조.']
if (H/'usage.json').exists():
 u=load(H/'usage.json')
 lines+=['','계정 사용률 스냅샷: 5시간 한도 '+str(u['start']['five_hour_used_percent'])+'% → '+str(u['end']['five_hour_used_percent'])+'%, 주간 한도 '+str(u['start']['weekly_used_percent'])+'% → '+str(u['end']['weekly_used_percent'])+'%. 이 작업만의 토큰 비용이나 일일 사용률을 뜻하지 않으며 동시 사용·반올림을 분리하지 못한다. 일일 20% 이내 목표 달성 여부를 이 표시로 보장하지 않는다.','',
           '원인별 근거와 다음 구조 제안은 FAILURE_ANALYSIS.md, 번역 누락 검토는 translation_review.md에 있다. 다음 구조는 제안이며 아직 구현·검증하지 않았다.']
(H/'RESULTS.md').write_text('\n'.join(lines)+'\n',encoding='utf8');print('Wrote RESULTS.md')
