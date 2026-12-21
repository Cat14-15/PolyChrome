from phase51 import np,cv,HERE,save
import json

cv.setNumThreads(1)
labels=json.loads((HERE/'phase55-labels.json').read_text(encoding='utf-8-sig'))

def clips():
    cap=cv.VideoCapture(str(HERE/'phase55-input.avi'))
    try:
        for i in range(71):
            frames=[]
            for _ in range(11):
                ok,img=cap.read()
                assert ok
                frames.append(cv.cvtColor(cv.resize(img,(384,288)),cv.COLOR_BGR2GRAY))
            if i>=6:
                yield i,frames
    finally:
        cap.release()

def flow(a,b,p):
    q,s,e=cv.calcOpticalFlowPyrLK(a,b,p,None,winSize=(15,15),maxLevel=2)
    return q,s.ravel().astype(bool),e.ravel()

def training():
    rows=[]
    for i,f in clips():
        p=cv.goodFeaturesToTrack(f[0],100,.01,8)
        q=p
        valid=np.ones(len(p),bool)
        for a,b in zip(f,f[1:]):
            q,s,_=flow(a,b,q)
            valid &= s
        back,s,e=flow(f[10],f[0],q)
        valid &= s & (np.linalg.norm(back-p,axis=2).ravel()<1.5)
        valid &= np.linalg.norm(q-p,axis=2).ravel()>3
        for a,b in zip(p[valid],q[valid]):
            rows.append([i,*a[0].tolist(),*b[0].tolist()])
    return rows

if __name__=='__main__':
    rows=training()
    print(len(rows),sum(r[0]<50 for r in rows))
    save(56,rows)
