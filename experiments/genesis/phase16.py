"""Conditional computation on noisy synthetic ball-to-wall gap traces."""
import os
os.environ['OPENBLAS_NUM_THREADS']='1'
os.environ['MKL_NUM_THREADS']='1'
import json
from pathlib import Path
from statistics import median
from timeit import repeat
import numpy as np


def traces(rng,n,fast=False):
    hit = rng.integers(0,2,n)
    gap = np.where(hit,0,rng.uniform(1.5,18,n))
    peak = rng.integers(10,54,n)
    speed = rng.uniform(3,6,n) if fast else rng.uniform(.4,2,n)
    dist = gap[:,None]+speed[:,None]*abs(np.arange(64)-peak[:,None])
    # Simulated distances observed at eight points on the same edge.
    x = dist[:,:,None]+rng.normal(0,.7,(n,64,8))
    return np.clip(x/5,-1,3).astype('f'),hit.astype(bool)


def net(x,y,width,rng):
    # Binary MLP, trained with minibatch Adam.
    params = [rng.normal(0,.4,(x.shape[1],width)).astype('f'),np.zeros(width,'f'),
              rng.normal(0,.4,width).astype('f'),np.zeros(1,'f')]
    w,b,u,c = params
    def forward(z):
        h = np.tanh(z@w+b)
        return h, 1/(1+np.exp(-np.clip(h@u+c,-40,40)))
    m,v = [[np.zeros_like(p) for p in params] for _ in range(2)]
    t = 0
    for _ in range(16):
        for ids in np.array_split(rng.permutation(len(x)),len(x)//128):
            t += 1
            z = x[ids]
            h,p = forward(z)
            d = (p-y[ids])/len(ids)
            dh = d[:,None]*u*(1-h*h)
            grads = [z.T@dh,dh.sum(0),h.T@d,d.sum()]
            for a,s,r,g in zip(params,m,v,grads):
                s *= .9
                s += .1*g
                r *= .999
                r += .001*g*g
                a -= .01*(s/(1-.9**t))/(np.sqrt(r/(1-.999**t))+1e-7)
    return lambda z:forward(z)[1]


def coarse(x):
    samples = x[:,::8].mean(2)
    low = np.sort(samples,axis=1)[:,:3]
    return low,low[:,0]<.15


def train(seed):
    rng = np.random.default_rng(seed)
    x,y = traces(rng,4096)
    # Only the closest measured frame is a positive in a contact clip.
    # Train on clip labels using the minimum observed gap as a weak alignment.
    near = x[np.arange(len(y)),x.mean(2).argmin(1)]
    detector = net(near,y,32,rng)
    def full(z):
        return detector(z.reshape(-1,8)).reshape(len(z),64).max(1)>=.5
    x,y = traces(rng,4096)
    features,early = coarse(x)
    gate = net(features,(early!=y)&(full(x)==y),8,rng)
    # Calibrate to allow <= 0.5 percentage points of additional missed positives
    # among all positives on separate validation clips.
    x,y = traces(rng,2048)
    features,early = coarse(x)
    p = gate(features)
    needed = y & full(x) & ~early
    def threshold(values):
        return float(np.sort(values[needed])[min(int(y.sum()*.005),needed.sum()-1)])
    cut = threshold(p)
    simple_cut = threshold(-features[:,0])
    def run(z,mode):
        if mode=='guarded':
            if len(z)<128:
                return run(z,'full')
            preds, masks = [], []
            for start in range(0,len(z),128):
                batch = z[start:start+128]
                if len(batch)<128:
                    pred,use = run(batch,'full')
                else:
                    pred,use = run(batch,'learned')
                    # Audit every eighth decision. Reuse all existing full results.
                    audit = np.zeros(128,bool)
                    audit[::8] = True
                    audit &= ~use
                    if audit.any():
                        checked = full(batch[audit])
                        mismatch = np.any(pred[audit]!=checked)
                        pred[audit] = checked
                        use |= audit
                        if mismatch and not use.all():
                            pred[~use] = full(batch[~use])
                            use[:] = True
                preds.append(pred)
                masks.append(use)
            return np.concatenate(preds),np.concatenate(masks)
        if mode=='full':
            return full(z),np.ones(len(z),bool)
        feat,out = coarse(z)
        if mode=='cheap':
            return out,np.zeros(len(z),bool)
        if mode=='distance':
            use = -feat[:,0]>=simple_cut
        else:
            use = gate(feat)>=cut
        if use.any():
            out[use] = full(z[use])
        return out,use
    return run,cut,simple_cut


def evaluate(run,x,y,timed):
    ref = run(x,'full')[0]
    result = {}
    for mode in ('cheap','full','distance','learned','guarded'):
        pred,use = run(x,mode)
        assert np.array_equal(pred[use],ref[use])
        row = dict(correct=int((pred==y).sum()),miss=int((y&~pred).sum()),
                   false=int((~y&pred).sum()),extra_miss=int((y&ref&~pred).sum()),
                   routed=int(use.sum()),positives=int(y.sum()),n=len(y))
        if timed:
            for size in (1,128):
                batches = x[:256].reshape(-1,size,64,8)
                def loop():
                    for batch in batches:
                        run(batch,mode)
                loop()
                row[f'us_per_clip_batch{size}'] = round(median(repeat(loop,number=3,repeat=5))*1e6/768,2)
        result[mode] = row
    return result


if __name__=='__main__':
    results = []
    for seed in (1611,1612,1613):
        run,cut,dist = train(seed)
        for fast in ('normal','fast','mixed'):
            rng = np.random.default_rng(seed+500+100*('normal','fast','mixed').index(fast))
            x,y = traces(rng,2048,fast=='fast')
            if fast=='mixed':
                ids = rng.choice(len(y),205,replace=False)
                x[ids],y[ids] = traces(rng,len(ids),True)
            rows = evaluate(run,x,y,seed==1611)
            results.append(dict(seed=seed,fast=fast,cut=cut,distance_cut=dist,rows=rows))
    for fast in ('normal','fast','mixed'):
        for mode in results[0]['rows']:
            a = [r['rows'][mode] for r in results if r['fast']==fast]
            print(fast,mode,[sum(d[k] for d in a) for k in ('correct','miss','false','extra_miss','routed','positives')],
                  a[0]['us_per_clip_batch1'],a[0]['us_per_clip_batch128'])
    Path(__file__).with_name('phase16-results.json').write_text(json.dumps(results,indent=2),encoding='utf8')
