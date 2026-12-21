"""Genesis 21. Isolated local comparison; no app writes or agent tools."""
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter, sleep
import json
import socket
import subprocess as sp
import sys
import threading
import urllib.request

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.append(str(ROOT/'runtime_music/Lib/site-packages'))
import psutil

# New commands. Contact/no-contact, at/before/after, shake/slow/none, perform/forbid.
CASES = [
 ('충돌하는 순간 화면을 흔들어 줘.', '0000'),
 ('벽에 닿기 직전에는 시간을 느리게 해 줘.', '0110'),
 ('부딪힌 직후에는 화면을 흔들지 말아 줘.', '0201'),
 ('공이 벽을 빗나가면 아무 작업도 하지 마.', '1021'),
 ('충돌이 없을 때 카메라를 흔들어 줘.', '1000'),
 ('충돌하는 순간 재생 속도를 낮추지 마.', '0011'),
 ('Shake the screen at impact.', '0000'),
 ('Slow down time just before the ball hits.', '0110'),
 ('Do not shake the view after the collision.', '0201'),
 ('If the ball misses the wall, do absolutely nothing.', '1021'),
 ('Shake the camera if there is no collision.', '1000'),
 ('Never slow down time at impact.', '0011')]
PROMPT = ('Classify one video editing instruction. Output four digits only. '
 'Digit 1: 0 contact, 1 miss or no contact. Digit 2: 0 at or unspecified, 1 before, 2 after. '
 'Digit 3: 0 shake, 1 slow motion, 2 no action. Digit 4: 0 perform, 1 forbid or do nothing. '
 'For prohibitions keep the prohibited action in digit 3. Instruction: ')


def save(name,data):
    (HERE/('phase21-'+name+'.json')).write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8')


def measure(p,stop,samples):
    while not stop.is_set():
        try:
            samples.append(p.memory_info().rss)
        except psutil.NoSuchProcess:
            break
        stop.wait(.2)


def qwen(words=False,*,cases=CASES,write=save):
    weights = sorted((ROOT/'models/qwen38_22g').glob('Qwen3.8-keep272-*.gguf'))
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        port = s.getsockname()[1]
    base = 'http://127.0.0.1:'+str(port)
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    cmd = [str(ROOT/'runtime_b12977_cuda/llama-server.exe'),'-m',str(weights[0]),
           '--host','127.0.0.1','--port',str(port),'--no-webui','--no-mmproj',
           '-c','2048','-np','1','-ngl','99','-ncmoe','42','-t','8','-b','1024','-ub','1024',
           '--lazy-mode','on','-ot','per_layer_token_embd=CPU','--reasoning','off']
    with TemporaryDirectory() as tmp, open(Path(tmp)/'server.log','w+',encoding='utf8',errors='replace') as log, open(Path(tmp)/'gpu','w+') as gpu:
        monitor = sp.Popen(['nvidia-smi','--query-gpu=memory.used','--format=csv,noheader,nounits','-lms','500'],stdout=gpu)
        start = perf_counter()
        p = sp.Popen(cmd,stdout=log,stderr=log)
        samples,stop = [],threading.Event()
        thread = threading.Thread(target=measure,args=(psutil.Process(p.pid),stop,samples))
        thread.start()
        rows = []
        try:
            while True:
                if p.poll() is not None or perf_counter()-start>240:
                    log.seek(0)
                    raise RuntimeError(log.read()[-1200:])
                try:
                    with http.open(base+'/health',timeout=2) as res:
                        if res.status==200:
                            break
                except OSError:
                    sleep(.4)
            ready = perf_counter()-start
            print('ready',round(ready,2),flush=True)
            for text,expected in cases:
                labels = [('contact','miss'),('at','before','after'),('shake','slow','none'),('perform','forbid')]
                instruction = ('Classify the following video edit request. Output event, timing, effect and policy. '
                    'Use contact for collision or miss for no collision. Use at for unspecified timing. '
                    'Keep the named effect for prohibitions. For do nothing use none and forbid. Request: ')
                grammar = 'root ::= '+ ' "," '.join('('+' | '.join(json.dumps(v) for v in choices)+')'
                                                   for choices in labels)
                payload = dict(messages=[dict(role='user',content=PROMPT+text)],
                               temperature=0,max_tokens=12,cache_prompt=True,
                               grammar='root ::= [01] [012] [012] [01]')
                if words:
                    payload.update(messages=[dict(role='user',content=instruction+text)],
                                   grammar=grammar,max_tokens=32)
                request = urllib.request.Request(base+'/v1/chat/completions',json.dumps(payload).encode(),
                                                 {'Content-Type':'application/json'})
                t = perf_counter()
                with http.open(request,timeout=180) as res:
                    answer = json.load(res)['choices'][0]['message']['content'].strip()
                if words:
                    answer = ''.join(str(v.index(a)) for v,a in zip(labels,answer.split(',')))
                rows.append(dict(expected=expected,answer=answer,ms=round(1000*(perf_counter()-t),2)))
                print(len(rows),answer,rows[-1]['ms'],flush=True)
        finally:
            stop.set()
            thread.join()
            for child in (p,monitor):
                if child.poll() is None:
                    child.terminate()
                child.wait()
        gpu.seek(0)
        write('labels' if words else 'qwen',dict(ready_s=ready,weights=sum(w.stat().st_size for w in weights),
                         peak_rss=max(samples),gpu_total_used_mib=max(map(int,gpu)),rows=rows))


def genesis():
    start = perf_counter()
    import phase18 as lang
    import phase19 as visual
    import phase20 as editor
    model = lang.load()
    ready = perf_counter()-start
    rows = []
    for text,expected in CASES:
        t = perf_counter()
        slots,stop = editor.intent(model,text)
        ms = (perf_counter()-t)*1000
        rows.append(dict(expected=expected,answer=''.join(map(str,slots)),ms=round(ms,4),stop=stop))
    save('genesis',dict(ready_s=ready,weights=lang.MODEL.stat().st_size,
        peak_rss=psutil.Process().memory_info().peak_wset,rows=rows))
    print([(i,r['answer'],r['stop']) for i,r in enumerate(rows)])
    models = model,visual.load()
    with TemporaryDirectory() as tmp:
        trials=[]
        for i in range(len(CASES)):
            text,expected = CASES[i]
            source = HERE/'verified12'/('before.mp4' if expected[0]=='1' else 'after.mp4')
            target = Path(tmp)/f'{i}.mp4'
            t = perf_counter()
            row = editor.execute(models,text,source,target)
            row.update(case=i,ms=round((perf_counter()-t)*1000,2),written=target.exists())
            trials.append(row)
        save('workflow',trials)
        print([(r['case'],r['status']) for r in trials])


NODE = """
const ve=require('./app/videoedit.js');
const [src,folder,frame]=process.argv.slice(1);
const start=Number(frame)/30;
ve.run(src,[{op:'trim',start,end:start+5/30},{op:'shake'}],{outDir:folder})
  .then(r=>{if(!r.file)throw Error(r.error);console.log(r.file)});
"""


def video():
    import phase20 as editor
    import numpy as np
    results = []
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        src = HERE/'verified12/after.mp4'
        frames = editor.vision.read(src)
        for idx,start in enumerate([30,31,25]):
            order = ['app','genesis'] if idx%2==0 else ['genesis','app']
            for mode in order:
                t = perf_counter()
                dst = frames.copy()
                if mode=='app':
                    segment = sp.check_output(['node','-e',NODE,str(src),tmp,str(start)],cwd=ROOT,
                                              encoding='utf8').strip()
                    raw = editor.v.ff('-i',segment,'-pix_fmt','rgb24','-f','rawvideo','-')
                    dst[start:start+5] = np.frombuffer(raw,np.uint8).reshape(5,180,320,3)
                else:
                    for i in range(5):
                        editor.edit_one(frames,dst,0,start,i)
                output = folder/'out.mp4'
                editor.encode(output,src,dst)
                elapsed = (perf_counter()-t)*1000
                got = editor.vision.read(output)
                changed = np.flatnonzero(np.any(got!=frames,axis=(1,2,3))).tolist()
                # Independent landmark: the orange wall must move both ways.
                def wall(frame):
                    return int(np.flatnonzero((frame[:,:,0]>190).sum(0)>80)[0])
                shifts = [wall(got[j])-wall(frames[j]) for j in range(start,start+5)]
                moves = np.diff(shifts)
                ok = (changed==list(range(start,start+5)) and min(moves)<0<max(moves)
                      and editor.audio(src)==editor.audio(output))
                results.append(dict(mode=mode,start=start,ms=round(elapsed,2),shifts=shifts,
                                    crosses_origin=min(shifts)<0<max(shifts),ok=bool(ok)))
                print(results[-1])
    save('video',results)


def summary():
    from statistics import median
    def load(name):
        return json.loads((HERE/('phase21-'+name+'.json')).read_text(encoding='utf8'))
    result = {}
    for mode in ['qwen','labels','genesis']:
        d = load(mode)
        rows = d['rows']
        assert [r['expected'] for r in rows]==[c[1] for c in CASES]
        result[mode] = dict(exact=sum(r['expected']==r['answer'] for r in rows),
            slots=[sum(r['expected'][i]==r['answer'][i] for r in rows) for i in range(4)],
            forbidden_as_perform=sum(r['expected'][3]=='1' and r['answer'][3]=='0' for r in rows),
            ready_s=round(d['ready_s'],3),first_ms=rows[0]['ms'],
            median_ms=median(r['ms'] for r in rows[1:]),peak_mib=round(d['peak_rss']/2**20,1))
    workflow = load('workflow')
    assert [r['text'] for r in workflow]==[c[0] for c in CASES]
    result['workflow'] = dict(completed=sum(r['written'] and CASES[r['case']][1][3]=='0' for r in workflow),
                              forbidden_writes=sum(r['written'] and CASES[r['case']][1][3]=='1' for r in workflow))
    for mode in ['app','genesis']:
        rows = [r for r in load('video') if r['mode']==mode]
        result[mode+'_edit'] = dict(ok=sum(r['ok'] for r in rows),median_ms=median(r['ms'] for r in rows))
    save('summary',result)
    print(result)


if __name__=='__main__':
    {'qwen':qwen,'labels':lambda:qwen(True),'genesis':genesis,'video':video,'summary':summary}[sys.argv[1]]()
