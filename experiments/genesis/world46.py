"""Separate renderer and evaluator. Only decoded RGB is passed to the learner."""
from pathlib import Path
import json
import numpy as np
from subprocess import run,PIPE
from tempfile import TemporaryDirectory

HERE=Path(__file__).resolve().parent
N,S=24,192
COLORS=[(255,68,65),(62,220,121),(62,130,252),(244,205,43),(224,77,227),(67,230,242)]
BACKGROUND=(14,21,38)


def scene(material,paint,speed,delay,axis=0,direction=1,radius=6,plane=96,hidden=False):
    # Simulator uses an event and post-event velocity, not a fitted expression.
    v=speed*direction
    t=np.arange(N)
    crossing=delay/speed
    pos=plane+v*(t-crossing)
    after=t>=crossing
    pos[after]=plane+(t[after]-crossing)*v*(-1,0,.5,1,-.5,.75)[material]
    pos=np.rint(pos).astype(int)
    f=np.full((N,S,S,3),BACKGROUND,np.uint8)
    f[:,:,plane-1:plane+2]=COLORS[material]
    y,x=np.ogrid[-radius:radius+1,-radius:radius+1]
    mask=x*x+y*y<=radius**2
    for i,c in enumerate(pos):
        assert radius<=c<S-radius
        f[i,96-radius:97+radius,c-radius:c+radius+1][mask]=COLORS[paint]
        f[i,94:99,c-2:c+3]=250
    if hidden:
        f[2:7,75:118,:]=(37,43,58)
    if axis:
        f=f.transpose(0,2,1,3)
    return f,pos


def encode(frames,path):
    run(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
         '-s',f'{S}x{S}','-r','24','-i','pipe:0','-c:v','libx264','-crf','16',
         '-g','24','-pix_fmt','yuv420p',str(path)],input=frames.tobytes(),check=True)


def decode(path):
    data=run(['ffmpeg','-loglevel','error','-i',str(path),'-pix_fmt','rgb24',
              '-f','rawvideo','-'],stdout=PIPE,check=True).stdout
    return np.frombuffer(data,np.uint8).reshape(-1,N,S,S,3)


def batch(rows):
    with TemporaryDirectory() as tmp:
        path=Path(tmp)/'dataset.mp4'
        examples=[scene(*row) for row in rows]
        encode(np.stack([a for a,_ in examples]),path)
        frames=decode(path)
        assert len(frames)==len(rows)
        return frames,np.stack([b for _,b in examples])


def save(n,data):
    (HERE/f'phase{n}-results.json').write_text(json.dumps(data,indent=2),encoding='utf8')
