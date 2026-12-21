"""Unreliable observations: compare strict, repeated and bounded-error filtering."""
from collections import Counter
from random import Random
from statistics import mean
from time import perf_counter
from phase6 import INITIAL, full_decide, output, reference

ALL = (1 << 65536)-1
FIRST = [(tuple(0 if c=='A' else 4 for c in word),s) for word,s in INITIAL]


def update(layers, mask):
    # Work backwards so the same observation never incurs two strikes.
    for i in reversed(range(1,len(layers))):
        layers[i] = (layers[i] & mask) | (layers[i-1] & ~mask)
    layers[0] &= mask


def infer(index, observe, mode):
    layers = [ALL]+[0]*{'strict':0,'repeat':0,'recover':1,'recover2':2}[mode]
    for step in range(100):
        pool = 0
        for layer in layers:
            pool |= layer
        if not pool:
            return 'conflict',None
        if step<len(FIRST):
            q = FIRST[step]
        else:
            status,q = full_decide(pool,index,index)
            if status!='ask':
                return status,q
        y = observe(q)
        if mode=='repeat':
            z = observe(q)
            if z!=y:
                w = observe(q)
                if w not in (y,z):
                    return 'conflict',None
                y = w
        mask = index[q][y]
        update(layers,mask)
    return 'budget',None


def trial(index,world,mode,errors):
    calls = 0
    def observe(q):
        nonlocal calls
        calls += 1
        return (output(world,q)+errors.get(calls,0))%4
    status,value = infer(index,observe,mode)
    if status=='unique':
        status = 'correct' if value==world else 'wrong'
    return status,calls


def run():
    index = reference()
    rng = Random(606)
    worlds = [tuple(rng.randrange(4) for _ in range(8)) for _ in range(256)]
    cases = [[{}, {rng.randint(1,3):rng.randint(1,3)}, {1:1,2:1}] for w in worlds]
    for scenario,name in enumerate(('clean','one','two')):
        for mode in ('strict','repeat','recover','recover2'):
            start = perf_counter()
            results = [trial(index,w,mode,e[scenario]) for w,e in zip(worlds,cases)]
            ms = 1000*(perf_counter()-start)/len(worlds)
            counts = Counter(s for s,_ in results)
            print(name,mode,dict(counts),'calls',round(mean(c for _,c in results),3),
                  'ms',round(ms,3),flush=True)
            if scenario==0 and mode=='strict':
                truth = [s for s,_ in results]
            if (scenario<=1 and mode!='strict') or mode=='recover2':
                assert [s for s,_ in results]==truth


if __name__=='__main__':
    run()
