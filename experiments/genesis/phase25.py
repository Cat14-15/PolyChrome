"""Genesis 25: fixed bilingual holdout and fresh MP4 per compound request."""
from pathlib import Path
import json
import sys

HERE = Path(__file__).resolve().parent
# Two independent, labeled clauses per instruction. Never tune on these examples.
PAIRS = [
 (('공이 벽에 닿기 직전에 시간을 느리게 해 주세요','0110'),('충돌하는 순간 카메라를 흔들어 줘','0000')),
 (('Shake the camera upon impact','0000'),('Please slow down time before the collision','0110')),
 (('벽을 들이받기 바로 전엔 재생을 늦춰 줘','0110'),('공이 부딪치자마자 화면에 진동을 줘','0000')),
 (('As the ball strikes the barrier give the view a jolt','0000'),('Run the footage at half speed just ahead of impact','0110')),
 (('벽을 맞히지 못할 경우 화면을 살짝 흔들어','1000'),('벽에 닿았다면 재생을 느리게 해 줘','0010')),
 (('If the ball goes past without touching the wall shake the view','1000'),('If it makes contact reduce the playback rate','0010')),
 (('충돌 직전에 시간을 느리게 해 주세요','0110'),('벽에 닿는 순간에는 화면을 절대 흔들지 마','0001')),
 (('Please shake the screen upon impact','0000'),('Under no circumstances slow down time after the collision','0211'))]
CASES = [pair for task in PAIRS for pair in task]


def save(name,data):
    (HERE/f'phase25-{name}.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')


if __name__=='__main__' and sys.argv[1:]==['qwen']:
    from phase21 import qwen
    qwen(True,cases=CASES,write=save)


def experiment():
    from hashlib import sha256
    from tempfile import TemporaryDirectory
    from time import perf_counter
    import numpy as np
    import phase18 as lang
    import phase19 as vision
    import phase23 as base
    from phase24 import Shared
    from phase21 import CASES as previous
    seen = {lang.norm(r[0]) for batch in (*lang.dataset(),lang.PROBES,lang.FINAL,previous) for r in batch}
    assert len({lang.norm(t) for t,_ in CASES})==16
    models = lang.load(),vision.load()
    rows = []
    for text,gold in CASES:
        start = perf_counter()
        slots,stop = base.language.interpret(models[0],text)
        rows.append(dict(text=text,expected=gold,answer=''.join(map(str,slots)),stop=stop,
                         ms=round((perf_counter()-start)*1000,3),seen=lang.norm(text) in seen))
    save('language',rows)
    print('known strings',[i for i,r in enumerate(rows) if r['seen']])
    print('exact',sum(r['answer']==r['expected'] for r in rows))
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        rng = np.random.default_rng(2501)
        tasks = []
        for i,clauses in enumerate(PAIRS):
            raw = folder/'raw.mp4'
            path = folder/f'clip{i}.mp4'
            event,x,wall = vision.clip(rng,('normal','colors','mirror')[i%3],int(i in (4,5)),raw)
            # Supply an audio track without giving a cue to the event time.
            vision.video.ff('-y','-i',raw,'-f','lavfi','-i','sine=frequency=220:duration=2',
                            '-c:v','copy','-c:a','aac',path)
            anchor = int(np.abs(x-wall).argmin())
            expected = [] if i>=6 else ([(anchor,anchor+5,0)] if event is None else
                                        [(anchor-12,anchor,1),(anchor,anchor+5,0)])
            tasks.append((', '.join(t for t,_ in clauses),path,expected))
        assert len({sha256(p.read_bytes()).digest() for _,p,_ in tasks})==8
        reference = {}
        results = []
        for mode in ('baseline','shared','shared','baseline'):
            state = Shared(models)
            records = []
            for i,(text,path,expected) in enumerate(tasks):
                target = folder/f'out{len(results)}-{i}.mp4'
                start = perf_counter()
                if mode=='shared':
                    row = state.execute(text,path,target)
                else:
                    row = base.execute(models,text,path,target)
                elapsed = (perf_counter()-start)*1000
                written = target.exists()
                assert written==(row['status']=='verified')
                digest = sha256(vision.read(target)).hexdigest() if written else None
                signature = (row['status'],row.get('ops'),digest)
                assert reference.setdefault(i,signature)==signature
                ok = row.get('ops',[])==expected and written==bool(expected)
                records.append(dict(task=i,expected=expected,status=row['status'],written=written,
                                    correct=ok,actual=row.get('ops',[]),ms=round(elapsed,2)))
            total = round(sum(r['ms'] for r in records),2)
            results.append(dict(mode=mode,rows=records,total_ms=total,counts=dict(state.counts)))
            print(mode,total,[r['status'] for r in records],dict(state.counts),flush=True)
        save('workflow',results)
        # Diagnose vision without the language gate, never write an oracle edit.
        diagnostic = []
        for i,(_,path,expected) in enumerate(tasks[:6]):
            obs = vision.observe(vision.read(path))
            anchor = expected[0][0] if i>=4 else expected[1][0]
            actual = vision.classify(models[1],obs)
            diagnostic.append(dict(task=i,expected_anchor=anchor,
                observed_anchor=int(obs[3].argmin()) if obs is not None else None,
                expected_event=anchor if i<4 else None,predicted_event=actual,
                geometric_event=(int(obs[3].argmin()) if obs is not None and obs[3].min()<=1 else None)))
        save('vision',diagnostic)


def summarize():
    from statistics import mean,median
    def load(name):
        return json.loads((HERE/f'phase25-{name}.json').read_text(encoding='utf8'))
    result = {}
    for name,rows in [('keep272',load('labels')['rows']),('genesis',load('language'))]:
        assert [r['expected'] for r in rows]==[g for _,g in CASES]
        exact = [r['expected']==r['answer'] for r in rows]
        result[name] = dict(exact=sum(exact),both=sum(all(exact[i:i+2]) for i in range(0,16,2)),
             slots=[sum(r['answer'][j]==r['expected'][j] for r in rows) for j in range(4)],
             median_ms=median(r['ms'] for r in rows[1:]))
    runs = load('workflow')
    for mode in ('baseline','shared'):
        selected = [r for r in runs if r['mode']==mode]
        rows = selected[0]['rows']
        result[mode] = dict(mean_ms=round(mean(r['total_ms'] for r in selected),2),
                            completed_pair_ms=round(mean(sum(q['ms'] for q in r['rows'] if q['written']) for r in selected),2),
                            edits=sum(r['correct'] for r in rows[:6]),
                            wrong_files=sum(r['written'] and not r['correct'] for r in rows),
                            blocked=sum(not r['written'] for r in rows[6:]))
    print(result)
    save('summary',result)


if __name__=='__main__' and sys.argv[1:]==['test']:
    experiment()
if __name__=='__main__' and sys.argv[1:]==['summary']:
    summarize()
