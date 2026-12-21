"""best-of-2 계산(실제 앱에서 쓸 수 있는 선택 기준만): python bo2.py RUN_A RUN_B
- 정답 점검(check)은 앱에서 볼 수 없으니, 고르는 기준은 에이전트 스스로의 신호만 쓴다:
  A 가 '수정함 + 컴파일 통과 + play.run 확인'(agentSolved 이고 trace 에 verify 성공)이면 A, 아니면 B 를 한 번 더 돌린다고 본다.
- oracle = 둘 중 하나라도 맞으면(상한)."""
import json, sys, os
def load(d):
    r = {}
    for l in open(os.path.join(d, 'results.jsonl'), encoding='utf8'):
        j = json.loads(l); r[j['scenario']] = j
    return r
A, B = load(sys.argv[1]), load(sys.argv[2])
def self_ok(j):
    tr = j.get('trace') or []
    played = any(e.get('type') == 'tool' and e.get('tool') == 'play.run' for e in tr)
    return bool(j.get('agentSolved')) and (bool(j.get('files')) or bool(j.get('sceneEdits'))) and played
n = pa = pb = sel = orc = reruns = 0; secs = 0
for s in sorted(A):
    if s not in B: continue
    a, b = A[s], B[s]; n += 1; pa += a['pass']; pb += b['pass']; orc += a['pass'] or b['pass']
    if self_ok(a): sel += a['pass']; secs += a.get('totalSecs', 0)
    else: sel += b['pass']; reruns += 1; secs += a.get('totalSecs', 0) + b.get('totalSecs', 0)
    print(f"{s:60s} A={'P' if a['pass'] else '.'} selfok={'Y' if self_ok(a) else 'n'} B={'P' if b['pass'] else '.'}")
print(f'n={n} A={pa} B={pb} best-of-2(self-check)={sel} reruns={reruns} oracle={orc} avg secs={secs / max(n, 1):.0f}')
