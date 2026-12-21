from phase58 import *
from time import perf_counter_ns

def manual():
    cap=cv.VideoCapture(str(HERE/'phase55-input.avi'))
    frames=[]
    for _ in range(46):
        ok,img=cap.read()
        assert ok
        frames.append(cv.cvtColor(cv.resize(img,(384,288)),cv.COLOR_BGR2GRAY))
    cap.release()
    return [(frames[i:i+6],point(x,y),[u,v]) for i,x,y,u,v in labels['samples']]

if __name__=='__main__':
    cases=manual()
    t=read(58)['threshold']
    def adaptive(f,p):
        z,r=fast(f,p)
        return dense(f,p) if r>t else z
    modes=dict(fast=lambda f,p:fast(f,p)[0],dense=dense,adaptive=adaptive)
    out={}
    for name,fn in modes.items():
        errors=[float(np.linalg.norm(fn(f,p)-goal)) for f,p,goal in cases]
        out[name]=dict(mean=float(np.mean(errors)),hits=sum(v<=6 for v in errors))
    count=sum(fast(f,p)[1]>t for f,p,_ in cases)
    out['adaptive']['fallback']=count
    times={k:[] for k in modes}
    names=list(modes)
    for i in range(63):
        for name in names:
            fn=modes[name]
            start=perf_counter_ns()
            for f,p,_ in cases:
                fn(f,p)
            elapsed=perf_counter_ns()-start
            if i>=3:
                times[name].append(elapsed/len(cases)/1000)
        names=names[1:]+names[:1]
    for k,v in times.items():
        out[k]['median_us']=float(np.median(v))
    print(out)
    save(60,out)
