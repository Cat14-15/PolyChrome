"""pass@1 / pass@k with family-level bootstrap CI.
python summarize_cyan.py results/a.jsonl [results/b.jsonl --paired]"""
import json, sys, random, math


def load(p):
    return {r['id']: r for r in map(json.loads, open(p, encoding='utf8')) if r}


def pass_at_k(n, c, k):
    if n - c < k:
        return 1.0
    return 1.0 - math.comb(n - c, k) / math.comb(n, k)


def per_task(r, k=1):
    s = r['samples']
    return pass_at_k(len(s), sum(1 for x in s if x.get('pass')), k)


def boot(vals, B=10000, seed=1):
    rnd = random.Random(seed)
    n = len(vals)
    m = sorted(sum(vals[rnd.randrange(n)] for _ in range(n)) / n for _ in range(B))
    return m[int(.025 * B)], m[int(.975 * B)]


def report(name, d, tiers=('T1', 'T2', 'T3', 'ALL'), ks=(1,)):
    for tier in tiers:
        rows = [r for r in d.values() if tier == 'ALL' or r['tier'] == tier]
        if not rows:
            continue
        for k in ks:
            if min(len(r['samples']) for r in rows) < k:
                continue
            v = [per_task(r, k) for r in rows]
            lo, hi = boot(v)
            print(f'{name} {tier} pass@{k}: {100*sum(v)/len(v):.1f}% [{100*lo:.1f},{100*hi:.1f}] n={len(rows)}')


if __name__ == '__main__':
    paths = [p for p in sys.argv[1:] if not p.startswith('--')]
    ds = [load(p) for p in paths]
    for p, d in zip(paths, ds):
        report(p, d, ks=(1, 4, 8))
    if '--paired' in sys.argv and len(ds) == 2:
        ids = sorted(set(ds[0]) & set(ds[1]))
        v = [per_task(ds[0][i]) - per_task(ds[1][i]) for i in ids]
        lo, hi = boot(v)
        print(f'paired diff (A-B) pass@1: {100*sum(v)/len(v):.1f}%p [{100*lo:.1f},{100*hi:.1f}] n={len(ids)}')
