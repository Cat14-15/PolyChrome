"""Single-pass recursive least squares in the learned fragment similarity space."""
from phase37 import norm,splits,dev,CASES,code,save,FILE,json,HERE
from phase36 import np
from time import perf_counter

WEIGHTS=HERE/'phase38-model.npy'


def parts(s):
    s=' '+norm(s)+' '
    return frozenset(s[i:i+k] for k in (2,3,4) for i in range(len(s)-k+1))


class Similarity:
    def __init__(self):
        self.rules=json.loads(FILE.read_text(encoding='utf8'))
        self.words=[s for r in self.rules for s in r]
        self.labels=np.array([v+4*i for i,r in enumerate(self.rules) for v in r.values()])
        self.bags=[parts(t) for t in self.words]
        self.lengths=np.array(list(map(len,self.bags)))
        self.index={}
        for i,b in enumerate(self.bags):
            for t in b:
                self.index.setdefault(t,[]).append(i)

    def project(self,texts):
        x=np.zeros((len(texts),len(self.words)),'f')
        for row,text in zip(x,texts):
            b=parts(text)
            hits=[i for t in b for i in self.index.get(t,())]
            row[:]=np.bincount(hits,minlength=len(row))/np.sqrt(np.maximum(1,len(b)*self.lengths))
        return x

    def features(self,text,weights):
        pairs=list(splits(text))
        if not pairs:
            return np.zeros((1,2,10),'f')
        x=self.project([a for a,_ in pairs])
        scores=x@weights
        return np.stack([scores,scores[np.arange(len(pairs))^1]],1)


def rls(x,y):
    p=np.eye(x.shape[1])/0.1
    w=np.zeros((x.shape[1],y.shape[1]))
    for row,goal in zip(x,y):
        u=p@row
        gain=u/(1+row@u)
        w+=np.outer(gain,goal-row@w)
        p-=np.outer(gain,u)
    return w


def sgd(x,y):
    w=np.zeros((x.shape[1],y.shape[1]))
    rng=np.random.default_rng(3801)
    for _ in range(40):
        for ids in np.array_split(rng.permutation(len(x)),10):
            z=x[ids]
            w-=.4*(z.T@(z@w-y[ids])+.01*w)/len(z)
    return w


def decode(scores):
    e,a=scores[:,0,:4],scores[:,1,4:]
    i=(e.max(1)+a.max(1)).argmax()
    j=int(a[i].argmax())
    return code(int(e[i].argmax()),j) if j<5 else 'other'


if __name__=='__main__':
    sim=Similarity()
    x=sim.project(sim.words).astype(float)
    y=np.eye(10)[sim.labels]
    result={}
    reference=None
    for method in ('batch','sgd','rls'):
        start=perf_counter()
        if method=='batch':
            w=np.linalg.solve(x.T@x+.1*np.eye(len(x)),x.T@y)
            reference=w
        else:
            w=globals()[method](x,y)
        elapsed=round(1000*(perf_counter()-start),3)
        record=dict(fit_ms=elapsed,max_weight_delta=float(abs(w-reference).max()))
        for name,rows in [('development',list(dev())),('previous',CASES)]:
            record[name]=sum(decode(sim.features(text,w))==g for text,g in rows)
        result[method]=record
    assert result['rls']['max_weight_delta']<1e-9
    np.save(WEIGHTS,w.astype('f'),allow_pickle=False)
    print(result)
    save(38,result)
