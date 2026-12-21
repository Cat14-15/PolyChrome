"""Exhaustive, partial-observation action recovery. Python 3.11, no packages."""
from collections import Counter
from itertools import product
from random import Random
from statistics import mean
from time import perf_counter


STATES = range(4)
INITIAL = (('AA', 0), ('AB', 1), ('BA', 2))
BUDGET = 6  # additional queries


def predict(world, query):
    word, state = query
    for op in word:
        state = world[state + (4 if op == 'B' else 0)]
    return state


def build():
    # An unconstrained function on four states has 4**4 possible tables.
    worlds = list(product(STATES, repeat=8))
    columns = {}
    for n in (2,3):
        for letters in product('AB', repeat=n):
            for state in STATES:
                q = (''.join(letters),state)
                columns[q] = bytes(predict(w,q) for w in worlds)
    return worlds,columns


def choose(pool, available, columns, rng):
    # No hidden answers are available here. Both methods skip constant tests.
    # The random policy samples uniformly among informative questions.
    if rng is not None:
        available = list(available)
        rng.shuffle(available)
    best, best_cost = None,len(pool)**2
    for q in available:
        col = columns[q]
        if rng is not None:
            first = col[pool[0]]
            if any(col[i]!=first for i in pool):
                return q
            continue
        counts = [0]*4
        for i in pool:
            counts[col[i]] += 1
        cost = sum(c*c for c in counts)
        if cost < best_cost:
            best, best_cost = q,cost
    return best


def inspect_ties(pool, intermediate):
    """Count the intermediate observations needed after final states run out."""
    work = [(pool,0)]
    hist = Counter()
    while work:
        group,depth = work.pop()
        if len(group)==1:
            hist[depth]+=1
            continue
        q = choose(group,tuple(intermediate),intermediate,None)
        assert q is not None
        children = [[] for _ in STATES]
        for i in group:
            children[intermediate[q][i]].append(i)
        work.extend((c,depth+1) for c in children if c)
    return hist


def evaluate(columns, max_length, seed=None):
    # Compute each distinct observation history once. Branch over *all*
    # possible observations, weighted by the number of worlds in the branch.
    rng = None if seed is None else Random(seed)
    choices = tuple(q for q in columns if len(q[0])<=max_length and q not in INITIAL)
    n = len(next(iter(columns.values())))
    work = [(list(range(n)), choices, -len(INITIAL),0)]
    resolved, undecidable = Counter(),Counter()
    total_actions = 0
    while work:
        pool, remaining, depth, actions = work.pop()
        if depth>=0 and len(pool)==1:
            resolved[depth] += 1
            total_actions += actions
            continue
        if depth<0:
            q = INITIAL[depth]
        else:
            q = choose(pool,remaining,columns,rng)
            if q is None:
                undecidable[len(pool)] += len(pool)
                continue
        col = columns[q]
        children = [[] for _ in STATES]
        for i in pool:
            children[col[i]].append(i)
        rest = tuple(t for t in remaining if t!=q)
        work.extend((child,rest,depth+1,actions+(len(q[0]) if depth>=0 else 0))
                    for child in children if child)
    total = resolved.total()
    assert total + undecidable.total()==n
    return (sum(v for d,v in resolved.items() if d<=BUDGET),total,
            sum(d*v for d,v in resolved.items())/total, max(resolved),max(undecidable,default=0),
            total_actions/total)


def run():
    start = perf_counter()
    worlds,columns = build()
    print('worlds',len(worlds),'query columns',len(columns),'build seconds',round(perf_counter()-start,3))
    for length in (2,3):
        # Independent reference: even observing every allowed query cannot
        # distinguish two worlds with the same complete response vector.
        allowed = [col for q,col in columns.items() if len(q[0])<=length]
        groups = Counter(zip(*allowed))
        ceiling = sum(size==1 for size in groups.values())
        print('length <=',length,'identifiable',ceiling,'indistinguishable',len(worlds)-ceiling)
        for name,seeds in [('active',[None]),('random',[17,43,89,137,211])]:
            start = perf_counter()
            results = [evaluate(columns,length,s) for s in seeds]
            elapsed = (perf_counter()-start)/len(results)
            assert all(r[1]==ceiling for r in results)
            print(name,'within budget',mean(r[0] for r in results),
                  'range',min(r[0] for r in results),max(r[0] for r in results),
                  'mean extra to unique',round(mean(r[2] for r in results),3),
                  'mean extra actions',round(mean(r[5] for r in results),3),
                  'worst',max(r[3] for r in results),'largest tie',results[0][4],
                  'seconds per tree',round(elapsed,3))
    # A one-step measurement is explicitly stronger than a final-only query.
    # This oracle is only exposed to the second-stage experiment.
    intermediate = {(op,s):bytes(predict(w,(op,s)) for w in worlds)
                    for op in 'AB' for s in STATES}
    ties = {}
    for i,signature in enumerate(zip(*columns.values())):
        if groups[signature]>1:
            ties.setdefault(signature,[]).append(i)
    hist = Counter()
    for pool in ties.values():
        hist.update(inspect_ties(pool,intermediate))
    assert hist.total()==len(worlds)-ceiling
    print('intermediate reads for tied worlds',sorted(hist.items()),
          'mean',round(sum(k*v for k,v in hist.items())/hist.total(),3))
    # If two actions both collapse to 0 after any two steps, longer
    # sequences cannot distinguish a hidden transient at state 3.
    x = (0,)*8
    y = (0,0,0,1,0,0,0,0)
    assert all(predict(x,q)==predict(y,q) for q in columns)
    assert predict(x,('A',3))!=predict(y,('A',3))


if __name__=='__main__':
    run()
