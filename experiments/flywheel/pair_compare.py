"""D 짝 비교표: 같은 시나리오에서 두 실행(run 폴더)을 나란히. 사용: python pair_compare.py RUN_A RUN_B [--leak a,b,c]"""
import json, sys, os
H = os.path.dirname(os.path.abspath(__file__))
def load(d):
    f = os.path.join(H, d, 'results.jsonl'); out = {}
    for l in open(f, encoding='utf8'):
        j = json.loads(l); out.setdefault(j['scenario'], []).append(j)
    head = open(os.path.join(H, d, 'run.log'), encoding='utf8').readline().strip()
    return out, head
A, ha = load(sys.argv[1]); B, hb = load(sys.argv[2])
leak = set((sys.argv[sys.argv.index('--leak') + 1] if '--leak' in sys.argv else '').split(','))
print(sys.argv[1], '|', ha[24:]); print(sys.argv[2], '|', hb[24:])
print('%-24s %-6s | %-18s | %-18s' % ('시나리오', '말뭉치', sys.argv[1], sys.argv[2]))
tot = {k: [0, 0] for k in ('겹침', '비겹침')}; cnt = {'A': 0, 'B': 0}
for s in sorted(set(A) | set(B)):
    def cell(D):
        if s not in D: return '-', None
        r = D[s][-1]; return ('PASS' if r['pass'] else 'FAIL') + ' %ss/%s스텝' % (r.get('totalSecs'), r.get('steps')), bool(r['pass'])
    ca, pa = cell(A); cb, pb = cell(B); k = '겹침' if s in leak else '비겹침'
    if pa is not None: cnt['A'] += pa; tot[k][0] += pa
    if pb is not None: cnt['B'] += pb; tot[k][1] += pb
    print('%-24s %-6s | %-18s | %-18s' % (s, k, ca, cb))
n = len(set(A) | set(B)); print('합계: A %d/%d, B %d/%d' % (cnt['A'], n, cnt['B'], n))
print('겹침 3개: A %d, B %d | 비겹침: A %d, B %d' % (tot['겹침'][0], tot['겹침'][1], tot['비겹침'][0], tot['비겹침'][1]))
