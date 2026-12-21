import json
from phase51 import cv,np,HERE,save

def predict(frames,start,point,prefix,target):
    p=np.array([[point]],np.float32)
    path=[point]
    fb=[]
    for i in range(start,start+prefix-1):
        a,b=frames[i:i+2]
        def step(a,b,p):
            return cv.calcOpticalFlowPyrLK(a,b,p,None,winSize=(15,15),maxLevel=2)
        q,s,_=step(a,b,p)
        back,t,_=step(b,a,q)
        if not (s.item() and t.item()):
            break
        fb.append(float(np.linalg.norm(back-p)))
        p=q
        path.append(p[0,0].tolist())
    last=np.array(path[-1])
    if len(path)!=prefix:
        return last,last,False
    slope,bias=np.polyfit(np.arange(prefix),path,1)
    residual=np.linalg.norm(path-(np.arange(prefix)[:,None]*slope+bias),axis=1)
    return last,bias+target*slope,max(fb)<=1 and max(residual)<=2

if __name__=='__main__':
    data=json.loads((HERE/'phase55-labels.json').read_text(encoding='utf-8-sig'))
    cap=cv.VideoCapture(str(HERE/'phase55-input.avi'))
    assert abs(cap.get(cv.CAP_PROP_FPS)-data['hz'])<.01
    frames=[]
    for _ in range(max(r[0] for r in data['samples'])+data['prefix']):
        ok,img=cap.read()
        assert ok
        frames.append(cv.cvtColor(cv.resize(img,tuple(data['size'])),cv.COLOR_BGR2GRAY))
    cap.release()
    rows=[]
    for i,x,y,u,v in data['samples']:
        last,p,trust=predict(frames,i,[x,y],data['prefix'],data['target'])
        rows.append([float(np.linalg.norm(z-[u,v])) for z in (last,p,p if trust else last)]+[bool(trust)])
    result={}
    for name,errors in zip(['stationary','linear','guarded'],zip(*rows)):
        result[name]=dict(mean=float(np.mean(errors)),median=float(np.median(errors)),hits=sum(e<=data['tolerance_px'] for e in errors))
    result['trusted']=sum(r[-1] for r in rows)
    print(result)
    save(55,dict(result=result,errors_and_trust=rows))
