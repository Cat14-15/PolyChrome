"""Search a sparse, compositional law for the point where a linear fit fails."""
from phase47 import np,save,predict,identify
from itertools import combinations


def basis(d,r):
    d,r=np.broadcast_arrays(d,r)
    core={'d':d,'r':r,'1':np.ones_like(d)}
    for name,x in [('d',d),('r',r)]:
        core['low('+name+')']=np.minimum(x,0)
        core['high('+name+')']=np.maximum(x,0)
        core['abs('+name+')']=abs(x)
    terms=dict(core)
    for a,b in combinations(core,2):
        if '1' not in (a,b):
            terms[a+'*'+b]=core[a]*core[b]
    return terms


def fit(model,obs):
    data=[]
    for o in obs:
        ratio=model['centers'][predict(model,o)[0]]
        sign=np.sign(o['v'])
        for i,x in enumerate(o['x']):
            d=sign*(o['origin']+i*o['v']-o['plane'])
            data.append((d,ratio,sign*(x-o['plane'])))
    d,r,target=np.array(data).T
    terms=basis(d,r)
    def solve(names):
        x=np.column_stack([terms[k] for k in names])
        w=np.linalg.lstsq(x,target,rcond=None)[0]
        rounded=np.round(w,2)
        return float(np.sqrt(np.mean((x@rounded-target)**2))),list(map(float,rounded))
    baseline,_=solve(['d','r','1'])
    # Enumerate one/two-term expressions. Prefer the shorter when error is tied.
    programs=[]
    for n in (1,2):
        for names in combinations(terms,n):
            err,weights=solve(names)
            programs.append((err,sum(map(len,names)),names,weights))
    err,_,names,w=min(programs)
    return dict(terms=list(names),weights=w),dict(candidates=len(programs),linear_rmse=baseline,rmse=err)


def forecast(law,o,ratio,times):
    direction=np.sign(o['v'])
    d=direction*(o['origin']+np.asarray(times)*o['v']-o['plane'])
    # Evaluate only selected expressions, including any products.
    def eval_term(expr):
        if '*' in expr:
            a,b=expr.split('*')
            return eval_term(a)*eval_term(b)
        if expr in ('1','r','d'):
            return {'1':1.,'r':ratio,'d':d}[expr]
        x=eval_term(expr[expr.index('(')+1:-1])
        if expr.startswith('low'): return np.minimum(x,0)
        if expr.startswith('high'): return np.maximum(x,0)
        if expr.startswith('abs'): return abs(x)
        raise ValueError(expr)
    return o['plane']+direction*sum(w*eval_term(k) for k,w in zip(law['terms'],law['weights']))


if __name__=='__main__':
    model,_,obs=identify()
    law,stats=fit(model,obs)
    print(law,stats)
    save(48,dict(law=law,**stats))
