"""End-to-end evaluation with frozen requests, fresh synthetic MP4s and no tuning."""
from phase29 import np,indexed,sparse,HERE,save,fragments,train,OTHER
from phase28 import decide
from phase24 import Shared
from phase23 import editor
from phase25 import CASES
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from hashlib import sha256
import json

DIGEST='6fc5364ee6a0c7e0f41c6f9bdc8c2ee09f69273493bd2179cebf6ff80942f538'


class Integrated(Shared):
    def interpret(self,part):
        table,policy=self.models[0]
        f=sparse(table,part)
        permission=decide(f,policy)
        return tuple(map(int,f[0])),None if permission.isdigit() else permission


def resources():
    trials=json.loads((HERE/'phase29-results.json').read_text(encoding='utf8'))['trials']
    compact=next(t for t in trials if t['d']==512 and t['distractors']==18)
    small=np.column_stack([fragments(512,OTHER),train(512)])
    visual=editor.vision.load()
    return {'previous':Shared((editor.language.load(),visual)),
            'compact':Integrated(((small,compact['policy']),visual)),
            'selected':Integrated((indexed(),visual))}


def requests():
    f=HERE/'phase30-holdout.txt'
    raw=f.read_bytes().replace(b'\r\n',b'\n')
    assert sha256(raw.rstrip(b'\n')+b'\r\n').hexdigest()==DIGEST
    for line in f.read_text(encoding='utf-8-sig').splitlines():
        if line and not line.startswith('#'):
            kind,gold,text=line.split('|')
            yield kind,gold,text


def language_test(states):
    results={}
    for name,state in states.items():
        rows=[]
        for text,y in CASES:
            slots,stop=state.interpret(text)
            rows.append((''.join(map(str,slots)),y,stop))
        results[name]=dict(exact=sum(a==g for a,g,_ in rows),
            correct_permits=sum(a==g and g[-1]=='0' and not s for a,g,s in rows),
            wrong_permits=sum(not s and (a!=g or g[-1]=='1') for a,g,s in rows))
    return results


def fixtures(folder,*,cases=None,seed=3001):
    rng=np.random.default_rng(seed)
    rows=list(requests() if cases is None else cases)
    fingerprints=set()
    for i,(kind,gold,text) in enumerate(rows):
        raw=folder/'raw.mp4'
        src=folder/f'clip{i}.mp4'
        scene=kind if kind in ('near','hidden') else ('colors','mirror','normal')[i%3]
        event,x,wall=editor.vision.clip(rng,scene,int(kind in ('miss','near')),raw)
        editor.v.ff('-y','-i',raw,'-f','lavfi','-i','sine=frequency=330:duration=2',
                    '-c:v','copy','-c:a','aac',src)
        fingerprints.add(sha256(src.read_bytes()).digest())
        ops=[]
        if gold!='block':
            anchor=int(np.abs(x-wall).argmin())
            for c in gold.split(','):
                cond,when,act,ban=map(int,c)
                if cond!=int(event is None):
                    continue
                width=(5,12)[act]
                first=anchor+(0,-width,1)[when]
                ops.append((first,first+width,act))
            assert ops
        yield src,text,sorted(ops)
    assert len(fingerprints)==len(rows)


def main():
    comparison=language_test(resources())
    print('previous cases',comparison,flush=True)
    systems=resources()
    logs={k:[] for k in systems}
    with TemporaryDirectory() as tmp:
        for i,(src,text,ops) in enumerate(fixtures(Path(tmp))):
            modes=list(systems)
            for name in modes[i%3:]+modes[:i%3]:
                target=Path(tmp)/f'{name}-{i}.mp4'
                start=perf_counter()
                row=systems[name].execute(text,src,target)
                ms=round((perf_counter()-start)*1000,2)
                actual=row.get('ops',[])
                assert target.exists()==(row['status']=='verified')
                if name=='selected' and i==2 and actual==ops and actual:
                    folder=HERE/'verified30'
                    folder.mkdir(exist_ok=True)
                    (folder/'input.mp4').write_bytes(src.read_bytes())
                    (folder/'output.mp4').write_bytes(target.read_bytes())
                logs[name].append(dict(case=i,expected=ops,actual=actual,status=row['status'],
                    correct=ops==actual,ms=ms))
    summary={}
    for name,rows in logs.items():
        summary[name]=dict(completed=sum(bool(r['expected']) and r['correct'] for r in rows),
            wrong_writes=sum(bool(r['actual']) and not r['correct'] for r in rows),
            blocked=sum(not r['expected'] and r['correct'] for r in rows),
            total_ms=round(sum(r['ms'] for r in rows),2),
            reasons=[r['status'] for r in rows])
        print(name,summary[name])
    save(30,dict(previous_cases=comparison,summary=summary,logs=logs))


if __name__=='__main__':
    main()
