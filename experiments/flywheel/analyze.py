# 밤샘 결과 집계: 루프 버전(run 폴더 = 버전: night1=v1, night2=v2, ...)별 통과율, 평균 스텝/시간, 시나리오별 이력("재시도 통과" 구분)
import json, glob, os, collections, sys
here = os.path.dirname(os.path.abspath(__file__))
runs = sorted([p for p in glob.glob(os.path.join(here, 'run_night*')) if os.path.isdir(p)], key=lambda p: int(os.path.basename(p).replace('run_night', '')))
# 루프 해시 -> 버전 이름(VERSIONS.md). night4 의 27ebdbe45d 는 v3 와 동작이 같다(대화 기록만 추가).
HASHVER = {'6c3814c930': 'v3', '27ebdbe45d': 'v3', 'b0670e5cfe': 'v4', '0760ba46eb': 'v4', '39158a382e': 'v4', '34a4def021': 'v5'}
rows = []
for r in runs:
    ver = 'v' + os.path.basename(r).replace('run_night', '')
    f = os.path.join(r, 'results.jsonl')
    if os.path.exists(f):
        for l in open(f, encoding='utf8'):
            j = json.loads(l); j['v'] = HASHVER.get(j.get('loopHash'), ver); rows.append(j)
per_ver = collections.OrderedDict()
for j in rows:
    d = per_ver.setdefault(j['v'], {'n': 0, 'pass': 0, 'steps': [], 'secs': [], 'hash': set()})
    d['n'] += 1; d['pass'] += bool(j.get('pass')); d['hash'].add(j.get('loopHash', '-'))
    if j.get('steps') is not None: d['steps'].append(j['steps'])
    if j.get('pass'): d.setdefault('pass_steps', []).append(j['steps']); d.setdefault('pass_secs', []).append(j.get('totalSecs', 0))
print('버전별:')
for v, d in per_ver.items():
    ps = d.get('pass_steps', [])
    print(f"  {v}: 시도 {d['n']}, 통과 {d['pass']} ({100*d['pass']//max(1,d['n'])}%), 평균 스텝(전체) {sum(d['steps'])/max(1,len(d['steps'])):.1f}, 통과건 평균 스텝 {sum(ps)/max(1,len(ps)):.1f}, 평균 시간(통과) {sum(d.get('pass_secs',[0]))/max(1,len(ps)):.0f}s, hash {','.join(sorted(d['hash']))}")
print('시나리오별:')
hist = collections.OrderedDict()
for j in rows: hist.setdefault(j['scenario'], []).append((j['v'], bool(j.get('pass')), j.get('steps')))
for s, h in hist.items():
    tag = ''
    firstpass = next((i for i, x in enumerate(h) if x[1]), None)
    if firstpass is not None and firstpass > 0: tag = '  <= 재시도 통과(' + h[firstpass][0] + ')' if any(x[0] != h[firstpass][0] for x in h[:firstpass]) else '  <= 같은 버전 내 재시도 통과'
    print(f"  {s}: " + ' '.join(f"{v}:{'P' if p else 'F'}({st})" for v, p, st in h) + tag)

# ---- 실패 유형 분류(통과 못 한 시도) ----
def kinds(j):
    tr = j.get('trace') or []
    types = [e.get('type') for e in tr]
    made_change = any(t in ('patch', 'set', 'apply', 'compiled') for t in types)
    bad = sum(1 for t in types if t in ('tool-error', 'invalid', 'patch-fail'))
    k = []
    if j.get('error'): k.append('오류/타임아웃')
    if not made_change: k.append('조사만 하다 끝(수정 없음)')
    if bad >= 3: k.append('잘못된 도구/형식 반복(' + str(bad) + '회)')
    if 'check-fail' in types or j.get('compileErrors'): k.append('컴파일 실패')
    if made_change and not j.get('error') and not (j.get('compileErrors')) and 'check-fail' not in types: k.append('수정했으나 플레이 판정 실패(엉뚱한/불완전한 수정)')
    return k or ['기타']
print('실패 유형(버전별):')
byv = collections.OrderedDict()
for j in rows:
    if not j.get('pass'):
        for k in kinds(j): byv.setdefault(j['v'], collections.Counter())[k] += 1
for v, c in byv.items(): print('  ' + v + ': ' + ', '.join(f'{k} {n}' for k, n in c.most_common()))
if 'g2' in [j.get('set') for j in rows]:
    print('세트별(g2=2세대):')
    for st in ('orig', 'auto', 'g2'):
        sub = [j for j in rows if (j.get('set') or ('orig' if j['scenario'].startswith('bug') else 'auto')) == st]
        if sub: print(f"  {st}: 시도 {len(sub)}, 통과 {sum(bool(j.get('pass')) for j in sub)}")
