"""Discover invariant spans from whole commands and five output values."""
from phase41 import vocab,phrases,commands,Random,HERE,save,binary
from collections import defaultdict
from functools import lru_cache


def support(n,l,seed):
    # Matched pairs fix a single factor and vary the other four.
    rng=Random(seed+l)
    language=vocab(n)[l]
    choices=[list(range(start,start+len(v))) for start,v in zip((0,0,0,1,2),language)]
    for dim,values in enumerate(choices):
        for val in values:
            for _ in range(3):
                code=[rng.choice(c) for c in choices]
                code[dim]=val
                parts=phrases(language,code)
                rng.shuffle(parts)
                yield ' '.join(parts),tuple(code)


def learn(rows):
    common={}
    for text,code in rows:
        w=text.split()
        spans={tuple(w[i:j]) for i in range(len(w)) for j in range(i+1,len(w)+1)}
        for k in enumerate(code):
            if k in common:
                common[k]&=spans
            else:
                common[k]=spans.copy()
    rules={}
    for k,items in common.items():
        if items:
            longest=max(map(len,items))
            for tokens in items:
                if len(tokens)==longest:
                    rules.setdefault(tokens,set()).add(k)
    return {key:sorted(values) for key,values in sorted(rules.items())}


def parse(rules,text):
    w=text.casefold().strip(' .!').split()
    if not 5<=len(w)<=48:
        return None
    @lru_cache(None)
    def visit(i,used):
        if i==len(w):
            return {()} if used==31 else set()
        if used==31:
            return set()
        result=set()
        for end in range(i+1,len(w)+1):
            for k,v in rules.get(tuple(w[i:end]),()):
                if used&(1<<k):
                    continue
                for rest in visit(end,used|(1<<k)):
                    result.add(tuple(sorted(((k,v),)+rest)))
        return result
    found=visit(0,0)
    return tuple(v for k,v in found.pop()) if len(found)==1 else None


def export(rules):
    return {' '.join(k):v for k,v in rules.items()}


def fit(n,seed=4201):
    train=[list(support(n,l,seed)) for l in range(2)]
    rules={}
    for batch in train:
        rules.update(learn(batch))
    return rules,{s for batch in train for s,_ in batch}


def test(n):
    rules,seen=fit(n)
    correct=wrong=held=0
    for text,expected in commands(n):
        if text in seen:
            continue
        actual=parse(rules,text)
        if actual is None:
            held+=1
        elif actual==expected:
            correct+=1
        else:
            wrong+=1
    return dict(n=n,seen=len(seen),entries=len(rules),bytes=len(binary(export(rules))),
                correct=correct,wrong=wrong,held=held)


if __name__=='__main__':
    result=[test(n) for n in (2,4,8,16,32)]
    print(result)
    save(42,result)
