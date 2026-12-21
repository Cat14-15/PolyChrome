"""Genesis 24. Session-local sharing across language, observation and planning."""
from collections import Counter, OrderedDict
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
import json
import numpy as np
import phase23 as pipeline
from phase23 import editor, language

HERE = Path(__file__).resolve().parent


class Shared:
    """A session is bound to one pair of loaded models and one decoded clip."""
    def __init__(self,models,reuse=True):
        self.models = models
        self.reuse = reuse
        self.clauses = OrderedDict()
        self.key = self.frames = self.observation = self.prediction = None
        self.counts = Counter()
        self.peak_frame_bytes = 0

    def interpret(self,part):
        if self.reuse and part in self.clauses:
            self.counts['language_hits'] += 1
            self.clauses.move_to_end(part)
            return self.clauses[part]
        self.counts['language_calls'] += 1
        answer = language.interpret(self.models[0],part)
        if self.reuse:
            self.clauses[part] = answer
            if len(self.clauses)>32:
                self.clauses.popitem(last=False)
        return answer

    def inspect(self,path):
        # File identity alone cannot detect an edit in place.
        key = sha256(path.read_bytes()).digest() if self.reuse else None
        if self.reuse and key==self.key:
            self.counts['visual_hits'] += 1
        else:
            self.counts['visual_calls'] += 1
            frames = editor.vision.read(path)
            frames.setflags(write=False)
            obs = editor.vision.observe(frames)
            pred = editor.vision.classify(self.models[1],obs) if obs is not None else None
            self.key,self.frames,self.observation,self.prediction = key,frames,obs,pred
            self.peak_frame_bytes = max(self.peak_frame_bytes,frames.nbytes)
        return self.frames,self.observation,self.prediction

    def execute(self,text,source,target,fault=False):
        result = pipeline.execute(self.models,text,source,target,fault,shared=self)
        if result['status']=='verified':
            self.counts['verified_exports'] += 1
        if not self.reuse:
            self.frames = self.observation = None
        return result


def compare(models,folder):
    hit,miss = [HERE/'verified12'/(s+'.mp4') for s in ('after','before')]
    # Replay identical requests from the previous regression suite.
    cases = json.loads((HERE/'verified23/report.json').read_text(encoding='utf8'))
    reference = {}
    timings = []
    for order in [('baseline','lazy','shared'),('shared','lazy','baseline')]:
        for mode in order:
            state = Shared(models,mode=='shared')
            timings_ms = {}
            for name,case in cases.items():
                src = hit if case['source']==hit.name else miss
                target = folder/f'{len(timings)}-{name}.mp4'
                args = (case['text'],src,target,name=='combined')
                start = perf_counter()
                row = (pipeline.execute(models,*args) if mode=='baseline' else state.execute(*args))
                timings_ms[name] = round((perf_counter()-start)*1000,2)
                assert json.loads(json.dumps(row))==case,(name,row,case)
                assert target.exists()==(case['status']=='verified')
                if target.exists():
                    digest = sha256(editor.vision.read(target)).hexdigest()
                    assert reference.setdefault(name,digest)==digest
            result = dict(mode=mode,ms=timings_ms,total_ms=round(sum(timings_ms.values()),2),
                          counts=dict(state.counts),retained_frame_bytes=state.peak_frame_bytes if state.reuse else 0)
            timings.append(result)
            print(mode,result['total_ms'],result['counts'],flush=True)
    assert len(reference)==6
    return timings


def guard_tests(models,folder):
    state = Shared(models)
    target = folder/'blocked.mp4'
    path = folder/'same-name.mp4'
    # A rejected action must not even attempt to open the nonexistent video.
    denied = state.execute('충돌 순간 화면을 흔들고 소리를 없애 줘',path,target)
    assert denied['status']=='unparsed' and not state.counts['visual_calls']
    statuses = []
    for fixture in ('after','after','before','after'):
        path.write_bytes((HERE/'verified12'/(fixture+'.mp4')).read_bytes())
        plan = pipeline.schedule(models,pipeline.REQUEST,path,shared=state)
        statuses.append(plan if isinstance(plan,str) else plan[-1])
    assert statuses==[30,30,'condition_false',30] and state.counts['visual_hits']==1
    for kind,expected in [('hidden','abstain_visibility'),('near','abstain_conflict')]:
        editor.vision.clip(np.random.default_rng(2001),kind,int(kind=='near'),path)
        for _ in range(2):
            assert state.execute(pipeline.REQUEST,path,target)['status']==expected
    assert not target.exists()
    return dict(changed_in_place=statuses,counts=dict(state.counts))


if __name__=='__main__':
    models = editor.language.load(),editor.vision.load()
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        result = dict(guards=guard_tests(models,folder),runs=compare(models,folder))
    (HERE/'phase24-results.json').write_text(json.dumps(result,indent=2),encoding='utf8')
