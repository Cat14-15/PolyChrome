"""Synthesize integer motion expressions from displaced video landmarks."""
from phase41 import HERE,save,binary
from itertools import product
import numpy as np

MODEL=HERE/'phase44-programs.json'


def reference(effect,pixels,length):
    # Independent renderer for training examples and evaluation only.
    amp=[pixels]*length
    if effect==1:
        amp=[pixels-(pixels*t)//length for t in range(length)]
    if effect==3:
        amp=[pixels-(pixels*(length-1-t))//length for t in range(length)]
    if effect in (0,1):
        amp[1::2]=[-x for x in amp[1::2]]
    return amp


def observe(frame,offsets):
    def wall(a):
        cols=np.flatnonzero((a[:,:,0]>190).sum(0)>80)
        return int(cols[0])
    origin=wall(frame)
    return [wall(np.roll(frame,d,axis=1))-origin for d in offsets]


def generate():
    # Build time expressions and scaled envelopes, then test sign patterns.
    time=['i','n','one']
    time += [(op,x,y) for op,x,y in product(('+','-'),time,time)]
    for value in ['a','one','i',*[(op,'a',t) for op,t in product(('+','-','*'),time)]]:
        for scaled in [value,('floor',value,'n'),('ceil',value,'n')]:
            yield scaled
            yield ('*',scaled,'alt')


def value(expr,a,n,i):
    if isinstance(expr,str):
        return {'a':a,'n':n,'i':i,'one':1,'alt':(-1)**i}[expr]
    op,l,r=expr
    x,y=value(l,a,n,i),value(r,a,n,i)
    if op=='+': return x+y
    if op=='-': return x-y
    if op=='*': return x*y
    if op=='ceil': return -(-x//y)
    if op=='floor': return x//y
    raise ValueError(op)


def motion(expr,a,n):
    return [value(expr,a,n,i) for i in range(n)]


def cost(t):
    return 1 if isinstance(t,str) else 1+cost(t[1])+cost(t[2])


def synthesize(frame,effect):
    candidates=list(generate())
    steps=[]
    possible=list(product((1,2,4,6),(2,3,5,8)))
    a,n=1,2
    while possible:
        possible.remove((a,n))
        target=observe(frame,reference(effect,a,n))
        candidates=[e for e in candidates if motion(e,a,n)==target]
        assert candidates
        steps.append(dict(a=a,n=n,observed=target,remaining=len(candidates)))
        if len(candidates)==1 or not possible:
            break
        def disagreement(pair):
            return len({tuple(motion(e,*pair)) for e in candidates})
        a,n=max(possible,key=disagreement)
        if disagreement((a,n))==1:
            break
    return min(candidates,key=cost),steps


if __name__=='__main__':
    from phase19 import read
    frame=read(HERE/'verified12/after.mp4')[30]
    programs=[]
    report=[]
    for effect in range(4):
        expr,steps=synthesize(frame,effect)
        programs.append(expr)
        correct=sum(motion(expr,a,n)==reference(effect,a,n)
                    for a,n in product(range(1,33),range(2,37)))
        report.append(dict(expression=expr,steps=steps,correct=correct,all=1120))
    print(len(list(generate())),report)
    MODEL.write_bytes(binary(programs))
    save(44,report)
