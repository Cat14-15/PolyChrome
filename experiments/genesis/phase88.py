from phase76_80 import H,train,features,save
from phase85 import test,extra
import numpy as np

def encode(s,vocab):
    grams=features(s)
    x=np.array([float(g in grams) for g in vocab])
    return x/max(1,np.linalg.norm(x))

def probs(logits):
    p=np.exp(logits-logits.max(axis=-1,keepdims=True))
    return p/p.sum(axis=-1,keepdims=True)

def fit():
    with np.load(H/'phase77-seed0.npz') as d:
        vocab,a,b=d['vocab'],d['a'],d['b']
    x=np.stack([encode(s,vocab) for row in train for s in row.split('|')])
    h=np.tanh(x@a)
    y=np.repeat(np.eye(4),6,axis=0)
    rng=np.random.default_rng(88)
    u=rng.normal(0,.15,(16,12))
    v=rng.normal(0,.15,(12,4))
    for _ in range(400):
        z=np.tanh(h@u)
        e=(probs(z@v)-y)/len(y)
        u-=.4*h.T@((e@v.T)*(1-z*z))
        v-=.4*z.T@e
    np.savez(H/'phase88-router.npz',vocab=vocab,a=a,b=b,u=u,v=v)

class Router:
    def __init__(self):
        with np.load(H/'phase88-router.npz') as d:
            self.vocab,self.a,self.b,self.u,self.v=(d[k] for k in ('vocab','a','b','u','v'))
    def decide(self,s,early=True):
        h=np.tanh(encode(s,self.vocab)@self.a)
        p=probs(h@self.b)
        if early and p.max()>=.98:return 'ABCD'[p.argmax()],1
        q=probs(np.tanh(h@self.u)@self.v)
        if q.max()>=.95 and p.argmax()==q.argmax():return 'ABCD'[q.argmax()],2
        return None,2

if __name__=='__main__':
    fit()
    router=Router()
    out={}
    for early in (False,True):
        rows=[(*router.decide(s,early),g) for s,g in test+extra]
        out[str(early)]=dict(local=sum(bool(a) for a,d,g in rows),correct=sum(a==g for a,d,g in rows),layers=sum(d for a,d,g in rows),rows=rows)
        print(early,list(out[str(early)].values())[:3])
    save(88,out)
