"""Partial transition tables and bounded sampling, with a uniqueness check.

Run with python -B experiments/genesis/phase6.py. Only the 4-state reference
uses a complete world index. The learner gets observations, never world IDs.
"""
from itertools import product
from random import Random
from time import perf_counter
from statistics import mean
from phase5 import INITIAL, BUDGET


def queries(n):
    return [(word, s) for d in (2,3) for word in product((0,n), repeat=d)
            for s in range(n)]


def output(table,q):
    word,s = q
    for offset in word:
        s = table[offset+s]
    return s


class Exhausted(Exception):
    pass


def matching(n, observations, rng, fuel):
    """Yield disjoint partial tables. A -1 denotes any of n destinations."""
    def visit(table):
        fuel[0] -= 1
        if fuel[0]<0:
            raise Exhausted
        while True:
            forced = False
            choice, shortest = None, 4
            for (word,s),y in observations.items():
                for pos,offset in enumerate(word):
                    cell = offset+s
                    if table[cell]<0:
                        left = len(word)-pos
                        if left==1:
                            table[cell] = y
                            forced = True
                        elif left<shortest:
                            choice,shortest = cell,left
                        break
                    s = table[cell]
                else:
                    if s!=y:
                        return
            if not forced:
                break
        if choice is None:
            yield table
            return
        values = list(range(n))
        if rng is not None:
            rng.shuffle(values)
        for value in values:
            child = table.copy()
            child[choice] = value
            yield from visit(child)
    yield from visit([-1]*(2*n))


def witness(n, observations, rng, fuel):
    cube = next(matching(n,observations,rng,fuel),None)
    if cube is None:
        raise ValueError('inconsistent observations')
    return tuple(rng.randrange(n) if x<0 else x for x in cube)


def shortlist(n, observations, rng, fuel, k):
    # Search random branches, not a uniform posterior. A unique draw is
    # never sufficient evidence of uniqueness.
    samples = set()
    for _ in range(k):
        samples.add(witness(n,observations,rng,fuel))
    return samples


def split_query(n, candidates, available):
    best,score = None,len(candidates)**2
    for q in available:
        counts = [0]*n
        for table in candidates:
            counts[output(table,q)] += 1
        cost = sum(x*x for x in counts)
        if cost<score:
            best,score = q,cost
    return best


def certify(n, observations, first, available, fuel):
    """Find an alternative prediction or prove all legal outputs agree."""
    tied = False
    for cube in matching(n,observations,None,fuel):
        if tuple(cube)==first:
            continue
        tied = True
        # Any alternative to first must differ on some observed path or on
        # one of the free entries. Query only the free entries on that path.
        for q in available:
            word,s = q
            target = output(first,q)
            def differs(i,s):
                if i==len(word):
                    return s!=target
                cell = word[i]+s
                if cube[cell]>=0:
                    return differs(i+1,cube[cell])
                for value in range(n):
                    cube[cell] = value
                    found = differs(i+1,value)
                    cube[cell] = -1
                    if found:
                        return True
                return False
            if differs(0,s):
                return 'ask',q
    return ('tie',None) if tied else ('unique',first)


def decide(n,observations,available,rng,k,fuel,samples):
    if k>0:
        samples = shortlist(n,observations,rng,fuel,k)
    elif len(samples)<2:
        # Reuse survivors; refresh in one traversal only when the pool dries up.
        # Sample free cells cheaply; fully constrained leaves add one witness.
        free = False
        for cube in matching(n,observations,rng,fuel):
            free |= -1 in cube
            for _ in range(-k if -1 in cube else 1):
                samples.add(tuple(rng.randrange(n) if x<0 else x for x in cube))
                if len(samples)>=-k:
                    break
            if len(samples)>=-k:
                break
        else:
            if not samples:
                raise ValueError('inconsistent observations')
            if len(samples)==1 and not free:
                return 'unique',min(samples)
    q = split_query(n,samples,available)
    if q is not None:
        return 'ask',q
    return certify(n,observations,min(samples),available,fuel)


def reference():
    """Bit-set index, independent of partial-table search. Not used for n>4."""
    n = 4
    qs = queries(n)
    data = {q:[bytearray(8192) for _ in range(n)] for q in qs}
    for i,t in enumerate(product(range(n), repeat=2*n)):
        for q in qs:
            data[q][output(t,q)][i//8] |= 1<<(i%8)
    return {q:tuple(int.from_bytes(b,'little') for b in masks) for q,masks in data.items()}


def full_decide(pool,index,available):
    if pool.bit_count()==1:
        i = pool.bit_length()-1
        return 'unique',tuple((i>>(2*j))&3 for j in reversed(range(8)))
    best,score = None,pool.bit_count()**2
    for q in available:
        cost = sum((pool&m).bit_count()**2 for m in index[q])
        if cost<score:
            score,best = cost,q
    return ('tie',None) if best is None else ('ask',best)


def trial(n, target, seed, k, index=None):
    rng = Random(seed)
    initial = [(tuple(0 if c=='A' else n for c in word),s) for word,s in INITIAL]
    observations = {q:output(target,q) for q in initial}
    available = [q for q in queries(n) if q not in observations]
    if index is not None:
        pool = (1<<65536)-1
        for q,y in observations.items():
            pool &= index[q][y]
    fuel = [100_000]
    samples = set()
    for count in range(len(available)+1):
        try:
            if index is not None:
                status,value = full_decide(pool,index,available)
            else:
                status,value = decide(n,observations,available,rng,k,fuel,samples)
        except Exhausted:
            return 'timeout',count
        if status!='ask':
            if status=='unique':
                assert value==target, (target,value)
            return status,count
        available.remove(value)
        observations[value] = output(target,value)
        if index is not None:
            pool &= index[value][observations[value]]
        elif k<0:
            samples = {t for t in samples if output(t,value)==observations[value]}
    raise AssertionError('asked more questions than available')


def run():
    start = perf_counter()
    index = reference()
    print('index seconds',round(perf_counter()-start,3))
    for n,size in [(4,256),(8,16)]:
        rng = Random(602+n)
        worlds = [tuple(rng.randrange(n) for _ in range(2*n)) for _ in range(size)]
        print('n',n,'possible',n**(2*n),'tested',size)
        for k in ([0,1,8,24,-8,-24] if n==4 else [8,-8,-24]):
            start = perf_counter()
            results = [trial(n,t,3000+i,k,None if k else index) for i,t in enumerate(worlds)]
            ms = (perf_counter()-start)*1000/size
            if not k:
                baseline = [s for s,_ in results]
            elif n==4:
                assert [s for s,_ in results]==baseline
            resolved = [c for s,c in results if s=='unique']
            print('k',k,'within6',sum(c<=BUDGET for c in resolved),'unique',len(resolved),
                  'tie',sum(s=='tie' for s,_ in results),'timeout',sum(s=='timeout' for s,_ in results),
                  'extra',round(mean(resolved),3) if resolved else '-','ms/world',round(ms,3),flush=True)


if __name__=='__main__':
    run()
