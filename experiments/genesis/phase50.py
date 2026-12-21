"""Frozen unseen motion evaluation: predictor receives only frames 0..7."""
from phase49 import np,load,inference,observe,HERE,save,json
from world46 import batch,N,S
from hashlib import sha256
from time import perf_counter
from statistics import median

DIGEST='50be8d14ebe41bfc8156b5734a6401cffa5dc3cb552125b44b30efe25587b876'


def fixtures(seed=None):
    text=(HERE/'phase50-holdout.json').read_text(encoding='utf-8-sig')
    assert sha256(text.encode()).hexdigest()==DIGEST
    spec=json.loads(text)
    rng=np.random.default_rng(spec['seed'] if seed is None else seed)
    for label,count in spec['groups']:
        for i in range(count):
            material={'new_motion':4,'unknown':5}.get(label,i%4)
            paint=material if label=='paired' else (i+1+i//4)%4
            speed=int(rng.choice(spec['speeds']))
            delay=int(rng.integers(9*speed,12*speed))
            axis=int(label=='vertical' or (label=='new_motion' and i%2))
            direction=-1 if label=='reverse' else 1
            radius=int(rng.integers(6,10))
            plane=int(rng.integers(88,105))
            yield label,(material,paint,speed,delay,axis,direction,radius,plane,label=='occluded')


def preview(frames,prediction,axis,plane):
    from PIL import Image,ImageDraw
    # Left: decoded truth. Right: schematic, constant background from prefix.
    images=[]
    for i,f in enumerate(frames):
        canvas=Image.new('RGB',(S*2+4,S+32),(15,22,35))
        draw=ImageDraw.Draw(canvas)
        draw.text((9,8),'OBSERVED' if i<8 else 'ACTUAL',fill='white')
        draw.text((S+14,8),'INPUT' if i<8 else 'FORECAST',fill='white')
        canvas.paste(Image.fromarray(f),(0,32))
        if i<8:
            canvas.paste(Image.fromarray(f),(S+4,32))
        else:
            v=round(prediction[i-8])
            x,y=(96,v) if axis else (v,96)
            if axis:
                draw.line((S+4,32+plane,2*S+3,32+plane),fill='#bdc6da',width=3)
            else:
                draw.line((S+4+plane,32,S+4+plane,S+31),fill='#bdc6da',width=3)
            draw.ellipse((S+4+x-6,32+y-6,S+4+x+6,32+y+6),fill='#39d6ef')
        images.append(np.asarray(canvas))
    return images


def main(luma=False):
    model,law=load()
    old={**model,'centers':model['centers'][:-1],'prototypes':model['prototypes'][:-1]}
    groups={}
    rows=list(fixtures())
    assert len(set(args for _,args in rows))==44
    demo=[]
    elapsed=[]
    for start in range(0,len(rows),8):
        chunk=rows[start:start+8]
        clips,targets=batch([args for _,args in chunk])
        for (name,args),frames,truth in zip(chunk,clips,targets):
            x=frames[:8].copy()
            t=perf_counter()
            status,out=inference(model,law,x,luma)
            elapsed.append(1000*(perf_counter()-t))
            _,prior=inference(old,law,x,luma)
            o=observe(x,luma)
            linear=None if o is None else o['origin']+np.arange(8,N)*o['v']
            def error(y):
                if y is None:
                    return None
                if o['axis']!=args[4]:
                    return float(S)
                return float(max(abs(y-truth[8:])))
            row=dict(status=status,linear=error(linear),old=error(prior),new=error(out))
            groups.setdefault(name,[]).append(row)
            if len(groups[name])==dict(paired=1,swapped=2,vertical=3,reverse=4,new_motion=1).get(name) and out is not None:
                for image in preview(frames,out,o['axis'],o['plane']):
                    demo.extend([image]*3)
    summary={}
    for label,records in groups.items():
        result=dict(n=len(records))
        for key in ('linear','old','new'):
            result[key]=dict(within=sum(r[key] is not None and r[key]<=1 for r in records),
                             held=sum(r[key] is None for r in records))
        summary[label]=result
        print(label,result)
    if demo:
        from subprocess import run
        run(['ffmpeg','-v','error','-y','-f','rawvideo','-s','388x224','-pix_fmt','rgb24',
             '-r','24','-i','pipe:0','-c:v','libx264','-crf','16','-pix_fmt','yuv420p',
             str(HERE/'phase50-preview.mp4')],input=np.stack(demo).tobytes(),check=True)
    save('50-luma' if luma else 50,dict(summary=summary,rows=groups,median_ms=median(elapsed)))
    print('median ms',median(elapsed))


if __name__=='__main__':
    import sys
    main('--luma' in sys.argv)
