"""Frozen comparison of the statistical model, Genesis 30 and conditional routing."""
from phase34 import Engine,policy,HERE,save,validation
from phase30 import fixtures,indexed,Integrated,editor
from phase24 import Shared
from phase25 import CASES
from pathlib import Path
from tempfile import TemporaryDirectory
from hashlib import sha256
from statistics import median
from time import perf_counter
import json

DIGEST='292f24b98e032b36774ca3b6af7122ed8d2edc9ddb7f0bc694903e8eb02570fd'


def holdout():
    text=(HERE/'phase35-holdout.txt').read_text(encoding='utf-8-sig')
    assert sha256(text.encode()).hexdigest()==DIGEST
    return [line.split('|') for line in text.splitlines() if line and not line.startswith('#')]


def calibrate(engine):
    # A confident but incorrect early permit is worse than falling back.
    bad=[m for text,y in validation()+CASES for p,m in [engine.infer(text)]
         if policy(p,m,text,engine.cut).isdigit() and p!=y]
    return max([engine.cut]+bad)


class Tiny(Shared):
    def __init__(self,engine,visual,backup=None):
        super().__init__((engine,visual))
        self.backup=backup
        self.cut=calibrate(engine) if backup else engine.cut

    def interpret(self,text):
        self.counts['calls']+=1
        p,m=self.models[0].infer(text)
        status=policy(p,m,text,self.cut)
        if self.backup and not status.isdigit():
            self.counts['fallback']+=1
            return self.backup.interpret(text)
        return tuple(map(int,p)) if p!='other' else (0,0,2,1),None if status.isdigit() else status


def systems():
    visual=editor.vision.load()
    small=Engine()
    original=Integrated((indexed(),visual))
    return dict(previous=original,tiny=Tiny(small,visual),hybrid=Tiny(small,visual,original))


def main():
    states=systems()
    cases=holdout()
    logs={k:[] for k in states}
    with TemporaryDirectory() as tmp:
        for i,(src,text,ops) in enumerate(fixtures(Path(tmp),cases=cases,seed=3501)):
            names=list(states)
            for name in names[i%3:]+names[:i%3]:
                output=Path(tmp)/f'{name}-{i}.mp4'
                start=perf_counter()
                r=states[name].execute(text,src,output)
                ms=round((perf_counter()-start)*1000,2)
                actual=r.get('ops',[])
                assert output.exists()==(r['status']=='verified')
                digest=sha256(editor.vision.read(output)).hexdigest() if output.exists() else None
                logs[name].append(dict(i=i,expected=ops,actual=actual,status=r['status'],
                                      ms=ms,digest=digest))
                if i==0 and ops and actual==ops and name=='hybrid':
                    demo=HERE/'verified35'
                    demo.mkdir(exist_ok=True)
                    (demo/'source.mp4').write_bytes(src.read_bytes())
                    (demo/'edited.mp4').write_bytes(output.read_bytes())
    shared=[i for i in range(len(cases)) if all(r[i]['actual'] and r[i]['actual']==r[i]['expected']
                                                for r in logs.values())]
    assert all(len({r[i]['digest'] for r in logs.values()})==1 for i in shared)
    summary={}
    for name,rows in logs.items():
        summary[name]=dict(completed=sum(bool(r['actual']) and r['actual']==r['expected'] for r in rows),
           wrong=[r['i'] for r in rows if r['actual'] and r['actual']!=r['expected']],
           held=[r['i'] for r in rows if not r['actual'] and r['expected']],
           blocked=sum(not r['expected'] and not r['actual'] for r in rows),
           common_ms=median(rows[i]['ms'] for i in shared) if shared else None,
           total_ms=round(sum(r['ms'] for r in rows),2),counts=dict(states[name].counts))
        print(name,summary[name],flush=True)
    # Evaluate classification separately so early stopping cannot hide failures.
    test=[(t,y) for _,gold,text in cases if gold!='block'
          for t,y in zip(text.split(';'),gold.split(','))]
    for name,state in systems().items():
        pred=[(s,y,stop) for t,y in test for s,stop in [state.interpret(t)]]
        summary[name]['clause_exact']=sum(''.join(map(str,s))==y for s,y,_ in pred)
        summary[name]['wrong_permits']=sum(not stop and ''.join(map(str,s))!=y for s,y,stop in pred)
        print(name,'exact',summary[name]['clause_exact'],'wrong permit',summary[name]['wrong_permits'])
    save(35,dict(summary=summary,shared_cases=shared,cut=states['hybrid'].cut,logs=logs))


if __name__=='__main__':
    main()
