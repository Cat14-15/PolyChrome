"""Run with python -B experiments/genesis/benchmark.py. Standard library only."""
from itertools import product
from random import Random
from collections import Counter
from learn import audit, compile_library, execute, identify

DEPTH, BUDGET = 5, 6


def world(n, seed, swaps):
    rng = Random(seed)
    ids = rng.sample(range(10**7, 10**8), n*n)
    right = [i//n*n + (i+1)%n for i in range(n*n)]
    down = [(i+n)%(n*n) for i in range(n*n)]
    for edges in (right, down):
        for _ in range(swaps):
            a, b = rng.sample(range(n*n), 2)
            edges[a], edges[b] = edges[b], edges[a]
    # Button identities persist, but state names and connectivity change.
    order = ids.copy()
    rng.shuffle(order)
    table = {ids[i]: tuple(ids[j] for j in
             (right[i], down[i], right.index(i), down.index(i)))
             for i in range(n*n)}
    return {s:table[s] for s in order}


def run():
    # Every length-5 string, removing adjacent inverse pairs in the test
    # generator only. Neither the inverse pairs nor length 5 are told to identify.
    tasks = [p for p in product(range(4), repeat=DEPTH)
             if all(abs(a-b) != 2 for a,b in zip(p,p[1:]))]
    print('tasks per seed:', len(tasks))
    stats = {}
    challenge, costs = Counter(), Counter()
    for seed in (17, 43, 89):
        plain = world(4, seed, 0)
        twisted = world(4, seed+100, 2)
        # Choose a calibration world before seeing any mystery-button answers.
        # Costs three simulated tables and three enumerations, reused across tasks.
        candidates = [compile_library([world(4,seed+100,n)],DEPTH) for n in (1,2,3)]
        choice = max(range(3), key=lambda j:len(candidates[j][1]))
        print('seed',seed,'behaviors', [len(c[1]) for c in candidates], 'chosen swaps/axis',choice+1)
        labs = [plain, twisted, world(4,seed+100,choice+1)]
        libraries = {key:compile_library([labs[i] for i in key], DEPTH)
                     for key in [(0,), (1,), (0,1)]}
        libraries[(2,)] = candidates[choice]
        test = world(7, seed+200, 5)
        if seed == 17:
            print('distinct behaviors:', {k:len(v[1]) for k,v in libraries.items()})
        for task_id, target in enumerate(tasks):
            for key, library in libraries.items():
                def ask(i, s):
                    return execute(labs[key[i]], s, target)
                for mode in ('random', 'active'):
                    name = (key, mode)
                    data = stats.setdefault(name, Counter())
                    word, trace = identify(library, ask, mode, BUDGET, seed*1000+task_id)
                    data['n'] += 1
                    data['questions'] += len(trace)
                    if word is None:
                        data['abstain'] += 1
                        continue
                    assert all(execute(labs[key[i]],s,word)==y for i,s,y,_ in trace)
                    correct = sum(execute(test,s,word)==execute(test,s,target) for s in test)
                    data['states'] += correct
                    data['exact'] += correct == len(test)
                    data['wrong'] += correct != len(test)
                    if key == (2,) and mode == 'active':
                        verdict, extra = audit(labs[2], ask, word, trace)
                        assert verdict == 'verified'
                        costs['regular'] += len(trace)+extra
            # Negative control: exception in just one calibration state.
            # Pick it independently of the learner's probe choices.
            table = labs[2]
            rare = list(table)[task_id % len(table)]
            def changed(_, s):
                y = execute(table, s, target)
                return table[y][0] if s == rare else y
            if changed(0,rare) == execute(table,rare,target):
                continue
            word, trace = identify(libraries[(2,)], changed, 'active', BUDGET, seed)
            challenge['touched'] += any(s == rare for _,s,_,_ in trace)
            verdict, extra = audit(table, changed, word, trace)
            costs[verdict] += 1
            costs['exception'] += len(trace)+extra
            costs['exception_count'] += 1
            if word is None:
                challenge['abstain'] += 1
            elif all(execute(table,s,word)==changed(0,s) for s in table):
                challenge['exact'] += 1
            else:
                challenge['wrong'] += 1
    for name,d in stats.items():
        n = d['n']
        assert d['exact']+d['wrong']+d['abstain']==n
        print(name, 'exact/wrong/abstain', d['exact'],d['wrong'],d['abstain'],
              'mean queries %.3f'% (d['questions']/n),
              'state accuracy %.2f%%'% (100*d['states']/(n*49)))
    print('single-state exception:',dict(challenge))
    assert costs['counterexample']==challenge['wrong']
    print('audit:',dict(costs), 'mean queries regular/exception',
          costs['regular']/stats[((2,),'active')]['n'], costs['exception']/costs['exception_count'])
    # Two orderings are indistinguishable on the flat torus.
    a, b = (0,1), (1,0)
    assert all(execute(plain,s,a)==execute(plain,s,b) for s in plain)
    witnesses = [s for s in twisted if execute(twisted,s,a)!=execute(twisted,s,b)]
    assert witnesses
    print('order witnesses (last lab):',len(witnesses),'of',len(twisted))


if __name__ == '__main__':
    run()
