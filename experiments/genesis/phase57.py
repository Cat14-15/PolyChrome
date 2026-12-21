from phase56 import *

def fast(f,p):
    q,s,e=flow(f[0],f[5],p)
    if not s[0]:
        return p[0,0],1e6
    return (2*q-p)[0,0],float(e[0])

def dense(f,p):
    total=np.zeros(2)
    q=p
    for i,k in enumerate([-19,-10,-1,8,17,26]):
        if i:
            q,s,_=flow(f[i-1],f[i],q)
            if not s[0]:
                return p[0,0]
        total+=k*q[0,0]
    return total/21

def point(x,y):
    return np.array([[[x,y]]],np.float32)

def read(n):
    return json.loads((HERE/f'phase{n}-results.json').read_text())

def score(rows,mask):
    e=np.where(mask,rows[:,2],rows[:,1])
    return dict(n=len(e),mean=float(e.mean()),hits=int(sum(e<=6)),calls=float(np.mean(1+5*mask)))

if __name__=='__main__':
    data=read(56)
    out=[]
    for i,f in clips():
        for j,x,y,u,v in data:
            if i!=j: continue
            p=point(x,y)
            a,r=fast(f,p)
            b=dense(f,p)
            out.append([r,*[float(np.linalg.norm(z-[u,v])) for z in (a,b)],i])
    save(57,out)
    arr=np.array(out)
    print(score(arr,False),score(arr,True))
