"""Prequential occlusion and change checks. Never use future frames for detection."""
from phase51 import np,sample,components,save
from itertools import permutations


def match(pred,seen):
    if len(pred)!=len(seen):
        return None
    return np.array(min(permutations(seen),key=lambda row:np.linalg.norm(pred-row)))


def prefix(frames):
    bg=np.median(frames[:8],axis=0).astype('uint8')
    history=[]
    for f in frames[:8]:
        points=components(f,bg)
        if not points or (history and len(points)!=len(history[-1])):
            return None
        history.append(np.array(sorted(points,key=lambda p:p[0])) if not history else match(history[-1],points))
    return bg,np.asarray(history)


def inspect(frames):
    fitted=prefix(frames)
    if not fitted:
        return []
    bg,history=fitted
    velocity=np.median(np.diff(history,axis=0),axis=0)
    rows=[]
    for i in range(8,len(frames)):
        prior=history[-1]+velocity*(i-7)
        points=match(prior,components(frames[i],bg))
        error=None if points is None else float(np.linalg.norm(points-prior,axis=1).max())
        rows.append((prior,points,error))
    return rows


def trials(kind):
    for seed in range(12):
        f,t=sample(seed+20,2,kind=='cross')
        if kind=='stop':
            f[13:]=f[12]
            t[13:]=t[12]
        yield f,t


if __name__=='__main__':
    result={}
    for mode in ('normal','cross','stop'):
        ok=held=bad=recovered=0
        for f,t in trials(mode):
            rows=inspect(f)
            assert len(rows)==16
            for (prior,points,error),truth in zip(rows,t[8:]):
                if error is None or error>2:
                    held+=1
                    if error is None and np.linalg.norm(prior-truth,axis=1).max()<=1:
                        recovered+=1
                elif np.linalg.norm(prior-truth,axis=1).max()<=1:
                    ok+=1
                else:
                    bad+=1
        result[mode]=dict(accepted_correct=ok,held=held,accepted_wrong=bad,predicted_during_overlap=recovered)
    print(result)
    save(52,result)
