"""Genesis 8: diagnose a surprising observation before updating a known rule."""
from collections import Counter
from random import Random
from phase6 import queries, output

QS = queries(4)
BUDGET = 3


def edits(world):
    for cell, old in enumerate(world):
        for new in range(4):
            if new != old:
                yield world[:cell]+(new,)+world[cell+1:]


def diagnose(base, first, unexpected, read, independent=None):
    # Hypotheses: a one-off glitch, a fault on one query, or one edited cell.
    # State labels are stable, each diagnostic query starts from a reset.
    hypotheses = [('glitch',base), ('sensor',base)]
    hypotheses += [('rule',w) for w in edits(base) if output(w,first)==unexpected]

    def predicted(h,q):
        return unexpected if h[0]=='sensor' and q==first else output(h[1],q)

    used = set()
    for _ in range(BUDGET):
        if len({kind for kind,_ in hypotheses})<=1:
            break
        # Count separated pairs of *different causes*, ignoring distinctions
        # between two candidate edits that both imply the same diagnosis.
        def gain(q):
            answers = [predicted(h,q) for h in hypotheses]
            return sum(answers[i]!=answers[j] and a[0]!=b[0]
                       for i,a in enumerate(hypotheses) for j,b in enumerate(hypotheses[:i]))
        q = max((q for q in QS if q not in used),key=gain)
        if not gain(q):
            break
        used.add(q)
        y = read(q)
        hypotheses = [h for h in hypotheses if predicted(h,q)==y]
    kinds = {kind for kind,_ in hypotheses}
    label = next(iter(kinds)) if len(kinds)==1 else 'unknown'
    if independent is not None and label=='rule' and independent(first)!=unexpected:
        label = 'unknown'
    return label,used,[w for _,w in hypotheses]


def localize(options,used,read):
    # Only propose a concrete edit after separating the remaining tables.
    for _ in range(BUDGET):
        if len(options)<=1:
            break
        def cost(q):
            return sum(n*n for n in Counter(output(w,q) for w in options).values())
        q = min((q for q in QS if q not in used),key=cost)
        if cost(q)==len(options)**2:
            break
        used.add(q)
        y = read(q)
        options = [w for w in options if output(w,q)==y]
    return options[0] if len(options)==1 else None


def cases(n,seed):
    rng = Random(seed)
    for _ in range(n):
        base = tuple(rng.randrange(4) for _ in range(8))
        changed = rng.choice(list(edits(base)))
        affected = [q for q in QS if output(base,q)!=output(changed,q)]
        if not affected:
            yield None
            continue
        first = rng.choice(affected)
        yield base,changed,first


def run():
    totals = Counter()
    for case in cases(1024,802):
        if case is None:
            totals['invisible']+=1
            continue
        base,changed,first = case
        y = output(changed,first)
        totals['visible']+=1
        for truth in ('glitch','sensor','rule','mimic'):
            # All four give exactly the same first surprising answer.
            def read(q):
                if truth=='sensor' and q==first:
                    return y
                return output(changed if truth in ('rule','mimic') else base,q)
            def trusted(q):
                return output(changed if truth=='rule' else base,q)
            repeat = 'rule' if all([read(first)==y for _ in range(BUDGET)]) else 'glitch'
            label,used,options = diagnose(base,first,y,read)
            totals[truth,'repeat change'] += repeat=='rule'
            totals[truth,label]+=1
            totals[truth,'cost']+=len(used)
            if truth!='mimic':
                assert label in (truth,'unknown')
            if label=='rule':
                totals[truth,'unique edit']+=len(options)==1
                checked,_,_ = diagnose(base,first,y,read,trusted)
                totals[truth,'confirmed']+=checked=='rule'
                if checked=='rule':
                    before = len(used)
                    proposed = localize(options,used,read)
                    totals['extra']+=len(used)-before
                    if proposed is not None:
                        assert proposed==changed
                        totals['localized']+=1
    print('visible',totals['visible'],'invisible',totals['invisible'])
    for truth in ('glitch','sensor','rule','mimic'):
        print(truth,{k:totals[truth,k] for k in
              ('repeat change','glitch','sensor','rule','unknown','unique edit','confirmed')},
              'mean extra',round(totals[truth,'cost']/totals['visible'],3))
    assert totals['rule','rule']==totals['mimic','rule']
    assert totals['mimic','confirmed']==0
    print('localized',totals['localized'],'extra queries',totals['extra'])


if __name__=='__main__':
    run()
