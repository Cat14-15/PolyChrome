"""Unsupervised grouping of motion traces: no number or names of groups supplied."""
from world46 import np,batch,save,HERE
from fractions import Fraction
from itertools import combinations


def track(frames,luma=False):
    centers=[]
    for f in frames:
        if luma:
            r,g,b=f.astype(np.float32).transpose(2,0,1)
            y,x=np.where(.299*r+.587*g+.114*b>228)
        else:
            y,x=np.where(f.min(2)>202)
        if not 12<=len(x)<=36:
            return None
        centers.append((np.median(x),np.median(y)))
    return np.asarray(centers)


def observe(frames,luma=False):
    xy=track(frames,luma)
    if xy is None:
        return None
    axis=int(np.ptp(xy[:8],axis=0).argmax())
    values=xy[:,axis]
    # Integer velocities in this simulator. Estimate over the whole prefix
    # to cancel the alternating half-pixel bias of chroma subsampling.
    t=np.arange(8)-3.5
    v=float(np.rint(t@values[:8]/(t@t)))
    origin=float(np.median(values[:8]-v*np.arange(8)))
    if abs(v)<1 or max(abs(values[:8]-origin-v*np.arange(8)))>1:
        return None
    first=frames[0] if axis==0 else frames[0].transpose(1,0,2)
    strip=first[:48].mean(axis=0)
    cols=np.flatnonzero(strip.max(1)>105)
    if not 2<=len(cols)<=6:
        return None
    plane=int(round(float(np.average(cols,weights=strip[cols].sum(1)))))
    color=strip[plane]
    c=int(values[0])
    paint=first[93:100,c+3:c+5].mean((0,1))
    return dict(axis=axis,x=values,origin=origin,v=v,plane=plane,paint=paint,color=color)


def slope(obs):
    x=obs['x'][-8:]
    t=np.arange(len(x))-3.5
    return float(t@x/(t@t)/obs['v'])


def group(values):
    # One-dimensional minimum-description-length partition over contiguous runs.
    vals=np.sort(values)
    n=len(vals)
    costs=[0.]+[float('inf')]*n
    paths=[[] for _ in range(n+1)]
    for end in range(1,n+1):
        for start in range(end):
            a=vals[start:end]
            cost=costs[start]+float(((a-a.mean())**2).sum())+.0025*np.log(n)
            if cost<costs[end]:
                costs[end]=cost
                paths[end]=paths[start]+[float(a.mean())]
    return [float(Fraction(v).limit_denominator(12)) for v in paths[-1]]


def training():
    rows=[(i,i,v,v*10+d,0,1,6,96) for v in (2,4) for d in (0,1,3) for i in range(4)]
    np.random.default_rng(4601).shuffle(rows)
    frames,truth=batch(rows)
    obs=[observe(f) for f in frames]
    assert all(o is not None for o in obs)
    return rows,obs,truth


if __name__=='__main__':
    rows,obs,truth=training()
    values=[slope(o) for o in obs]
    centers=group(values)
    labels=[int(np.argmin(abs(np.asarray(centers)-v))) for v in values]
    pairs=list(combinations(range(len(rows)),2))
    score=sum((rows[i][0]==rows[j][0])==(labels[i]==labels[j]) for i,j in pairs)
    result=dict(clips=len(obs),centers=centers,pairs=len(pairs),correct_pairs=score,
                max_tracking_error=float(np.max(abs(np.stack([o['x'] for o in obs])-truth))))
    print(result)
    save(46,result)
