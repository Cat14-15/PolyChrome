from phase57 import *
from itertools import combinations

def schedules():
    for n in range(5):
        for seq in combinations(range(1,5),n):
            yield seq+(5,)

def track(f,p,seq):
    q=p
    prev=0
    steps=[]
    for j in seq:
        r,s,_=flow(f[prev],f[j],q)
        if not s[0]:
            return None
        steps.append((r-q)[0,0])
        q=r
        prev=j
    return np.array(steps)

if __name__=='__main__':
    rows=[r for r in read(56) if r[0]<50]
    out=[]
    for i,f in clips():
        if i>=50: break
        for j,x,y,u,v in rows:
            if i!=j: continue
            paths=[]
            for seq in schedules():
                a=track(f,point(x,y),seq)
                paths.append(None if a is None else a.tolist())
            out.append([i,[u-x,v-y],paths])
    save(61,out)
    print(len(out),len(out[0][2]))
