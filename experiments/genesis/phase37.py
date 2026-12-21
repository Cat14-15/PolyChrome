"""Discover reusable event/action fragments by swapping partner contexts."""
from phase36 import examples,code,dev,norm,CASES,save
from phase26 import HERE
from collections import defaultdict
import json

FILE=HERE/'phase37-rules.json'


def splits(text):
    words=norm(text).split()
    for i in range(1,len(words)):
        a,b=' '.join(words[:i]),' '.join(words[i:])
        yield a,b
        yield b,a


def infer_rules(rows):
    uses=defaultdict(set)
    for s,e,a in rows:
        for part,_ in splits(s):
            uses[part].add((e,a))
    candidates=[{},{}]
    for part,contexts in uses.items():
        for i in (0,1):
            labels={pair[i] for pair in contexts}
            if len(labels)==1 and len(contexts)>=2:
                candidates[i][part]=(next(iter(labels)),len(contexts))
    # A fragment survives only if a complementary span accounts for the rest.
    rules=[{},{}]
    for s,e,a in rows:
        choices=[]
        for left,right in splits(s):
            x,y=candidates[0].get(left),candidates[1].get(right)
            if x and y and x[0]==e and y[0]==a:
                choices.append((x[1]*y[1],left,right))
        if choices:
            _,l,r=max(choices)
            rules[0][l]=e
            rules[1][r]=a
    return rules


def parse(rules,text):
    event,action=rules
    possible={(event[a],action[b]) for a,b in splits(text) if a in event and b in action}
    if len(possible)!=1:
        return None
    e,a=possible.pop()
    return code(e,a) if a<5 else 'other'


def assess(rules,tests):
    answers=[(parse(rules,s),g) for s,g in tests]
    return dict(n=len(answers),exact=sum(a==g for a,g in answers),
                wrong=sum(a is not None and a!=g for a,g in answers))


if __name__=='__main__':
    rows=list(examples())
    rules=infer_rules(rows)
    FILE.write_text(json.dumps(rules,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    from phase26 import EVENTS,ACTIONS
    from phase29 import OTHER
    known={s for s,_,_ in rows}
    unseen={}
    for lang,events in enumerate(EVENTS):
        for e,variants in enumerate(events):
            for a,verbs in enumerate(ACTIONS[lang]):
                for event in variants:
                    for verb in verbs:
                        for text in (event+' '+verb,verb+' '+event):
                            if norm(text) not in known:
                                unseen[text]=code(e,a)
    result=dict(rules=list(map(len,rules)),bytes=FILE.stat().st_size,
        recombined=assess(rules,list(unseen.items())),development=assess(rules,list(dev())),
        previous=assess(rules,CASES))
    print(result)
    save(37,result)
