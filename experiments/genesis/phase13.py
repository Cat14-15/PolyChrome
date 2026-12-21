"""Paired test of the production sampler and Genesis 10. Run from repo root."""
import base64
import io
import json
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
import numpy as np
from PIL import Image
import phase10 as v
from phase12 import encode

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
NODE = """
const ve = require('./app/videoedit.js');
const lines = require('readline').createInterface({input:process.stdin});
lines.on('line', async f => console.log(JSON.stringify(await ve.sampleFrames(f,2,8,320))));
"""


def near_wall(frames):
    # Use a sparse screen-space distance instead of a fixed x threshold.
    r,g,b = np.moveaxis(frames[:,40:151:6,::6],-1,0)
    body = ((r<105)&(g>162)&(b>170)).any(axis=1)
    wall = ((r>200)&(g>110)&(b<140)).sum(axis=1)>10
    left = wall.argmax(axis=1)
    right = body.shape[1]-1-body[:,::-1].argmax(axis=1)
    check = (~wall.any(axis=1)) | (~body.any(axis=1)) | (left-right<=2)
    return np.flatnonzero(check)


def contact(frame):
    # YUV 4:2:0 mixes colors along the edge. Allow two uncertain columns.
    r,g,b = frame[36:152].transpose(2,0,1)
    wall = np.flatnonzero(((r>180)&(g>100)&(b<155)).sum(axis=0)>60)
    body = np.flatnonzero(((r<110)&(g>160)&(b>165)).any(axis=0))
    return bool(len(wall) and len(body)>=15 and wall[0]-body[-1]<=2)


def fixtures(folder, holdout, final):
    rng = np.random.default_rng(13003 if final else 13002 if holdout else 13001)
    tests = []
    for wall in ((225,254) if final else (213,267) if holdout else (282,240)):
        for length in (0, 1, 6):
            for i in range(4):
                peak = int(rng.integers(19, 38))
                speed = int(rng.integers(5, 10) if holdout else rng.integers(3, 7))
                y = int(rng.integers(65, 121))
                frames = np.full((60,180,320,3), (12,20,36), dtype=np.uint8)
                frames[:,37:152,wall:wall+6] = (255,171,84)
                yy, xx = np.ogrid[-10:11,-10:11]
                for t, frame in enumerate(frames):
                    gap = max(peak-t, t-peak-max(0,length-1), 0)*speed
                    x = max(20,wall-10-max(gap, 0 if length else 4 if final else 6))
                    frame[y-10:y+11,x-10:x+11][xx**2+yy**2<=100] = (41,225,235)
                name = f'{wall}-{length}-{i}.mp4'
                encode(folder,name,frames,np.zeros(60*v.S))
                tests.append(name)
    rng.shuffle(tests)
    return tests


def worker(kind, folder):
    final = kind.endswith('-final')
    kind = kind.removesuffix('-final')
    node = None
    if kind == 'app':
        node = subprocess.Popen(['node','-e',NODE],cwd=ROOT,stdin=-1,stdout=-1,
                                text=True,encoding='utf8')
    try:
        for name in json.loads(sys.stdin.readline()):
            path = folder/name
            start = time.perf_counter()
            if node:
                print(path,file=node.stdin,flush=True)
                result = json.loads(node.stdout.readline())
                frames = [np.asarray(Image.open(io.BytesIO(base64.b64decode(
                    f['url'].split(',')[1]))).convert('RGB')) for f in result['frames']]
                assert len(frames)==8
                indices = range(len(frames))
            else:
                raw = v.ff('-i',path,'-f','rawvideo','-pix_fmt','rgb24','-')
                frames = np.frombuffer(raw,np.uint8).reshape(60,180,320,3)
                indices = (range(60) if kind=='full' else
                           near_wall(frames) if kind=='relative' else v.select(frames))
            hit = (any([contact(frames[i]) for i in indices]) if final else
                   v.analyze(frames,indices)[0] is not None)
            print(json.dumps([name,hit,len(indices),round((time.perf_counter()-start)*1000,2)]),
                  flush=True)
    finally:
        if node:
            node.stdin.close()
            node.wait()


def bench(kind, folder, tests):
    sys.path.append(str(ROOT/'runtime_music/Lib/site-packages'))
    import psutil
    start = time.perf_counter()
    p = subprocess.Popen([sys.executable,'-B',__file__,kind,str(folder)],stdin=-1,stdout=-1,
                         text=True,encoding='utf8')
    proc = psutil.Process(p.pid)
    print(json.dumps(tests),file=p.stdin,flush=True)
    peak = 0
    while p.poll() is None:
        try:
            rss = 0
            for child in [proc]+proc.children(recursive=True):
                try:
                    rss += child.memory_info().rss
                except psutil.NoSuchProcess:
                    pass
            peak = max(peak,rss)
        except psutil.NoSuchProcess:
            pass
        time.sleep(.015)
    rows = [json.loads(line) for line in p.stdout]
    assert p.returncode==0 and [r[0] for r in rows]==tests
    ms = [r[3] for r in rows]
    misses = [n for n,h,*_ in rows if not h and n.split('-')[1]!='0']
    false = [n for n,h,*_ in rows if h and n.split('-')[1]=='0']
    return dict(total_s=round(time.perf_counter()-start,3),peak_mib=round(peak/2**20,1),
                first_ms=ms[0],median_ms=float(np.median(ms[1:])),p90_ms=float(np.percentile(ms[1:],90)),
                checks=sum(r[2] for r in rows),misses=misses,false=false,rows=rows)


if __name__=='__main__':
    if len(sys.argv)==3:
        worker(sys.argv[1],Path(sys.argv[2]))
    else:
        runs = []
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            final = '--final' in sys.argv
            holdout = '--holdout' in sys.argv or final
            tests = fixtures(folder,holdout,final)
            order0 = ['app','adaptive','full']
            if holdout:
                order0.insert(2,'relative')
            if final:
                order0 = ['app-final','relative-final','full-final']
            for order in (order0,order0[::-1]):
                for kind in order:
                    row = bench(kind,folder,tests)
                    runs.append(dict(kind=kind,**row))
                    print(kind,row['total_s'],row['peak_mib'],row['checks'],len(row['misses']),len(row['false']),flush=True)
        name = 'phase13-final.json' if final else 'phase13-holdout.json' if holdout else 'phase13-results.json'
        (HERE/name).write_text(json.dumps(runs,indent=2),encoding='utf8')
