"""Genesis 17: shared two-exit classifier versus dense and pooled controls."""
from phase16 import traces
from pathlib import Path
from statistics import median
from timeit import repeat
import json
import numpy as np

HERE = Path(__file__).resolve().parent
SHAPES = [(2, 8), (8,), (8, 2), (2,), (1,)]


def closest(x):
    return x[np.arange(len(x)), x.mean(2).argmin(1)]


def compose(x, k, verify=False):
    # Reuse the same two inputs for both exits: distance and sensor disagreement.
    if k == 2:
        a, b = x[:,:,0], x[:,:,1]
    else:
        a, b = x[:,:,:4].mean(2), x[:,:,4:].mean(2)
    center = (a+b)*.5
    i = np.arange(len(x)), center.argmin(1)
    features = np.column_stack((center[i], abs(a[i]-b[i])))
    if verify:
        independent = x[i[0],i[1],2:].mean(1)
        return features, independent
    return features


def train(features, y, width, rng):
    # Each head receives the clip label, both update the shared representation.
    heads, n, dim = features.shape
    w = rng.normal(0,.5,(dim,width)).astype('f')
    u = rng.normal(0,.5,(width,heads)).astype('f')
    params = [w,np.zeros(width,'f'),u,np.zeros(heads,'f')]
    w,b,u,c = params
    buffers = [[np.zeros_like(p) for p in params] for _ in range(2)]
    step = 0
    for _ in range(32):
        for ids in np.array_split(rng.permutation(n),n//128):
            step += 1
            x = features[:,ids]
            h = np.tanh(x@w+b)
            logits = (h*u.T[:,None,:]).sum(2)+c[:,None]
            d = (1/(1+np.exp(-np.clip(logits,-40,40)))-y[ids])/(heads*len(ids))
            dh = d[:,:,None]*u.T[:,None,:]*(1-h*h)
            grad = [x.reshape(-1,dim).T@dh.reshape(-1,width),dh.sum((0,1)),
                    (h*d[:,:,None]).sum(1).T,d.sum(1)]
            for p,m,v,g in zip(params,*buffers,grad):
                m *= .9
                m += .1*g
                v *= .999
                v += .001*g*g
                p -= .015*(m/(1-.9**step))/(np.sqrt(v/(1-.999**step))+1e-7)
    return params


def logits(model,x,head):
    w,b,u,c = model[:4]
    return np.tanh(x@w+b)@u[:,head]+c[head]


def predict(model,x,mode):
    if mode=='mean':
        return x.mean(2).min(1)<.15,0
    if mode=='dense':
        return logits(model,x,0).max(1)>=0,0
    if mode=='pooled':
        return logits(model,closest(x),0)>=0,0
    if mode=='full':
        return logits(model,compose(x,8),1)>=0,0
    if mode=='cross':
        feat,check = compose(x,2,True)
    else:
        feat = compose(x,2)
    z = logits(model,feat,0)
    out = z>=0
    if mode=='early':
        return out,0
    use = abs(z)<=model[4][0]
    if mode=='cross':
        use |= (check<.15)!=out
    if use.any():
        out[use] = logits(model,compose(x[use],8),1)>=0
    return out,int(use.sum())


def pack(params):
    return np.concatenate([p.ravel() for p in params]).astype('<f4').tobytes()


def unpack(data):
    flat = np.frombuffer(data,dtype='<f4')
    assert flat.size==sum(np.prod(s) for s in SHAPES)
    return [p.reshape(s) for p,s in zip(np.split(flat,np.cumsum([np.prod(s) for s in SHAPES[:-1]])),SHAPES)]


def fit(seed):
    x,y = traces(np.random.default_rng(seed),8192)
    base = train(closest(x)[None],y,32,np.random.default_rng(seed+10))
    small = train(np.stack([compose(x,k) for k in (2,8)]),y,8,np.random.default_rng(seed+10))
    val,_ = traces(np.random.default_rng(seed+20),2048)
    early = logits(small,compose(val,2),0)
    full = logits(small,compose(val,8),1)
    # Cover every observed disagreement on validation, without looking at test labels.
    cut = np.max(abs(early[(early>=0)!=(full>=0)]),initial=0)
    small.append(np.array([cut],'f'))
    blob = pack(small)
    if seed==1711:
        file = HERE/'phase17-model.f32'
        file.write_bytes(blob)
        blob = file.read_bytes()
    loaded = unpack(blob)
    assert np.array_equal(predict(small,val,'adaptive')[0],predict(loaded,val,'adaptive')[0])
    return base,loaded


def test(seed,base,small,case):
    rng = np.random.default_rng(seed+100*(case+1))
    x,y = traces(rng,2048,case==1)
    if case==2:
        ids = rng.choice(len(y),205,replace=False)
        x[ids],y[ids] = traces(rng,len(ids),True)
    if case==3:
        # Bias the first sensor pair only, preserving the underlying contact.
        x[:,:,:2] += .20
    ref = predict(small,x,'full')[0]
    metrics = {}
    for mode in ('mean','dense','pooled','early','full','adaptive','cross'):
        model = base if mode in ('dense','pooled') else small
        out,count = predict(model,x,mode)
        row = dict(miss=int((y&~out).sum()),false=int((~y&out).sum()),
                   disagree=int((ref!=out).sum()),rechecked=count)
        if seed==1711:
            for k in (1,128):
                batches = x[:256].reshape(-1,k,64,8)
                def loop():
                    for batch in batches:
                        predict(model,batch,mode)
                loop()
                row[f'us{k}'] = round(median(repeat(loop,number=2,repeat=5))*1e6/512,3)
        metrics[mode]=row
    return dict(seed=seed,case=case,positives=int(y.sum()),n=len(y),cut=float(small[4][0]),metrics=metrics)


if __name__=='__main__':
    runs = []
    for seed in (1711,1712,1713):
        base,small = fit(seed)
        runs.extend(test(seed,base,small,i) for i in range(4))
    report = dict(base_bytes=len(pack(base)),small_bytes=len(pack(small)),runs=runs)
    print(report['base_bytes'],report['small_bytes'])
    for case in range(4):
        for mode in runs[0]['metrics']:
            rows = [r['metrics'][mode] for r in runs if r['case']==case]
            print(case,mode,*[sum(row[k] for row in rows) for k in ('miss','false','disagree','rechecked')],
                  rows[0]['us1'],rows[0]['us128'])
    (HERE/'phase17-results.json').write_text(json.dumps(report,indent=2),encoding='utf8')
