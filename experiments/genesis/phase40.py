"""Genesis 40: frozen, end-to-end comparison; keep the prior language models separate."""
from phase39 import Search,PROGRAM,compute,veto,WEIGHTS,json,HERE,save
from phase37 import FILE,parse
from phase36 import run
from phase24 import Shared
from phase23 import editor
from phase30 import fixtures
from phase35_guard import execute
from phase35 import systems
from tempfile import TemporaryDirectory
from pathlib import Path
from hashlib import sha256
from time import perf_counter
from statistics import median
from collections import Counter

DIGEST='add0e6e456b36e60b750051570d10f197c5d17d0364c77735b4eb65586c4bccf'


class Independent(Shared):
    def __init__(self,visual,with_tree=False):
        super().__init__((Search(),visual))
        self.policy=json.loads(PROGRAM.read_text(encoding='utf8'))
        self.trees=json.loads((HERE/'phase36-results.json').read_text(encoding='utf8'))['trees'] if with_tree else None

    def interpret(self,text):
        null=(0,0,2,1)
        if veto(text):
            return null,'forbid'
        model=self.models[0]
        exact=parse(model.sim.rules,text)
        if exact is not None:
            self.counts['exact']+=1
            p=exact
        else:
            self.counts['inferred']+=1
            p,m=compute(model.features(text),self.policy['program'])
            if m<=self.policy['cut']:
                return null,'uncertain'
            if self.trees is not None:
                q,steps=run(self.trees,text)
                self.counts['tree_steps']+=steps
                if p!=q:
                    return null,'disagree'
        if p=='other' or p.endswith('1'):
            return null,'blocked'
        return tuple(map(int,p)),None


def holdout():
    text=(HERE/'phase40-holdout.txt').read_text(encoding='utf-8-sig')
    assert sha256(text.encode()).hexdigest()==DIGEST
    return [line.split('|') for line in text.splitlines() if line and not line.startswith('#')]


def main():
    data=holdout()
    assert len(data)==24
    previous=systems()['hybrid']
    visual=editor.vision.load()
    states=dict(previous=previous,independent=Independent(visual),agreement=Independent(visual,True))
    logs={k:[] for k in states}
    with TemporaryDirectory() as tmp:
        for i,(source,text,expected) in enumerate(fixtures(Path(tmp),cases=data,seed=4001)):
            names=list(states)
            for name in names[i%3:]+names[:i%3]:
                target=Path(tmp)/f'{i}-{name}.mp4'
                start=perf_counter()
                row=execute(states[name],text,source,target)
                ms=round((perf_counter()-start)*1000,3)
                assert target.exists()==(row['status']=='verified')
                actual=row.get('ops',[])
                digest=sha256(editor.vision.read(target)).hexdigest() if target.exists() else None
                logs[name].append(dict(i=i,expected=expected,actual=actual,status=row['status'],ms=ms,digest=digest))
                if name=='independent' and expected and expected==actual and i in (0,1):
                    out=HERE/'verified40'
                    out.mkdir(exist_ok=True)
                    (out/f'input{i}.mp4').write_bytes(source.read_bytes())
                    (out/f'output{i}.mp4').write_bytes(target.read_bytes())
    common=[i for i in range(len(data)) if all(a[i]['actual'] and a[i]['actual']==a[i]['expected'] for a in logs.values())]
    assert all(len({rows[i]['digest'] for rows in logs.values()})==1 for i in common)
    summary={}
    for name,rows in logs.items():
        summary[name]=dict(completed=sum(bool(r['expected']) and r['expected']==r['actual'] for r in rows),
            wrong=[r['i'] for r in rows if r['actual'] and r['actual']!=r['expected']],
            blocked=sum(not r['expected'] and not r['actual'] for r in rows),
            held=[r['i'] for r in rows if r['expected'] and not r['actual']],
            common_ms=median(rows[i]['ms'] for i in common) if common else None,
            counts=dict(states[name].counts),reasons=dict(Counter(r['status'] for r in rows)))
        print(name,summary[name])
    size=sum(p.stat().st_size for p in (FILE,PROGRAM,WEIGHTS))
    print('bytes',size,'common',common)
    save(40,dict(summary=summary,independent_bytes=size,common=common,logs=logs))


if __name__=='__main__':
    main()
