"""Genesis 9: active diagnosis after an anomaly, with unknown observation errors.

Run from the project root: python -B experiments/genesis/phase9.py
"""
from collections import Counter
from random import Random
from time import perf_counter

from phase6 import output
from phase8 import QS, cases, edits


def infer(base, first, anomaly, read, audit=None, width=8, budget=24):
    # 0: unchanged, 1: same underlying table but the first probe is stuck.
    # All remaining hypotheses are one-cell changes. Never delete on a mismatch.
    tables = [base, base, *edits(base)]
    cached = {}

    def predictions(q):
        if q not in cached:
            row = [output(t,q) for t in tables]
            if q == first:
                row[1] = anomaly
            cached[q] = row
        return cached[q]

    misses = [int(p!=anomaly) for p in predictions(first)]
    repeats = Counter([first])
    for count in range(1,budget+1):
        rank = sorted(range(len(tables)),key=misses.__getitem__)
        best = rank[0]
        rival = next(i for i in rank if tables[i]!=tables[best])
        gap = misses[rival]-misses[best]
        # A decision margin, not a guarantee that the error rate is known.
        if gap>=3 and 4*misses[best]<=count:
            if best<2:
                return base
            if audit is not None:
                # Validate a predicted difference with an independent source.
                # The auxiliary channel is fallible too, so ask twice.
                probe = max(QS,key=lambda q:
                    (predictions(q)[best]!=predictions(q)[0],repeats[q]))
                expected = predictions(probe)[best]
                if expected==predictions(probe)[0]:
                    return None
                if any(audit(probe)!=expected for _ in range(2)):
                    return None
            return tables[best]
        if count==budget:
            break
        # Focus on the closest rival but also separate other likely edits.
        # A wider search cannot settle a tie if the rival is indistinguishable.
        contenders = rank[:width]
        def priority(q):
            row = predictions(q)
            same_cause = row[best]==row[rival]
            sizes = [0]*4
            for i in contenders:
                sizes[row[i]]+=1
            return same_cause,sum(v*v for v in sizes),repeats[q]
        q = min(QS,key=priority)
        row = predictions(q)
        if row[best]==row[rival]:
            return None
        observed = read(q)
        repeats[q]+=1
        for i,p in enumerate(row):
            misses[i]+=p!=observed
    return None


def simulate(case, scenario, seed, mode):
    base,changed,first = case
    anomaly = output(changed,first)
    truth = changed if scenario in ('change','both','burst') else base
    primary = changed if scenario in ('mimic','shared') else truth
    auxiliary = changed if scenario=='shared' else truth
    r1,r2 = Random(seed),Random(seed+100000)
    cost = [1,0]

    def read(q):
        cost[0]+=1
        if scenario=='stuck' and q==first:
            return anomaly
        y = output(primary,q)
        if scenario=='burst' and cost[0]<=5:
            return (y+1)%4
        if scenario in ('both','noise') and r1.random()<0.15:
            return (y+r1.randint(1,3))%4
        return y

    def audit(q):
        cost[1]+=1
        y = output(auxiliary,q)
        return (y+r2.randint(1,3))%4 if r2.random()<0.02 else y

    if mode=='strict':
        # Eliminate any inconsistent hypothesis; ask the same type of split.
        from phase8 import diagnose, localize
        label,used,options = diagnose(base,first,anomaly,read)
        result = (localize(options,used,read) if label=='rule'
                  else None if label=='unknown' else base)
    else:
        result = infer(base,first,anomaly,read,
                       None if mode=='solo' else audit,26 if mode=='full' else 8)
    if result is None:
        verdict = 'defer'
    elif result==truth:
        verdict = 'correct'
    elif result==base:
        verdict = 'missed'
    else:
        verdict = 'wrong_edit'
    assert base!=changed and cost[1]<=2
    return verdict,cost


def run():
    data = [case for case in cases(256,902) if case is not None]
    print('visible',len(data),'of 256; correct / wrong edit / missed change / defer, main + check, ms')
    for scene in ('glitch','stuck','change','noise','both','burst','mimic','shared'):
        for mode in ('strict','solo','checked','full'):
            start = perf_counter()
            rows = [simulate(c,scene,9000+i,mode) for i,c in enumerate(data)]
            ms = (perf_counter()-start)*1000/len(data)
            counts = Counter(v for v,_ in rows)
            avg = [sum(c[j] for _,c in rows)/len(data) for j in (0,1)]
            print(scene,mode,*(counts[k] for k in ('correct','wrong_edit','missed','defer')),
                  *(round(x,2) for x in avg),round(ms,3),flush=True)
            if scene in ('glitch','stuck','change'):
                assert not counts['wrong_edit'] and not counts['missed']


if __name__=='__main__':
    run()
