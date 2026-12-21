from phase76_80 import *
import numpy as np
def fit(seed):
    vocab=sorted(set().union(*(features(s) for row in train for s in row.split('|'))))
    def encode(s):
        grams=features(s)
        x=np.array([float(g in grams) for g in vocab])
        return x/max(1,np.linalg.norm(x))
    x=np.stack([encode(s) for row in train for s in row.split('|')])
    y=np.repeat(np.eye(4),6,axis=0)
    rng=np.random.default_rng(seed)
    a=rng.normal(0,.15,(len(vocab),16))
    b=rng.normal(0,.15,(16,4))
    def forward(x):
        h=np.tanh(x@a)
        p=np.exp(h@b)
        return h,p/p.sum(axis=-1,keepdims=True)
    for _ in range(400):
        h,p=forward(x)
        e=(p-y)/len(x)
        a-=.5*x.T@((e@b.T)*(1-h*h))
        b-=.5*h.T@e
    def classify(s):
        _,p=forward(encode(s))
        return 'ABCD'[p.argmax()] if p.max()>=.9 else None
    np.savez(H/f'phase77-seed{seed}.npz',vocab=vocab,a=a,b=b)
    return classify,a.size+b.size

if __name__=='__main__':
    out=[]
    for seed in range(5):
        predict,size=fit(seed)
        record=dict(seed=seed,params=size)
        for n in (72,79):
            data=read(n)
            assert len(data)==12
            answers=[predict(r['text']) for r in data]
            record[str(n)]=dict(calls=answers.count(None),correct=sum((a or r['reply'])==r['gold'] for a,r in zip(answers,data)),tokens=sum(r['usage']['prompt_tokens'] for a,r in zip(answers,data) if not a))
        out.append(record)
    (H/'phase77-network.json').write_text(json.dumps(out,indent=2))
    print(out)
