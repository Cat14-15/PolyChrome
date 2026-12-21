"""Induce two variable-depth decision trees, without a predefined layer count."""
from phase31 import examples,dev,norm,np,save,code
from phase25 import CASES
from collections import Counter
import json


def cues(text):
    s=' '+norm(text)+' '
    return {s[i:i+k] for k in range(1,6) for i in range(len(s)-k+1)}


def grow(rows):
    sets=[cues(s) for s,*_ in rows]
    freq=Counter(t for group in sets for t in group)
    terms=sorted([t for t,n in freq.items() if n>=6],key=lambda s:(len(s),s))
    x=np.array([[t in group for t in terms] for group in sets],dtype='f')
    def build(ids,y):
        hist=y[ids].sum(0)
        if np.count_nonzero(hist)==1:
            return int(hist.argmax())
        f=x[ids]
        a=f.T@y[ids]
        n=a.sum(1)
        valid=(n>=3)&(n<=len(ids)-3)
        if not valid.any():
            return int(hist.argmax())
        score=(a*a).sum(1)/np.maximum(1,n)+((hist-a)**2).sum(1)/np.maximum(1,len(ids)-n)
        idx=np.argmax(np.where(valid,score,-1))
        pick=f[:,idx]>0
        return [terms[idx],build(ids[~pick],y),build(ids[pick],y)]
    return [build(np.arange(len(rows)),np.eye(k,dtype='f')[[r[j] for r in rows]]) for j,k in ((1,4),(2,6))]


def run(trees,text):
    s=' '+norm(text)+' '
    out=[]
    count=0
    for node in trees:
        while isinstance(node,list):
            count+=1
            node=node[2 if node[0] in s else 1]
        out.append(node)
    return (code(*out) if out[1]!=5 else 'other'),count


def assess(trees,rows):
    pred=[run(trees,t) for t,y in rows]
    return dict(n=len(rows),exact=sum(p==g for (p,_),(_,g) in zip(pred,rows)),
                steps=[min(k for _,k in pred),sum(k for _,k in pred)/len(rows),max(k for _,k in pred)])


if __name__=='__main__':
    rows=list(examples())
    trees=grow(rows)
    result=dict(train=assess(trees,[(s,code(e,a) if a<5 else 'other') for s,e,a in rows]),
                development=assess(trees,list(dev())),previous=assess(trees,CASES))
    print(result)
    save(36,dict(result,trees=trees))
