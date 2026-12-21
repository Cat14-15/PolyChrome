"""Enumerate compositions over similarity, inhibition and boundary scoring."""
from phase38 import Similarity,WEIGHTS,np,HERE,json,code,save,dev,CASES
from phase28 import veto,REJECT
from phase35_guard import supported
from phase37 import splits
from itertools import product

PROGRAM=HERE/'phase39-program.json'
EXTRA=[('After impact lower the music volume','block'),('충돌 순간 음량을 낮춰 줘','block'),
       ('before impact pan the camera','block'),('충돌할 때 화면을 지워 줘','block')]


class Search:
    def __init__(self):
        self.sim=Similarity()
        self.weights=np.load(WEIGHTS,allow_pickle=False)

    def features(self,text):
        pairs=[s for s,_ in splits(text)]
        if not pairs:
            return np.zeros((2,1,2,10),'f')
        x=self.sim.project(pairs)
        local=np.column_stack([x[:,self.sim.labels==k].max(1) for k in range(10)])
        scores=np.stack((x@self.weights,local))
        return np.stack((scores,scores[:,np.arange(len(pairs))^1]),2)


def compute(feat,program):
    mix,penalty,op,criterion=program
    scores=(1-mix)*feat[0]+mix*feat[1]
    e,a=scores[:,0,:4],scores[:,1,4:]
    x,y=e.max(1),a.max(1)
    competing=scores[:,0,4:].max(1)+scores[:,1,:4].max(1)
    if op=='sum':
        joint=x+y
    elif op=='product':
        joint=x.clip(0)*y.clip(0)
    elif op=='min':
        joint=np.minimum(x,y)
    else:
        joint=x+y-abs(x-y)*.5
    k=int((joint-penalty*competing).argmax())
    i,j=int(e[k].argmax()),int(a[k].argmax())
    strength=min(x[k],y[k])
    margin=min(x[k]-np.sort(e[k])[-2],y[k]-np.sort(a[k])[-2])
    confidence={'score':strength,'margin':margin,'combined':strength+margin}[criterion]
    return (code(i,j) if j<5 else 'other'),float(confidence)


def choose():
    search=Search()
    devset=list(dev())+CASES+[(t,'block') for t in REJECT]+EXTRA
    samples=[(search.features(t),y,veto(t) or not supported(t)) for t,y in devset]
    result=[]
    for prog in product((0,.25,.5,.75,1),(0,.25,.75),('sum','product','min','balanced'),('score','margin','combined')):
        rows=[(*compute(f,prog),y,deny) for f,y,deny in samples]
        # Set the cut above every incorrect permit in development.
        cut=max([0.]+[m for p,m,y,b in rows if not b and p.endswith('0') and p!=y])
        accepted=sum(not b and p.endswith('0') and p==y and m>cut for p,m,y,b in rows)
        exact=sum(p==y for p,_,y,_ in rows)
        result.append(dict(program=prog,cut=cut,accepted=accepted,exact=exact))
    return result


if __name__=='__main__':
    grid=choose()
    best=max(grid,key=lambda r:(r['accepted'],r['exact']))
    PROGRAM.write_text(json.dumps(best),encoding='utf8')
    report=dict(n=len(grid),samples=len(list(dev()))+len(CASES)+len(REJECT)+len(EXTRA),
                baseline=grid[0],best=best)
    print(report)
    save(39,report)
