from phase64 import *
from phase65 import cases
import tracemalloc

def candidate(f,p):
    q=p
    steps=[]
    residual=[]
    for a,b in [(0,2),(2,3),(3,5)]:
        r,s,e=flow(f[a],f[b],q)
        if not s[0]: return p[0,0],np.array([1e6]*2)
        steps.append((r-q)[0,0]/(b-a))
        residual.append(e[0])
        q=r
    diff=np.diff(steps,axis=0)
    return (2*q-p)[0,0],np.array([max(residual),np.sqrt((diff*diff).sum())])

def train():
    data=read(56)
    rows=[]
    for i,f in clips():
        if i>=50: break
        for j,x,y,u,v in data:
            if j!=i: continue
            p=point(x,y)
            z,r=candidate(f,p)
            rows.append([i,*r.tolist(),*[float(np.linalg.norm(a-[u,v])) for a in (z,dense(f,p))]])
    save(66,rows)
    a=np.array(rows)
    train=a[a[:,0]<36]
    val=a[a[:,0]>=36]
    def metrics(a,t):
        mask=(a[:,1:3]>t).any(axis=1)
        err=np.where(mask,a[:,4],a[:,3])
        return [float(err.mean()),float(err.max()),float(mask.mean())]
    def cost(t):
        mean,worst,rate=metrics(train,t)
        return mean+.05*worst+.75*rate
    grid=np.quantile(train[:,1:3],np.arange(1,11)/10,axis=0)
    t=min(([x,y] for x in grid[:,0] for y in grid[:,1]),key=cost)
    save(67,dict(threshold=t,train=metrics(train,t),validation=metrics(val,t)))
    print(read(67))

def modes():
    t=np.array(read(67)['threshold'])
    def selective(f,p):
        z,r=candidate(f,p)
        return dense(f,p) if (r>t).any() else z
    def both(f,p):
        z,r=candidate(f,p)
        d=dense(f,p)
        return d if (r>t).any() or np.linalg.norm(z-d)>6 else z
    return dict(dense=dense,selected=selective,both=both,previous=methods()['adaptive'])

def measure(n,items):
    funcs=modes()
    out={}
    for name,fn in funcs.items():
        errors=[float(np.linalg.norm(fn(f,p)-g)) for f,p,g in items]
        tracemalloc.start()
        for f,p,_ in items: fn(f,p)
        peak=tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        out[name]=dict(mean=np.mean(errors),worst=max(errors),hits=sum(e<=6 for e in errors),python_peak_bytes=peak,errors=errors)
    times={k:[] for k in funcs}
    names=list(funcs)
    for i in range(24):
        for name in names:
            fn=funcs[name]
            start=perf_counter_ns()
            for f,p,_ in items: fn(f,p)
            elapsed=perf_counter_ns()-start
            if i>=4: times[name].append(elapsed/len(items)/1000)
        names=names[1:]+names[:1]
    for name,v in times.items():
        out[name]['us']=np.median(v)
        print(n,name,*[round(a,2) for k,a in out[name].items() if k!='errors'])
    save(n,out)

def novel():
    labels={10:[[108,41,124,48],[131,32,147,38],[192,53,210,59],[223,56,240,68],[203,104,216,115]],
            55:[[118,106,137,106],[105,53,117,48],[250,135,246,130]],
            110:[[213,40,209,21],[207,72,205,57],[193,147,200,79],[235,142,235,146]],
            130:[[191,31,200,45],[211,83,223,107]]}
    cap=cv.VideoCapture(str(HERE/'../../tools/llama.cpp-b12428/tools/mtmd/test-3.mp4'))
    items=[]
    for start,rows in labels.items():
        cap.set(cv.CAP_PROP_POS_FRAMES,start)
        f=[]
        for _ in range(6):
            ok,img=cap.read()
            assert ok
            f.append(cv.cvtColor(cv.resize(img,(320,180)),cv.COLOR_BGR2GRAY))
        items.extend((f,point(x,y),[u,v]) for x,y,u,v in rows)
    cap.release()
    return items

if __name__=='__main__':
    train()
    measure(68,cases())
    measure(69,manual())
    measure(70,novel())
