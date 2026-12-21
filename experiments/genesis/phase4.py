"""Recover deterministic actions from their compositions, without singleton labels."""
from itertools import permutations, product
from collections import defaultdict
from random import Random
from phase2 import FORMS, WORDS, key, tables
from phase3 import discover, parse, score, fit


def compose(a,b):
    """Execute a, then b."""
    return tuple(b[t] for t in a)


def solve(pairs, limit=2):
    """Return up to limit distinct exact factorizations of a partial table."""
    names = sorted({w for p in pairs for w in p})
    states = range(len(next(iter(pairs.values()))))
    cells = list(product(names,states))
    # For a -> b -> c, X_c[P_ab(s)] == P_bc[X_a(s)].
    # These unary maps between unknown cells require no triple observations.
    links = []
    for (a,b),ab in pairs.items():
        for c in names:
            if (b,c) in pairs:
                links.extend(((a,s),(c,z),pairs[b,c]) for s,z in enumerate(ab))

    def narrow(d):
        while True:
            old = sum(map(len,d.values()))
            for u,v,f in links:
                if u==v:
                    d[u] = {x for x in d[u] if f[x]==x}
                else:
                    d[u] = {x for x in d[u] if f[x] in d[v]}
                    d[v] &= {f[x] for x in d[u]}
                if not d[u] or not d[v]:
                    return False
            for (a,b),ab in pairs.items():
                for s,z in enumerate(ab):
                    candidates = {t for t in d[a,s] if z in d[b,t]}
                    if not candidates:
                        return False
                    d[a,s] = candidates
                    if len(candidates)==1:
                        d[b,next(iter(candidates))] = {z}
            if old==sum(map(len,d.values())):
                return True

    answers = []
    def search(d):
        if not narrow(d):
            return
        split = min((p for p in cells if len(d[p])>1),key=lambda p:len(d[p]),default=None)
        if split is None:
            ans = {w:tuple(next(iter(d[w,s])) for s in states) for w in names}
            if all(compose(ans[a],ans[b])==row for (a,b),row in pairs.items()):
                answers.append(ans)
            return
        for x in sorted(d[split]):
            # Sets modified by intersection must not alias sibling branches.
            child = {p:values.copy() for p,values in d.items()}
            child[split] = {x}
            search(child)
            if len(answers)>=limit:
                return
    search({p:set(states) for p in cells})
    return answers


def recover(rows):
    vocab = discover([t for t,_ in rows])
    frames = defaultdict(dict)
    for text,effect in rows:
        frame,pair = parse(text,vocab)
        frames[frame][pair] = effect
    # Group by shared vocabulary, without language or order labels.
    groups = defaultdict(list)
    for frame,observations in frames.items():
        groups[frozenset(w for pair in observations for w in pair)].append(frame)
    lex,rules = {},{}
    for words,keys in groups.items():
        possible = []
        for orders in product(((0,1),(1,0)), repeat=len(keys)):
            pairs = {}
            for frame,order in zip(keys,orders):
                for pair,effect in frames[frame].items():
                    k = tuple(pair[i] for i in order)
                    if pairs.setdefault(k,effect)!=effect:
                        break
                else:
                    continue
                break
            else:
                for ans in solve(pairs):
                    possible.append((ans,dict(zip(keys,orders))))
        if len(possible)==1:
            ans,order = possible[0]
            lex.update(ans)
            rules.update(order)
    return vocab,lex,rules


def split(seed):
    # A held-out pair and its mirror are both absent in every language.
    rng = Random(seed)
    ids = rng.sample(range(6),6)
    held = {frozenset(ids[i:i+2]) for i in range(0,6,2)}
    env = tables(4)
    train,test = [],[]
    for lang,words in WORDS.items():
        for a,b in permutations(range(6),2):
            for form,program in zip(FORMS[lang][:2],((a,b),(b,a))):
                text = key(form.format(words[a],words[b]))
                if frozenset(program) in held:
                    test.append((text,program))
                else:
                    train.append((text,compose(*(env[i] for i in program))))
    rng.shuffle(train)
    return train,test


def symmetry():
    # Every pair is observable, yet adding 4 to all shifts is invisible mod 8.
    ops = {a:tuple((x+d)%8 for x in range(8)) for a,d in zip('abc',(1,2,3))}
    pairs = {(a,b):compose(ops[a],ops[b]) for a,b in product(ops,repeat=2)}
    solutions = solve(pairs,limit=100)
    print('ring solutions:',len(solutions))
    # Ask for a three-button outcome, never for an isolated button.
    def result(model,q):
        a,b,c,s = q
        return model[c][model[b][model[a][s]]]
    probes = product(ops,ops,ops,range(8))
    q = max(probes,key=lambda q:len({result(m,q) for m in solutions}))
    keep = [m for m in solutions if result(m,q)==result(ops,q)]
    print('probe',q,'predictions',[result(m,q) for m in solutions],'left',len(keep))
    assert len(solutions)==2 and keep==[ops]


def run():
    for seed in (17,43,89):
        rows,test = split(seed)
        model = recover(rows)
        expected = {key(word):tables(4)[i] for ws in WORDS.values() for i,word in enumerate(ws)}
        print(seed,len(rows),[len(v) for v in model],score(model,test),
              'prior',score(fit(rows),test),'correct tables',sum(model[1].get(w)==t for w,t in expected.items()))
        assert model[1]==expected and score(model,test)==(48,48,48,0)
    symmetry()


if __name__=='__main__':
    run()
