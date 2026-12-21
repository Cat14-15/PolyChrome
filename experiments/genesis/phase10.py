"""Render, encode and read back a controlled audiovisual tracking benchmark."""
from pathlib import Path
from random import Random
from statistics import median
from subprocess import run, PIPE
from tempfile import TemporaryDirectory
from time import perf_counter
import argparse
import wave

import numpy as np
from PIL import Image, ImageDraw

W,H,FPS,N = 320,180,30,60
RATE = 48000
S = RATE//FPS
R,WALL = 10,282
KINDS = ('hit','miss','visual','hidden_hit','hidden_miss','mute','echo','shared')


def ff(*args):
    return run(['ffmpeg','-v','error','-nostdin',*map(str,args)],
               stdout=PIPE,check=True).stdout


def generate(rounds,seed):
    rng = Random(seed)
    for group in range(rounds):
        # Reuse the same trajectories across conditions within each block.
        peak, speed, y = rng.randrange(24,37), rng.choice([4,5,6,7]), rng.randrange(68,119)
        for kind in KINDS:
            contact = kind in ('hit','hidden_hit','mute')
            sound = kind in ('hit','hidden_hit','echo','shared')
            trace = []
            for t in range(N):
                x = WALL-R-abs(t-peak)*speed
                # A deflector can reverse the ball a short distance from the wall.
                if not contact:
                    x = min(x,WALL-R-4)
                trace.append((x,y+(t-peak)//4))
            yield kind,peak,sound,trace


def render(cases,folder):
    base = Image.new('RGB',(W,H),'#0c1424')
    d = ImageDraw.Draw(base)
    for x in range(18,W,16):
        for y in range(40,153,16):
            d.point((x,y),fill='#445676')
    d.rectangle((WALL,37,WALL+5,151),fill='#ffab54')
    d.line((16,156,W-16,156),fill='#40516b')
    d.text((15,10),'GENESIS    /    10      +      CONTACT LAB',fill='#b8cbe5')
    d.text((228,161),'30 FPS',fill='#b8cbe5')
    raw = folder/'frames.rgb'
    audio = np.random.default_rng(19).normal(0,50,len(cases)*N*S)
    k = np.arange(3*S)
    pulse = 23000*np.sin(2*np.pi*880*k/RATE)*np.exp(-k/950)
    with raw.open('wb') as f:
        for i,(kind,peak,sound,trace) in enumerate(cases):
            if sound:
                at = (i*N+peak)*S
                audio[at:at+len(k)] += pulse
            for t,(x,y) in enumerate(trace):
                img = base.copy()
                pen = ImageDraw.Draw(img)
                pen.text((16,161),f'{i+1:02}    /    {t+1:02}',fill='#b8cbe5')
                if kind in ('visual','shared') and t==peak:
                    x = WALL-R
                pen.ellipse((x-R,y-R,x+R,y+R),fill='#29e1eb')
                pen.ellipse((x-5,y-6,x-1,y-2),fill='#baffff')
                if kind.startswith('hidden'):
                    pen.rectangle((232,36,282,151),fill='#47516c')
                    for j in range(236,281,7):
                        pen.line((j,38,j,149),fill='#55637d')
                f.write(img.tobytes())
    wav = folder/'pulse.wav'
    with wave.open(str(wav),'wb') as f:
        f.setparams((1,2,RATE,0,'NONE','not compressed'))
        f.writeframes(audio.astype('<i2').tobytes())
    out = folder/'source.mp4'
    ff('-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',FPS,'-i',raw,
       '-i',wav,'-c:v','libx264','-crf',16,'-pix_fmt','yuv420p','-c:a','aac',out)
    return out


def decode(path,count):
    pixels = np.frombuffer(ff('-i',path,'-f','rawvideo','-pix_fmt','rgb24','-'),np.uint8)
    frames = pixels.reshape(count,N,H,W,3)
    audio = np.frombuffer(ff('-i',path,'-ar',RATE,'-ac',1,'-f','s16le','-'),'<i2')
    sounds = audio[:count*N*S].reshape(count,N,S).astype(float)
    return frames,np.sqrt((sounds*sounds).mean(axis=2))


def screen(frame):
    # Look only at decoded pixels, not the scene generator or its timing.
    red,green,blue = frame[36:152].transpose(2,0,1)
    mask = (red<105)&(green>162)&(blue>170)
    cols = np.flatnonzero(mask.any(axis=0))
    if len(cols)<15:
        return None
    wall = np.flatnonzero(((red>200)&(green>110)&(blue<140)).sum(axis=0)>60)
    center = (int(cols[0])+int(cols[-1]))/2
    return center, bool(len(wall) and cols[-1]>=wall[0]-1)


def select(frames):
    # Cheap sparse scan, then inspect near-contact frames and visibility changes.
    chosen = []
    visible = True
    for i,frame in enumerate(frames):
        r,g,b = frame[40:151:6,16:288:6].transpose(2,0,1)
        cols = np.flatnonzero(((r<105)&(g>162)&(b>170)).any(axis=0))
        if (len(cols)>0)!=visible or (len(cols) and 16+6*cols[-1]>=268):
            chosen.extend((i,min(i+1,N-1)))
        visible = bool(len(cols))
    return sorted(set(chosen))


def analyze(frames,indices):
    track = [(i,screen(frames[i])) for i in indices]
    hits = [i for i,v in track if v and v[1]]
    return (hits[0] if hits else None), any(v is None for _,v in track), track


def measure(frames,schedule):
    times = []
    for _ in range(5):
        start = perf_counter()
        rows = [analyze(clip,schedule(i,clip)) for i,clip in enumerate(frames)]
        times.append(1000*(perf_counter()-start))
    return rows,median(times)


def evaluate(cases,frames,sounds,switches):
    contacts = [peak if kind in ('hit','hidden_hit','mute') else None
                for kind,peak,_,_ in cases]
    adaptive,cost = measure(frames,lambda i,clip:select(clip))
    # Redistribute the same total number of inspections without knowing clip content.
    budget = sum(len(row[2]) for row in adaptive)
    def uniform(i,clip):
        m = budget//len(cases)+int(i<budget%len(cases))
        return [((2*j+1)*N)//(2*m) for j in range(m)]
    full,fullcost = measure(frames,lambda i,clip:range(N))
    fixed,fixedcost = measure(frames,uniform)
    for name,rows,ms in [('full',full,fullcost),('fixed',fixed,fixedcost),('adaptive',adaptive,cost)]:
        misses = sum(t is not None and row[0]!=t for row,t in zip(rows,contacts))
        false = sum(t is None and row[0] is not None for row,t in zip(rows,contacts))
        print(name,'checks',sum(len(r[2]) for r in rows),'ms',round(ms,2),
              'miss/false',misses,false,'occlusion flags',sum(r[1] for r in rows))
    errors = [abs(v[0]-case[3][i][0]) for (_,_,track),case in zip(full,cases)
              for i,v in track if v and not case[0].startswith('hidden')]
    print('visible horizontal MAE',round(float(np.mean(errors)),3),'px')
    for name,always in [('audio+video',False),('switch on conflict',False),('always switch',True)]:
        checks = wrong = deferred = 0
        failures = []
        for case,row,signal,truth,switch in zip(cases,adaptive,sounds,contacts,switches):
            visual,hidden,_ = row
            sound = int(signal.argmax()) if signal.max()>1000 else None
            uncertain = hidden or visual!=sound
            if always or (uncertain and name=='switch on conflict'):
                checks+=1
                decision = next((i for i,closed in enumerate(switch) if closed),None)
            elif uncertain:
                deferred+=1
                continue
            else:
                decision = visual
            if decision!=truth:
                wrong+=1
                failures.append(case[0])
        print(name,'correct',len(cases)-wrong-deferred,'wrong',wrong,'defer',deferred,
              'switch reads',checks,'failures',sorted(set(failures)))
    assert sum(len(r[2]) for r in fixed)==budget
    assert all(r[1]==c[0].startswith('hidden') for c,r in zip(cases,adaptive))
    assert all((r[0],r[1])==(f[0],f[1]) for r,f in zip(adaptive,full))
    assert all((int(s.argmax()) if s.max()>1000 else None)==(p if has else None)
               for (_,p,has,_),s in zip(cases,sounds))
    assert not wrong
    return adaptive


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--rounds',type=int,default=6)
    parser.add_argument('--seed',type=int,default=1001)
    args = parser.parse_args()
    if not 1<=args.rounds<=12:
        parser.error('rounds must be 1..12')
    cases = list(generate(args.rounds,args.seed))
    switches = [[x+R>=WALL for x,_ in trace] for _,_,_,trace in cases]
    with TemporaryDirectory() as tmp:
        source = render(cases,Path(tmp))
        start = perf_counter()
        frames,sounds = decode(source,len(cases))
        print('frames',len(cases)*N,'decode ms',round((perf_counter()-start)*1000,2))
        evaluate(cases,frames,sounds,switches)


if __name__=='__main__':
    main()
