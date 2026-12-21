"""Grow a phrase program after counterexamples, then compile an equivalent trie."""
from phase42 import support,learn,parse,export,binary,commands,phrases,vocab,save,HERE,Random
from statistics import median
from timeit import repeat

MODEL=HERE/'phase43-rules.json'


def compile_rules(rules):
    root={}
    for phrase,outputs in rules.items():
        node=root
        for token in phrase:
            node=node.setdefault(token,{})
        node[None]=outputs
    return root


def fast(root,text):
    words=text.casefold().strip(' .!').split()
    if not 5<=len(words)<=48:
        return None
    stack=[(0,0,(0,)*5)]
    found=None
    while stack:
        start,bits,values=stack.pop()
        if bits==31:
            if start==len(words):
                if found is not None and values!=found:
                    return None
                found=values
            continue
        node=root
        for i in range(start,len(words)):
            node=node.get(words[i])
            if node is None:
                break
            for k,v in node.get(None,()):
                if not bits&(1<<k):
                    stack.append((i+1,bits|(1<<k),values[:k]+(v,)+values[k+1:]))
    return found


def stream(n,l,seed,count):
    rng=Random(seed+l)
    lang=vocab(n)[l]
    for _ in range(count):
        code=tuple(rng.randrange(a,a+len(v)) for a,v in zip((0,0,0,1,2),lang))
        parts=phrases(lang,code)
        rng.shuffle(parts)
        yield ' '.join(parts),code


def incremental(n,l,seed):
    rows=list(support(n,l,seed))[::3]
    rules=learn(rows)
    before=compile_rules(rules)
    root=before
    updates=0
    for text,expected in stream(n,l,seed+30,256):
        if fast(root,text)!=expected:
            rows.append((text,expected))
            rules=learn(rows)
            root=compile_rules(rules)
            updates+=1
    seen={s for s,c in rows}
    test=[(s,c) for s,c in stream(n,l,seed+60,1024) if s not in seen]
    hits=lambda t:sum(fast(t,s)==c for s,c in test)
    return rules,dict(before=hits(before),after=hits(root),total=len(test),updates=updates,train=len(seen))


def benchmark(f,items):
    return round(median(repeat(lambda:[f(s) for s in items],number=1,repeat=5))*1e6/len(items),2)


if __name__=='__main__':
    result=[]
    for n in (2,8,32):
        rules={}
        tests=[]
        for l in range(2):
            learned,stats=incremental(n,l,4301)
            rules.update(learned)
            tests.append(stats)
        root=compile_rules(rules)
        samples=[s for l in range(2) for s,c in stream(n,l,4401,512)]
        probes=samples+[s+' ?' for s in samples]+[s+' '+s for s in samples]
        assert all(parse(rules,s)==fast(root,s) for s in probes)
        assert all(fast(root,s) is None for s in probes[len(samples):])
        row=dict(n=n,tests=tests,bytes=len(binary(export(rules))),
            simple_us=benchmark(lambda t:parse(rules,t),samples),
            compiled_us=benchmark(lambda t:fast(root,t),samples))
        print(row)
        result.append(row)
    MODEL.write_bytes(binary(export(rules)))
    save(43,result)
