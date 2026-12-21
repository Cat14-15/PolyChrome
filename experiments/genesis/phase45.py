"""Validate inferred units, then evaluate fresh RGB clips and long commands."""
from phase43 import compile_rules,fast,stream,MODEL,export,binary,learn,commands,save,HERE
from phase44 import MODEL as PROGRAM,motion,reference
from hashlib import sha256
from time import perf_counter
from tempfile import TemporaryDirectory
from pathlib import Path
from collections import Counter
import numpy as np
import json
from phase23 import editor

DIGEST='9a1a9085672ecc2f75af6f8ccf590839bd2603ac025bbae17698183cbf0ec863'
CLEAN=HERE/'phase45-rules.json'


def holdout():
    text=(HERE/'phase45-holdout.txt').read_text(encoding='utf-8-sig')
    assert sha256(text.encode()).hexdigest()==DIGEST
    return [line.split('|') for line in text.splitlines() if line and not line.startswith('#')]


def original():
    return {tuple(k.split()):v for k,v in json.loads(MODEL.read_text(encoding='utf8')).items()}


def scale():
    # Confirm each meaning in an independent partner context.
    old=original()
    checked={}
    for l in (0,1):
        checked.update(learn(list(stream(32,l,4501,512))))
    clean={k:[pair for pair in values if tuple(pair) in checked.get(k,())] for k,values in old.items()}
    clean={k:v for k,v in clean.items() if v}
    # A word present for every value of a field (e.g. "pixels") is not
    # evidence for any one value. Drop non-discriminating mappings.
    distinct={}
    for k,values in clean.items():
        counts=Counter(pair[0] for pair in values)
        keep=[pair for pair in values if counts[pair[0]]==1]
        if keep:
            distinct[k]=keep
    result=[]
    for rules in (old,clean,distinct):
        root=compile_rules(rules)
        stats=Counter()
        start=perf_counter()
        for text,y in commands(32):
            got=fast(root,text)
            stats['correct' if got==y else 'held' if got is None else 'wrong']+=1
        ms=1000*(perf_counter()-start)
        invalid=0
        for l in (0,1):
            for s,y in stream(32,l,4502,1024):
                # Remove the entire magnitude phrase, preserving other fields.
                mag=f'by {y[3]} pixels' if l else f'{y[3]}픽셀'
                tokens=s.split()
                j=tokens.index(mag.split()[0])
                short=' '.join(tokens[:j]+tokens[j+len(mag.split()):])
                invalid+=fast(root,short) is not None
        result.append(dict(stats,invalid_permits=invalid,ms=round(ms,2),
                         edges=sum(map(len,rules.values())),bytes=len(binary(export(rules)))))
    print(result,flush=True)
    save('45-scale',result)
    assert result[-1].get('wrong',0)==0 and result[-1]['correct']==71680
    CLEAN.write_bytes(binary(export(distinct)))
    return distinct


def plan(root,text,frames,visual):
    parts=text.split(';')
    codes=[fast(root,part) for part in parts]
    if not all(codes):
        return 'unknown'
    obs=editor.vision.observe(frames)
    if obs is None:
        return 'hidden'
    anchor=int(obs[3].argmin())
    event=anchor if obs[3].min()<=1 else None
    if editor.vision.classify(visual,obs)!=event:
        return 'conflict'
    tasks=[]
    for c,axis,effect,a,n in sorted(set(codes)):
        if (event is None)!=(c==3):
            continue
        start=anchor+([0,-n,1,0][c])
        if start<0 or start+n>len(frames):
            return 'bounds'
        if any(axis==other and lo<start+n and start<lo+length for lo,other,_,_,length in tasks):
            return 'overlap'
        tasks.append((start,axis,effect,a,n))
    return tasks or 'unmet'


def offsets(tasks,programs):
    delta=np.zeros((60,2),int)
    for start,axis,effect,a,n in tasks:
        delta[start:start+n,axis]=motion(programs[effect],a,n)
    return delta


def oracle(gold,anchor,miss):
    delta=np.zeros((60,2),int)
    for term in gold.split(';'):
        event,axis,effect,amp,n=map(int,term.split(':'))
        if (event==3)!=miss:
            continue
        start=anchor-n if event==1 else anchor+int(event==2)
        for j,d in enumerate(reference(effect,amp,n)):
            delta[start+j,axis]=d
    return delta


def translate(frames,delta):
    out=frames.copy()
    for i,(dx,dy) in enumerate(delta):
        if dx or dy:
            out[i]=frames[i][np.clip(np.arange(180)-dy,0,179)[:,None],
                             np.clip(np.arange(320)-dx,0,319)]
    return out


def verify(src,output,frames,delta):
    data=editor.v.ff('-i',output,'-f','rawvideo','-pix_fmt','rgb24','-')
    actual=np.frombuffer(data,np.uint8).reshape(frames.shape)
    for i,(dx,dy) in enumerate(delta):
        expected=frames[i]
        if dx or dy:
            pad=max(abs(dx),abs(dy))
            extended=np.pad(expected,((pad,pad),(pad,pad),(0,0)),mode='edge')
            expected=extended[pad-dy:pad-dy+180,pad-dx:pad-dx+320]
        if not np.array_equal(actual[i],expected):
            return False
    return editor.audio(src)==editor.audio(output)


def run(transfer=False):
    if not transfer:
        scale()
    rules=json.loads(CLEAN.read_text(encoding='utf8'))
    rule_file=CLEAN
    if transfer:
        from phase26 import EVENTS
        for language in EVENTS:
            for event,aliases in enumerate(language):
                for text in aliases:
                    assert rules.setdefault(text,[[0,event]])==[[0,event]]
        rule_file=HERE/'phase45-transfer-rules.json'
        rule_file.write_bytes(binary(rules))
    root=compile_rules({tuple(k.split()):v for k,v in rules.items()})
    if transfer:
        assert all(fast(root,s)==y for s,y in commands(32))
    programs=json.loads(PROGRAM.read_text(encoding='utf8'))
    visual=editor.vision.load()
    rng=np.random.default_rng(4503)
    report=[]
    clips=set()
    with TemporaryDirectory() as tmp:
        folder=Path(tmp)
        for i,(scenario,gold,text) in enumerate(holdout()):
            raw=folder/'raw.mp4'
            src=folder/'source.mp4'
            target=folder/f'out{i}.mp4'
            scene=scenario if scenario in ('hidden','near') else ('normal','colors','mirror')[i%3]
            missing=scenario in ('miss','near')
            _,positions,wall=editor.vision.clip(rng,scene,int(missing),raw)
            clips.add(sha256(raw.read_bytes()).digest())
            editor.v.ff('-y','-i',raw,'-f','lavfi','-i','sine=frequency=440:duration=2',
                        '-c:v','copy','-c:a','aac',src)
            start=perf_counter()
            frames=editor.vision.read(src)
            tasks=plan(root,text,frames,visual)
            row=dict(case=i,requested=gold!='block',clauses=len(text.split(';')))
            if isinstance(tasks,str):
                row.update(status=tasks,correct=gold=='block',written=False)
            else:
                delta=offsets(tasks,programs)
                editor.encode(target,src,translate(frames,delta))
                anchor=int(np.abs(positions-wall).argmin())
                expected=oracle(gold,anchor,missing) if gold!='block' else None
                correct=expected is not None and np.array_equal(delta,expected) and verify(src,target,frames,expected)
                row.update(status='verified' if correct else 'wrong',written=True,correct=correct,tasks=tasks)
                if correct and i in ((10,) if transfer else (0,1,8,9)):
                    demo=HERE/'verified45'
                    demo.mkdir(exist_ok=True)
                    (demo/f'input{i}.mp4').write_bytes(src.read_bytes())
                    (demo/f'output{i}.mp4').write_bytes(target.read_bytes())
            row['ms']=round(1000*(perf_counter()-start),2)
            report.append(row)
            print(i,row['status'],flush=True)
    assert len(clips)==len(report)==22
    metrics=dict(completed=sum(r['correct'] and r['requested'] for r in report),
        wrong=[r['case'] for r in report if r['written'] and not r['correct']],
        blocked=sum(r['correct'] and not r['requested'] for r in report),
        held=[r['case'] for r in report if r['requested'] and not r['written']],
        rule_bytes=rule_file.stat().st_size,program_bytes=PROGRAM.stat().st_size)
    print(metrics)
    save('45-transfer' if transfer else 45,dict(metrics=metrics,rows=report))


if __name__=='__main__':
    import sys
    run('--transfer' in sys.argv)
