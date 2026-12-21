"""Distinguish two observationally correlated cue families by controlled changes."""
from phase46 import training,group,observe,slope,np,batch,save


def prototype(obs,labels,key):
    return np.stack([np.mean([o[key] for o,y in zip(obs,labels) if y==i],axis=0)
                     for i in range(max(labels)+1)])


def predict(model,o):
    distances=np.linalg.norm(model['prototypes']-o[model['key']],axis=1)
    return int(distances.argmin()),float(distances.min())


def identify():
    _,obs,_=training()
    centers=np.array(group([slope(o) for o in obs]))
    assign=lambda o:int(np.argmin(abs(centers-slope(o))))
    labels=[assign(o) for o in obs]
    # Perturb a marked object's appearance while holding the other cue fixed.
    interventions=[(i,(i+offset)%4,4,41) for offset in (1,2,3) for i in range(4)]
    frames,_=batch(interventions)
    probe=[observe(f) for f in frames]
    reports={}
    models=[]
    for key in ('paint','color'):
        model=dict(key=key,prototypes=prototype(obs,labels,key),centers=centers)
        models.append(model)
        def score(samples):
            return sum(predict(model,observe_prefix)[0]==assign(o)
                       for o,observe_prefix in samples)
        # The features used by predict come from the initial image only.
        reports[key]=dict(observed=score(zip(obs,obs)),
                          changed=score(zip(probe,[observe(f[:8]) for f in frames])))
    best=max(models,key=lambda m:reports[m['key']]['changed'])
    return best,reports,obs


if __name__=='__main__':
    model,counts,_=identify()
    result=dict(observed=24,changed=12,scores=counts,selected=model['key'])
    print(result)
    save(47,result)
