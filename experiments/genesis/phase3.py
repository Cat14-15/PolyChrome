"""Induce reusable spans and programs from shuffled whole-command transitions."""
from collections import Counter, defaultdict
from itertools import permutations, product
from functools import lru_cache
from random import Random
import re
from phase2 import FORMS, WORDS, ORDERS, apply, key, tables


def families(texts):
    # Words that replace one another in many identical left/right contexts.
    slots = defaultdict(set)
    for text in texts:
        for i in range(len(text)):
            for j in range(i+1, len(text)+1):
                if i or j<len(text):
                    slots[text[:i], text[j:]].add(text[i:j])
    links = Counter()
    for g in slots.values():
        if len(g)>=3:
            links.update(permutations(sorted(g),2))
    neighbors = defaultdict(set)
    for (a,b),n in links.items():
        if n>=3:
            neighbors[a].update((a,b))
    groups = [g for g in neighbors.values() if len(g)>=3]
    # A repeated group can be observed in overlapping subsets of examples.
    merged = []
    for g in sorted(groups, key=lambda g: (-len(g),sorted(g))):
        for cluster in merged:
            if len(cluster & g)>=2:
                cluster.update(g)
                break
        else:
            merged.append(g.copy())
    return merged


def parse(text, vocab):
    matches = []
    start = 0
    while start<len(text):
        found = next((word for word in vocab if text.startswith(word,start)),None)
        if found is not None:
            matches.append((start,found))
            start += len(found)
        else:
            start += 1
    if len(matches)!=2:
        return None
    (i,a),(j,b) = matches
    return (text[:i],text[i+len(a):j],text[j+len(b):]), (a,b)


def discover(texts):
    # Reward coverage by repeated two-slot frames. Penalize vocabulary and
    # uncovered material. Greedily fit families without language identifiers.
    remaining, vocab = set(texts), []
    candidates = families(texts)
    while remaining:
        best, winner = 0, None
        for family in candidates:
            words = sorted(family,key=lambda w:(-len(w),w))
            rx = re.compile('|'.join(map(re.escape,words)))
            frames = defaultdict(list)
            for text in remaining:
                frame = tuple(rx.split(text))
                if len(frame)==3:
                    frames[frame].append(text)
            covered = {t for group in frames.values() if len(group)>=3 for t in group}
            gain = sum(len(t)-2 for t in covered)-sum(map(len,words))
            gain -= sum(2+sum(map(len,f)) for f in frames)
            if gain>best:
                best, winner = gain,(words,covered)
        if not winner:
            break
        words, covered = winner
        vocab.extend(words)
        remaining -= covered
    return sorted(set(vocab),key=lambda w:(-len(w),w))


def fit(rows):
    vocab = discover([t for t,_ in rows])
    groups = defaultdict(list)
    for text, effect in rows:
        result = parse(text,vocab)
        if result:
            frame, pair = result
            groups[frame].append((pair,effect))
    # Find cases where replacing just one span leaves the whole effect
    # invariant. They expose the other span's transition without a word list.
    votes = defaultdict(Counter)
    for group in groups.values():
        for i in range(2):
            effects = defaultdict(set)
            for pair,effect in group:
                effects[pair[i]].add(effect)
            if len(set.union(*effects.values()))>1 and all(len(v)==1 for v in effects.values()):
                for word,values in effects.items():
                    votes[word][next(iter(values))] += 1
    lex = {w:next(iter(v)) for w,v in votes.items() if len(v)==1}
    rules = {}
    for frame,group in groups.items():
        choices = set(p for n in range(3) for p in product(range(2),repeat=n))
        for pair,effect in group:
            if any(w not in lex for w in pair):
                continue
            states = range(len(effect))
            ops = [lex[w] for w in pair]
            choices = {p for p in choices if all(apply(ops,s,p)==effect[s] for s in states)}
        if len(choices)==1:
            rules[frame] = choices.pop()
    return vocab,lex,rules


def predict(model,text):
    vocab,lex,rules = model
    result = parse(key(text),vocab)
    if not result:
        return None
    frame,pair = result
    if frame not in rules or any(w not in lex for w in pair):
        return None
    return tuple(lex[pair[i]] for i in rules[frame])


def readings(model,text):
    """All distinct action sequences licensed by the induced binary grammar."""
    _,lex,rules = model
    @lru_cache(None)
    def visit(s):
        found = {(lex[s],)} if s in lex else set()
        for (pre,sep,post),order in rules.items():
            if not s.startswith(pre) or not s.endswith(post):
                continue
            middle = s[len(pre):len(s)-len(post)]
            for j in range(1,len(middle)-len(sep)):
                if not middle.startswith(sep,j):
                    continue
                left = visit(middle[:j])
                if not left:
                    continue
                for pair in product(left,visit(middle[j+len(sep):])):
                    found.add(tuple(a for i in order for a in pair[i]))
        return found
    return visit(key(text))


def dataset(seed, exclude=()):
    env = tables(4)
    train, test = [], []
    rng = Random(seed)
    for lang,words in WORDS.items():
        ids = rng.sample(range(len(words)),len(words))
        for a,b in permutations(ids,2):
            for form,order in zip(FORMS[lang],ORDERS):
                text = key(form.format(words[a],words[b]))
                program = tuple((a,b)[i] for i in order)
                if (ids.index(a)+1)%len(ids)==ids.index(b):
                    test.append((text,program))
                elif order not in exclude:
                    train.append((text,tuple(apply(env,s,program) for s in range(16))))
    rng.shuffle(train)
    assert not set(t for t,_ in train)&set(t for t,_ in test)
    return train,test


def score(model,test):
    signature = tables(4)
    mapping = {v:i for i,v in enumerate(signature)}
    env = tables(7)
    exact = states = abstain = 0
    for text,expected in test:
        out = predict(model,text)
        if out is None:
            abstain+=1
            continue
        actual = tuple(mapping.get(t,-1) for t in out)
        exact += actual==expected
        states += -1 not in actual and all(apply(env,s,actual)==apply(env,s,expected) for s in range(49))
    return len(test),exact,states,abstain


def mixed_cases():
    for lang,first,second in permutations(WORDS,3):
        for form,order in zip(FORMS[lang],ORDERS):
            for a,b in permutations(range(6),2):
                yield form.format(WORDS[first][a],WORDS[second][b]),tuple((a,b)[i] for i in order)


def nested(model):
    # The same surface can permit different bracketings. Score against all
    # possible two-step derivations instead of the generator's arbitrary choice.
    reference = defaultdict(set)
    for lang,words in WORDS.items():
        for i,j in product(range(5),repeat=2):
            outer, inner = FORMS[lang][i],FORMS[lang][j]
            for a,b,c in permutations(range(6),3):
                def join(op,x,y):
                    return tuple(k for slot in ORDERS[op] for k in (x,y)[slot])
                l = outer.format(inner.format(words[a],words[b]),words[c])
                r = outer.format(words[a],inner.format(words[b],words[c]))
                reference[key(l)].add(join(i,join(j,(a,),(b,)),(c,)))
                reference[key(r)].add(join(i,(a,),join(j,(b,),(c,))))
    mapping = {v:i for i,v in enumerate(tables(4))}
    counts = Counter()
    for text,expected in reference.items():
        result = {tuple(mapping.get(t,-1) for t in seq) for seq in readings(model,text)}
        if result!=expected:
            counts['mismatch']+=1
        elif len(result)==1:
            counts['single']+=1
        else:
            counts['ambiguous']+=1
    return counts


def run():
    truth = {key(w) for words in WORDS.values() for w in words}
    for seed in (17,43,89):
        train,test = dataset(seed)
        model = fit(train)
        vocab,lex,rules = model
        print('seed',seed,'train',len(train),'spans',len(vocab),'correct spans',
              len(set(vocab)&truth),'effects',len(set(lex.values())),'rules',len(rules),
              'test (n,exact,world,abstain)',score(model,test))
    print('mixed',score(model,list(mixed_cases())))
    print('nested',dict(nested(model)))
    for text in ('왼쪽 이동 대신 축 교환 다음 원점 복귀',
                 '왼쪽 이동 다음 축 교환 전에 원점 복귀',
                 '왼쪽 이동 말고 원점 복귀'):
        print(text,sorted(tuple(WORDS['ko'][tables(4).index(t)] for t in seq)
                          for seq in readings(model,text)))
    for exclude in [((0,),),((0,),(1,))]:
        train,test = dataset(17,exclude)
        test = [(t,p) for t,p in test if len(p)!=1]
        ablated = fit(train)
        print('exclude',exclude,'spans',len(ablated[0]),'grounded',len(ablated[1]),
              score(ablated,test))
    # Same sample count as the last ablation, but retain both one-slot forms.
    train,_ = dataset(17,((0,1),()))
    control = fit(train)
    shared = [(key(forms[1].format(WORDS[lang][a],WORDS[lang][b])),(b,a))
              for lang,forms in FORMS.items() for a,b in permutations(range(6),2)
              if key(forms[1].format(WORDS[lang][a],WORDS[lang][b])) in dict(test)]
    print('same count',len(train),'grounded',len(control[1]),'shared reverse',
          'with projections',score(control,shared),'without',score(ablated,shared))


if __name__=='__main__':
    run()
