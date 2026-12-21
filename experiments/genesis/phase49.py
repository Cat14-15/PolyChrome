"""Propose, test, and commit one new route from repeated unexplained observations."""
from phase48 import np,forecast,fit,identify,predict,save
from phase46 import observe,batch,slope,group,HERE
import json

MODEL=HERE/'phase49-model.json'


def inference(model,law,frames,luma=False):
    # The caller may supply only the eight visible input frames.
    if len(frames)!=8:
        raise ValueError('Expected exactly eight frames')
    obs=observe(frames,luma)
    if obs is None:
        return 'not_visible',None
    i,dist=predict(model,obs)
    if dist>model['radius']:
        return 'unknown',None
    return 'predicted',forecast(law,obs,model['centers'][i],np.arange(8,24))


def update(current,law,observations,replay):
    # No external class labels here. The post-event trajectory supplies evidence.
    if len(observations)<3:
        return current,'insufficient'
    slopes=group([slope(o) for o in observations])
    if len(slopes)!=1:
        return current,'inconsistent'
    vectors=np.stack([o[current['key']] for o in observations])
    proto=vectors.mean(0)
    if np.linalg.norm(vectors-proto,axis=1).max()>current['radius']:
        return current,'inconsistent_cue'
    candidate=dict(current)
    candidate['centers']=np.append(current['centers'],slopes[0])
    candidate['prototypes']=np.vstack((current['prototypes'],proto))
    for o in replay:
        i,d=predict(current,o)
        j,_=predict(candidate,o)
        if i!=j or np.linalg.norm(proto-o[current['key']])<=current['radius']:
            return current,'regression'
    for o in observations:
        j,d=predict(candidate,o)
        trajectory=forecast(law,o,candidate['centers'][j],np.arange(len(o['x'])))
        if np.max(abs(trajectory-o['x']))>1:
            return current,'bad_fit'
    return candidate,'committed'


def load():
    saved=json.loads(MODEL.read_text(encoding='utf8'))
    for x in ['prototypes','centers']:
        saved['router'][x]=np.array(saved['router'][x])
    return saved['router'],saved['law']


if __name__=='__main__':
    model,_,obs=identify()
    law,_=fit(model,obs)
    model['radius']=max(12.,3*max(predict(model,o)[1] for o in obs))
    rows=[(4,p,v,v*10+d) for p,v,d in [(0,2,1),(2,4,2),(1,3,0),(3,5,1),(2,3,2)]]
    frames,truth=batch(rows)
    novel=[observe(f) for f in frames[:3]]
    blocked=[inference(model,law,f[:8])[0] for f in frames]
    assert blocked==['unknown']*5
    # Negative controls: isolated observation, contradictory trajectory, old cue collision.
    checks=[]
    for sample in (novel[:1],novel[:2]+[obs[0]], [dict(o,color=obs[0]['color']) for o in novel]):
        rejected,reason=update(model,law,sample,obs)
        assert rejected is model
        checks.append(reason)
    revised,status=update(model,law,novel,obs)
    assert status=='committed',status
    artifact=dict(router={k:v.tolist() if isinstance(v,np.ndarray) else v for k,v in revised.items()},law=law)
    MODEL.write_text(json.dumps(artifact,separators=(',',':')),encoding='utf8')
    router,expr=load()
    errors=[float(max(abs(inference(router,expr,f[:8])[1]-y[8:]))) for f,y in zip(frames[3:],truth[3:])]
    result=dict(radius=model['radius'],prior_routes=len(model['centers']),new_routes=len(router['centers']),
                ratio=router['centers'][-1],status=status,rejected=checks,replay=len(obs),
                prior_unknown=len(blocked),new_test_max_errors=errors,bytes=MODEL.stat().st_size)
    save(49,result)
    print(result)
