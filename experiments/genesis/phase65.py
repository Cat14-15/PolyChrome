from phase64 import *

def cases():
    labels=json.loads((HERE/'phase65-labels.json').read_text(encoding='utf-8-sig'))
    cap=cv.VideoCapture(str(HERE/'phase55-input.avi'))
    out=[]
    for key,rows in labels.items():
        start=int(key)
        assert start+10<66 or start>=550
        cap.set(cv.CAP_PROP_POS_FRAMES,start)
        frames=[]
        for _ in range(6):
            ok,img=cap.read()
            assert ok
            frames.append(cv.cvtColor(cv.resize(img,(384,288)),cv.COLOR_BGR2GRAY))
        out.extend((frames,point(x,y),[u,v]) for x,y,u,v in rows)
    cap.release()
    return out

if __name__=='__main__':
    save(65,evaluate(cases(),True))
