"""Genesis 19: contact timing from decoded RGB, without audio or scene metadata."""
from phase17 import train, logits
from subprocess import run
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
import json
import sys
import numpy as np
import phase10 as video

HERE = Path(__file__).resolve().parent
MODEL = HERE/'phase19-model.npz'


def clip(rng,case,index,path):
    left = case in ('mirror','hidden')
    wall = int(rng.integers(240,286))
    peak = int(rng.integers(23,37))
    gap = 0 if index%2==0 else int(rng.integers(2,8))
    if case=='near' and gap:
        gap = 1
    radius = int(rng.integers(8,13))
    speed = int(rng.integers(6,10) if left else rng.integers(3,6))
    cy = int(rng.integers(52,125))
    bg,ball,bar = ([(12,20,36),(41,225,235),(255,171,84)] if case in ('train','normal')
                   else [(32,16,48),(255,119,192),(110,246,141)])
    if case=='dim':
        ball = (80,45,65)
    f = np.full((60,180,320,3),bg,dtype=np.uint8)
    f[:,30:150,wall:wall+6] = bar
    y,x = np.ogrid[-radius:radius+1,-radius:radius+1]
    mask = x*x+y*y<=radius**2
    centers = np.maximum(16,wall-radius-gap-speed*abs(np.arange(60)-peak))
    for frame,cx in zip(f,centers):
        frame[cy-radius:cy+radius+1,cx-radius:cx+radius+1][mask] = ball
    if case=='hidden':
        f[:,32:148,wall-48:wall] = (64,67,80)
    if left:
        f = f[:,:,::-1]
        centers = 319-centers
        wall = 319-wall
    run(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','320x180',
               '-r','30','-i','pipe:0','-c:v','libx264','-crf','18','-pix_fmt','yuv420p',str(path)],
              input=f.tobytes(),check=True)
    return peak if not gap else None,centers,wall


def read(path):
    data = video.ff('-i',path,'-frames:v','60','-f','rawvideo','-pix_fmt','rgb24','-')
    return np.frombuffer(data,np.uint8).reshape(60,180,320,3)


def observe(frames):
    # Temporal background and a vertical stripe. No hue lookup.
    gray = frames.mean(3,dtype=np.float32)
    bg = np.median(gray[::5],axis=0)
    contrast = abs(bg-np.median(bg))
    cols = np.flatnonzero((contrast>60).sum(0)>85)
    if not 3<=len(cols)<=10 or np.ptp(cols)>10:
        return None
    motion = abs(gray-bg)>45
    ys,xs = np.where(motion.any(0))
    if not len(xs):
        return None
    left = np.median(xs)>cols.mean()
    wall = int(cols[-1] if left else cols[0])
    counts = motion.sum(1)
    valid = counts>=3
    lo = valid.argmax(1)
    hi = 319-valid[:,::-1].argmax(1)
    center = (hi+lo)*.5
    width = hi-lo+1
    good = (width>=10)&(width<=32)
    if not good.all():
        return None
    radius = (np.median(width)-1)/2
    gap = (center-wall if left else wall-center)-radius
    before = np.r_[gap[0],gap[:-1]]
    after = np.r_[gap[1:],gap[-1]]
    features = np.column_stack([gap, before-gap, after-gap, width-np.median(width)])
    return np.clip(features/5,-3,3).astype('f'),center,wall,gap


def classify(model,obs):
    if obs is None:
        return 'abstain'
    scores = logits(model,obs[0],0)
    return int(scores.argmax()) if scores.max()>=0 else None


def fit(folder):
    rng = np.random.default_rng(1901)
    features,labels = [],[]
    path = folder/'train.mp4'
    for i in range(40):
        event,_,_ = clip(rng,'train',i,path)
        obs = observe(read(path))
        if obs is None:
            continue
        truth = np.arange(60)==event if event is not None else np.zeros(60,bool)
        # Oversample only positive training frames.
        idx = np.r_[np.arange(60),np.repeat(np.flatnonzero(truth),40)]
        features.append(obs[0][idx])
        labels.append(truth[idx])
    print('training clips',len(features),flush=True)
    assert len(features)>=32
    model = train(np.concatenate(features)[None],np.concatenate(labels),12,rng)
    np.savez(MODEL,*model)
    return len(features)


def load():
    with np.load(MODEL,allow_pickle=False) as f:
        return [f[f'arr_{i}'] for i in range(4)]


def evaluate(folder,model,case,seed):
    rng = np.random.default_rng(seed)
    rows = []
    for i in range(16):
        path = folder/'test.mp4'
        truth,cx,wall = clip(rng,case,i,path)
        frames = read(path)
        base = video.analyze(frames,range(60))[0]
        start = perf_counter()
        obs = observe(frames)
        result = classify(model,obs)
        row = dict(expected=truth,original=base,model=result,geometry='abstain',
                   ms=round(1000*(perf_counter()-start),3))
        if obs is not None:
            _,center,w,gap = obs
            row.update(x_mae=float(abs(cx-center).mean()),wall_error=abs(w-wall),
                       geometry=int(gap.argmin()) if gap.min()<=1 else None)
        rows.append(row)
    print(case,[(k,sum(r[k]==r['expected'] for r in rows),sum(r[k]=='abstain' for r in rows))
                for k in ('original','geometry','model')],flush=True)
    return rows


def infer(model,path):
    obs = observe(read(path))
    answer = dict(contact_frame=classify(model,obs))
    if obs is not None:
        x = obs[1]
        answer.update(wall_x=obs[2],start_x=x[0],end_x=x[-1],
                      approach='right' if obs[2]>x[0] else 'left',
                      closest_frame=int(obs[3].argmin()),closest_x=x[obs[3].argmin()])
    return answer


if __name__=='__main__':
    if sys.argv[1:]==['--stress']:
        with TemporaryDirectory() as tmp:
            report = {case:evaluate(Path(tmp),load(),case,1920+i)
                      for i,case in enumerate(('near','dim'))}
            (HERE/'phase19-stress.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    elif len(sys.argv)>1:
        print(json.dumps(infer(load(),Path(sys.argv[1]))))
    else:
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            n = fit(folder)
            model = load()
            report = dict(training=n,bytes=MODEL.stat().st_size)
            for i,case in enumerate(('normal','colors','mirror','hidden')):
                report[case] = evaluate(folder,model,case,1910+i)
            report['unity'] = {k:infer(model,HERE/'verified12'/(k+'.mp4')) for k in ('before','after')}
            print(report['unity'])
            (HERE/'phase19-results.json').write_text(json.dumps(report,indent=2),encoding='utf8')
