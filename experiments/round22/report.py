"""Write the final report only after all planned model attempts are checked."""
import json
import pathlib
import subprocess

H=pathlib.Path(__file__).resolve().parent
subprocess.run(['python',str(H/'summarize.py')],check=True)
s=json.loads((H/'summary.json').read_text(encoding='utf8'))
cases=json.loads((H/'cases.json').read_text(encoding='utf8'))
for arm in s.values():
    assert len(arm['attempts'])==4,'Incomplete experiment'
    assert all(v not in ('pending_review','unity_not_run') for a in arm['attempts'] for v in a['statuses'].values())
labels={'old_single':'기존 단일 파일 6개','new_single':'새 단일 파일 6개','new_pair':'새 두 파일 4개','old_multi':'기존 다중 파일 4개'}
lines=['# 22차: 수정 전 점검과 최대 3회 오류 재시도','',
       '동일한 원본 IQ2_M 모델로 기존 방식과 개선 방식을 비교했다. 가중치 학습이나 모델 교체는 하지 않았다. 결과는 각 과제의 컴파일과 독립 Unity 편집 모드 검사 기준이다.','',
       '## 결과','', '| 방식·과제 | 첫 답변 | 재시도 1회 포함 | 2회 포함 | 3회 포함 |','|---|---:|---:|---:|---:|']
for mode,arm in s.items():
    for group,label in labels.items():
        den=sum(c['group']==group for c in cases)
        scores=[str(a['passed'][group])+'/'+str(den) for a in arm['attempts']]
        lines.append('| '+('기존 방식' if mode=='baseline' else '개선 방식')+' · '+label+' | '+' | '.join(scores)+' |')
lines+=['','통과한 과제는 다시 생성하지 않고 유지했다. 위 수치는 각 단계까지의 누적 통과다. 21차의 2/6·4/6과 달리 이번 기존 방식 첫 답변은 별도 실행이다. 프롬프트·출력 구분자·검사 경로가 달라 21차를 그대로 재현한 대조군은 아니다.','',
        '전체 첫 답변은 기존 방식 8/20, 개선 방식 10/20이었다. 최대 3회 재시도 후에는 각각 11/20, 12/20이다. 개선 방식의 기존 단일 파일은 4/6으로, 기존 방식의 최종 5/6보다 낮았다. 단일 파일 6/6은 달성하지 못했고 일관된 성능 향상도 확인하지 못했다. 개선 방식은 첫 재시도 뒤 두 차례의 추가 재시도에서 더 해결한 문제가 없었다.','',
        '## 구현과 조건','',
        '- `run.py`는 전체 파일 JSON 수정안 생성, 엄격한 파일 목록·JSON 검사, 독립 컴파일, 사람 검토 후 Unity 동작 검사, 최신 수정본과 실제 오류를 이용한 최대 3회 재시도를 제공한다. 통과 과제는 재시도에서 제외한다.',
        '- 개선 프롬프트는 기존 멤버·파일 간 호출 확인, 중복 선언 방지, 네임스페이스 확인, 경계·null 점검을 지시한다. 기준 답안과 검사 코드는 모델에 전달하지 않았다. 평가 결과를 보고 이 프롬프트나 과제를 조정하지 않았다.',
        '- temperature 0, seed 42, context 4096, 최대 출력 2048토큰, Vulkan1/all GPU layers, reasoning off. 원본 모델 SHA256은 각 run/config.json에 기록했다.',
        '- 기존 단일 파일 6개와 기존 다중 파일 4개는 개발용 재사용 과제다. 새 단일 파일 6개는 지출·순환 인덱스·진행률·토글·목표 접근·평균이다. 새 두 파일 4개는 호출·이벤트·상태·설정 연결이다.',
        '- 초기 실행은 고정 JSON fixture에서 읽었고 동일 내용을 tasks/ 아래 파일 복사본으로도 보존했다. 현재 도구는 이 복사본을 읽고 입력 일치를 확인한다. 임의 프로젝트 탐색이나 파일 선택 능력을 평가한 것은 아니다.','',
        '## 검사기 검증과 환경 보정','',
        '- 기준 답안 20/20 Unity 통과. 시작 코드 20/20 오류 감지(컴파일 실패 8개, 편집 모드 동작 실패 12개). 출력 경계·중복/누락 파일·잘못된 JSON·외부 출력 경로 거부 검사 4개 통과.',
        '- Unity MCP는 다른 프로젝트에 연결된 상태라 6000.5.0f1 배치 모드의 별도 round22 프로젝트로 검사했다. 원본 게임 전체 실행, 플레이어 빌드, 실제 입력·렌더링·브라우저 검사는 수행하지 않았다.',
        '- 샌드박스에서 Unity 라이선스/WMI 접근이 막혀 중단한 로그를 보존하고 제한 밖에서 실행했다.',
        '- 초기 검사기의 .NET 9 참조 DLL에서 System.Math 로딩이 실패했다. 생성 코드를 바꾸지 않고 Unity Mono 4.8-api로 다시 컴파일한 뒤 기준 답안 검증을 완료했다. 보정 전 결과는 성능 집계에서 제외했다.',
        '- 첫 재시도 중 컴파일 메시지의 문자 깨짐을 발견했다. 두 방식 모두 1회째까지 같은 문제가 있었으며, 2·3회째부터는 동일한 실패 코드를 UTF-8 영어 출력으로 재컴파일해 진단만 교정했다. 이전 로그와 result.before_utf8_diagnostics.json을 보존했다. 따라서 재시도 횟수 증가 효과와 진단 품질 개선 효과를 분리할 수 없다.',
        '- 레벨 입력의 이중 이스케이프를 의심했으나 실제 줄바꿈은 정상이었다. input_audit.json은 빈 배열이며 입력 보정은 없었다.','',
        '## 실패와 한계','']
for mode,arm in s.items():
    final=json.loads((H/'runs'/mode/'attempt3/result.json').read_text(encoding='utf8'))['cases']
    failures=[n+' ('+r['status']+')' for n,r in final.items() if r['status']!='pass']
    repeats=sum(t['identical_diagnostic'] for t in arm['transitions'])
    lines.append('- '+mode+': 최종 미해결 '+', '.join(failures)+'. 정규화한 진단이 직전과 같은 재실패 '+str(repeats)+'건.')
lines+=['', '작은 합성 과제 19개와 MIT MorBreaker 파일을 변형한 과제 1개에 한정된다. 공개 게임 전체나 복잡한 사용자 프로젝트에서의 성능으로 일반화할 수 없다. 예를 들어 쿨다운 검사는 단일 인스턴스의 제한된 호출 순서만 검사하므로 통과가 모든 상태·인스턴스 조합의 정확성을 보장하지 않는다. PulseCounter null 입력은 검사에 포함했지만 요구문에 null 처리 표현이 간접적이어서 이 과제 해석에는 주의가 필요하다.', '',
        '개선 방식 최종 실패 원인:', '',
        '| 과제 | 남은 문제 |','|---|---|',
        '| health | using 또는 System 한정 없이 Math를 사용해 CS0103 반복 |',
        '| vector | 정규화는 했으나 음수 speed·delta 처리를 누락 |',
        '| spend | 생성자의 음수 Balance 보정 누락 |',
        '| approach | 감소 방향 이동 규칙을 구현하지 못함 |',
        '| pair_event | null source 생성자에서 NullReferenceException |',
        '| event | 중복 연결·연결 전환·해제를 구현하지 못함 |',
        '| door | 기존 Available/Consume 대신 초기화되지 않는 HasKey를 추가해 정상 키도 거부 |',
        '| move | 닫는 중괄호 누락이 남아 CS1513 반복; 설정의 음수 속도 보정도 미구현 |', '',
        '다음 실험은 재시도 횟수를 더 늘리기보다 실패한 선언·호출 위치와 파일 간 계약을 명시하고, 전체 파일 재작성 대신 작은 수정으로 제한하는 방식을 개발용 과제에서 먼저 검증하는 편이 타당하다. 이번 결과만으로 모델 학습 효과나 지능 향상을 주장할 수 없다.', '',
        '## 비용과 근거','']
for mode,arm in s.items():
    checks=[json.loads(p.read_text(encoding='utf8')).get('unity_seconds',0) for p in (H/'runs'/mode).glob('attempt*/result.json')]
    lines.append('- '+mode+': 모델 호출 '+str(arm['calls'])+'회, 생성+최초 컴파일 '+str(arm['generation_compile_seconds'])+'초, Unity 검사 '+str(round(sum(checks),3))+'초. 수동 검토·환경 보정 시간은 제외했다.')
lines+=['','CLI가 정확한 입출력 토큰 수를 노출하지 않아 총 토큰 사용량은 미측정이다. 출력의 prompt/generation tokens/sec는 summary.json에 보존했다. 토큰 절감률·일일 사용량 비율을 추정하지 않았다.','',
        '계정 사용률 표시의 작업 전후 스냅샷은 5시간 한도 28% → 41%, 주간 한도 47% → 49%였다. 이는 일일 사용량이나 이 작업만의 정확한 토큰 비용이 아니며, 사용률의 반올림·동시 작업 영향을 분리하지 못한다.','',
        '상세 근거: summary.json, runs/{baseline,improved}/attempt{0,1,2,3}/result.json, 각 과제의 prompt.txt·raw.txt·answer.txt·compile.log, 각 단계 unity.log. 재현 명령과 실행 중 보정은 PROTOCOL.md 참조. 기존 시도와 원본 모델·실제 게임 프로젝트는 변경하지 않았다.','',
        '사람의 코드 검토와 단계별 실행이 필요한 프로토타입이다. 사용자 명령 한 번으로 자율 탐색·수정·검사·완료하는 에이전트를 구현하거나 평가한 결과는 아니다.']
(H/'RESULTS.md').write_text('\n'.join(lines)+'\n',encoding='utf8')
print('Wrote RESULTS.md')
