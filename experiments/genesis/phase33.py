"""Create only the span-to-output edges that participate in the current input."""
from phase32 import np,discover,examples,weights,combine,scan,norm,classify,validation,save
from phase28 import veto
from statistics import median
from timeit import repeat


def index(tokens):
    root={}
    for i,t in enumerate(tokens):
        node=root
        for ch in t:
            node=node.setdefault(ch,{})
        node[None]=i
    return root


def route(root,s):
    for start in range(len(s)):
        node=root
        for end in range(start,len(s)):
            node=node.get(s[end])
            if node is None:
                break
            if None in node:
                yield start,end+1,node[None]


def policy(pred,margin,text,cut):
    if veto(text) or pred=='other' or pred[-1]=='1':
        return 'blocked'
    if margin<=cut:
        return 'uncertain'
    return pred


def tune(rows):
    def score(cut):
        ok=bad=0
        for text,y,p,m in rows:
            decision=policy(p,m,text,cut)
            if decision.isdigit():
                if y==decision:
                    ok+=1
                else:
                    bad+=1
        return bad,-ok,cut
    return min(score(c/100) for c in range(101))


def bench(fn,inputs):
    return round(median(repeat(lambda:[fn(t) for t in inputs],number=4,repeat=5))*1e6/4/len(inputs),2)


def prepare():
    tokens,hist,total=discover(list(examples()))
    w=weights(hist,total)
    root=index(tokens)
    plans=[]
    for method in ('sum','max','compete'):
        rows=[]
        for text,y in validation():
            s=norm(text)
            active=sorted(route(root,s),key=lambda m:m[2])
            assert active==list(scan(tokens,s))
            p,m=classify(combine(active,w,len(s),method))
            rows.append((text,y,p,m))
        plans.append((*tune(rows),method))
    best=min(plans,key=lambda p:(p[0],p[1],('sum','max','compete').index(p[3])))
    return tokens,hist,total,root,w,plans,best


if __name__=='__main__':
    tokens,_,_,root,w,plans,best=prepare()
    texts=[norm(t) for t,_ in validation()]
    def score(s,active):
        return classify(combine(sorted(active,key=lambda m:m[2]),w,len(s),best[3]))
    full=lambda s:score(s,scan(tokens,s))
    active=lambda s:score(s,route(root,s))
    assert all(full(s)==active(s) for s in texts)
    report=dict(grid=plans,selected=best,full_us=bench(full,texts),active_us=bench(active,texts),
                avg_active=sum(len({i for _,_,i in route(root,s)}) for s in texts)/len(texts),available=len(tokens))
    print(report)
    save(33,report)
