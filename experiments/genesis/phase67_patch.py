from phase66_70 import *

def similarity(f,p,q):
    def patch(img,x):
        a=cv.getRectSubPix(img,(13,13),tuple(map(float,x))).astype(float)
        return a-a.mean()
    a,b=patch(f[0],p),patch(f[5],q)
    return float((a*b).sum()/max(1,np.linalg.norm(a)*np.linalg.norm(b)))

if __name__=='__main__':
    data=read(56)
    pairs=[]
    for i,f in clips():
        if i>=50: break
        for j,x,y,u,v in data:
            if i!=j: continue
            q=point(x,y)
            for k in range(5):
                q,s,_=flow(f[k],f[k+1],q)
                if not s[0]: break
            else:
                a=q[0,0]
                pairs.append([i,similarity(f[0:6],(x,y),a),similarity(f,(x,y),a+[18 if a[0]<190 else -18,0])])
    def acc(rows,t):
        return sum(int(a>=t)+int(b<t) for i,a,b in rows)/(2*len(rows))
    t=max(np.linspace(-1,1,201),key=lambda t:acc([r for r in pairs if r[0]<36],t))
    out=dict(threshold=t,validation=acc([r for r in pairs if r[0]>=36],t))
    for name,items in [('old',cases()),('new',novel())]:
        rows=[]
        for f,p,g in items:
            z,r=candidate(f,p)
            rows.append([similarity(f,p[0,0],(z+p[0,0])/2)<t,np.linalg.norm(z-g)>6])
        a=np.array(rows)
        out[name]=[int(a[:,0].sum()),int(a[:,1].sum()),int(a.all(axis=1).sum())]
    print(out)
    (HERE/'phase67-patch.json').write_text(json.dumps(out,indent=2))
