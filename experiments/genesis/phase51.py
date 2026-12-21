"""Discover moving regions from a static-camera pixel sequence, with no color key."""
import sys
from pathlib import Path
import numpy as np
from world46 import HERE,save
sys.path.append(str(HERE.parents[1]/'runtime_3d/venv/Lib/site-packages'))
import cv2 as cv
cv.setNumThreads(1)


def components(frame,background):
    delta=cv.absdiff(frame,background).max(2).astype('uint8')
    _,mask=cv.threshold(delta,0,255,cv.THRESH_BINARY|cv.THRESH_OTSU)
    mask=cv.morphologyEx(mask,cv.MORPH_OPEN,np.ones((3,3),np.uint8))
    _,_,stats,centers=cv.connectedComponentsWithStats(mask)
    return [p for stat,p in zip(stats[1:],centers[1:]) if stat[-1]>=12]


def sample(seed,count=3,cross=False):
    rng=np.random.default_rng(seed)
    bg=rng.integers(15,60,(120,192,3),dtype='uint8')
    frames=np.repeat(bg[None],24,axis=0)
    truth=[]
    for i,frame in enumerate(frames):
        points=[]
        for j in range(count):
            x=18+6*i if j%2==0 else 162-6*i
            y=60 if cross else 18+j*28
            points.append((x,y))
            color=tuple(int(v) for v in (np.array([100,150,200])+seed*7+j*43)%170+70)
            if (seed+j)%2:
                cv.circle(frame,(x,y),6,color,-1)
            else:
                cv.rectangle(frame,(x-5,y-5),(x+5,y+5),color,-1)
        truth.append(points)
    return frames,np.array(truth)


def detect(frames):
    background=np.median(frames,axis=0).astype('uint8')
    return [components(f,background) for f in frames]


def assess():
    result={}
    for label in ('separate','cross'):
        hits=total=0
        for i in range(12):
            frames,truth=sample(i,2 if label=='cross' else 1+i%4,label=='cross')
            for actual,positions in zip(detect(frames),truth):
                total+=1
                remaining=list(actual)
                for point in positions:
                    if not remaining:
                        break
                    distances=np.linalg.norm(np.asarray(remaining)-point,axis=1)
                    if distances.min()>1:
                        break
                    remaining.pop(int(distances.argmin()))
                else:
                    hits+=not remaining
        result[label]=dict(frames=total,all_centers_correct=hits)
    return result


if __name__=='__main__':
    result=assess()
    print(result)
    save(51,result)
