"""Post-fix replication and a counterexample with a changed cue convention."""
from phase50 import fixtures,batch,load,inference,np,save


def evaluate(seed,remap=False):
    model,law=load()
    rows=list(fixtures(seed))
    if remap:
        rows=rows[:32]
    score=dict(seed=seed,n=len(rows),correct=0,wrong=0,held=0,blocked=0,unexpected_prediction=0)
    for start in range(0,len(rows),8):
        chunk=rows[start:start+8]
        clips,truth=batch([r for _,r in chunk])
        for (label,args),clip,target in zip(chunk,clips,truth):
            x=clip[:8].copy()
            if remap:
                # Move the label in color space without changing the physical response.
                swapped=dict(model,prototypes=np.roll(model['prototypes'][:4],1,axis=0),
                             centers=model['centers'][:4])
            else:
                swapped=model
            _,out=inference(swapped,law,x,True)
            if label in ('unknown','occluded'):
                score['blocked' if out is None else 'unexpected_prediction']+=1
            elif out is None:
                score['held']+=1
            else:
                score['correct' if max(abs(out-target[8:]))<=1 else 'wrong']+=1
    return score


if __name__=='__main__':
    results=dict(repeat=[evaluate(i) for i in (50014,50015,50016)],permuted_route_control=evaluate(50014,True))
    print(results)
    save('50-repeat',results)
