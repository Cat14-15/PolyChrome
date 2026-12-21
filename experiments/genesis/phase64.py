from phase61 import *
from phase60 import manual
from time import perf_counter_ns

def methods():
    m=read(63)['best']
    t=read(58)['threshold']
    def adaptive(f,p):
        z,r=fast(f,p)
        return dense(f,p) if r>t else z
    def make(seq,w):
        w=np.array(w)
        def pred(f,p):
            a=track(f,p,seq)
            return p[0,0] if a is None else p[0,0]+w@a
        return pred
    return dict(dense=dense,adaptive=adaptive,even=make([2,4,5],[2]*3),
                schedule=make(m['seq'],[2]*len(m['seq'])),learned=make(m['seq'],m['w']))

def evaluate(cases,bench=False):
    funcs=methods()
    out={}
    for name,fn in funcs.items():
        e=np.array([np.linalg.norm(fn(f,p)-goal) for f,p,goal in cases])
        out[name]=dict(mean=float(e.mean()),hits=int(sum(e<=6)),worst=float(e.max()),errors=e.tolist())
    if bench:
        names=list(funcs)
        times={n:[] for n in names}
        for i in range(35):
            for n in names:
                fn=funcs[n]
                start=perf_counter_ns()
                for f,p,_ in cases:
                    fn(f,p)
                elapsed=perf_counter_ns()-start
                if i>=5: times[n].append(elapsed/1000/len(cases))
            names=names[1:]+names[:1]
        for n,v in times.items():
            out[n]['us']=float(np.median(v))
    for n,r in out.items():
        print(n,*[round(v,2) for k,v in r.items() if k!='errors'])
    return out

if __name__=='__main__':
    save(64,evaluate(manual()))
