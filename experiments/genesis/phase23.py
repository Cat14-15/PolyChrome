"""Compose verified single-event edits over a shared source timeline."""
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import numpy as np
import phase20 as editor
import phase22 as language

HERE = Path(__file__).resolve().parent
REQUEST = '충돌 직전에 시간을 느리게 하고, 충돌 순간 화면을 흔들고, 이후에는 원래 속도로 돌아와.'
RESET = {'이후에는 원래 속도로 돌아와','충돌 직후에 원래 속도로 돌아와',
         'after impact return to normal speed'}


def clauses(text):
    s = text.strip().rstrip('.!').lower()
    s = re.sub(r'느리게 하고(?=[,\s])','느리게 해;',s)
    s = re.sub(r'흔들고(?=[,\s])','흔들어;',s)
    return [part.strip().rstrip('.!') for part in re.split(r'(?:[;,]\s*|\s+(?:and then|and|then|그리고)\s+)+',s)]


def schedule(models,text,src,*,shared=None):
    parts = clauses(text)
    if len(parts)<2 or not all(parts):
        return 'incomplete'
    slots = []
    reset = False
    for part in parts:
        if part in RESET:
            reset = True
            continue
        meaning,stop = (language.interpret(models[0],part) if shared is None
                        else shared.interpret(part))
        if stop:
            return stop
        slots.append(meaning)
    if not slots or (reset and (0,1,1,0) not in slots):
        return 'unbound_reset'
    # Resolve all clauses before rendering. The visualization is read only once.
    if shared is None:
        obs = editor.vision.observe(src)
        prediction = editor.vision.classify(models[1],obs) if obs is not None else None
    else:
        src,obs,prediction = shared.inspect(src)
    if obs is None:
        return 'abstain_visibility'
    gap = obs[3]
    anchor = int(gap.argmin())
    event = anchor if gap.min()<=1 else None
    if prediction!=event:
        return 'abstain_conflict'
    if reset and event is None:
        return 'condition_false'
    ops = []
    for cond,when,action,_ in sorted(set(slots)):
        if cond!=int(event is None):
            continue
        n = len(editor.SHAKE if action==0 else editor.SLOW)
        start = anchor+[0,-n,1][when]
        end = start+n
        if start<0 or end>len(src):
            return 'abstain_bounds'
        if reset and action==1 and end>anchor+1:
            return 'reset_conflict'
        if any(a==action and max(lo,start)<min(hi,end) for lo,hi,a in ops):
            return 'overlap_conflict'
        ops.append((start,end,action))
    if not ops:
        return 'condition_false'
    return sorted(ops),anchor+1 if reset else None,anchor


def compose(src,ops,anchor):
    # Two independent tracks: output index -> source index, then screen transform.
    index = np.arange(len(src))
    for start,end,action in ops:
        if action==1:
            # At/after the event, slow first and catch up at the end.
            offsets = np.asarray(editor.SLOW if start<anchor else (0,0,1,1,2,2,3,5,6,8,9,11))
            index[start:end] = start+offsets
    timed = src[index]
    dst = timed.copy()
    for start,end,action in ops:
        if action==0:
            for i in range(end-start):
                editor.edit_one(timed,dst,action,start,i)
    return dst,index


def check(src,path,ops,reset,anchor):
    pixels = editor.v.ff('-i',path,'-f','rawvideo','-pix_fmt','rgb24','-')
    got = np.frombuffer(pixels,np.uint8).reshape(src.shape)
    bad = []
    for t,frame in enumerate(got):
        shift = 0
        source = t
        for lo,hi,act in ops:
            if lo<=t<hi:
                i = t-lo
                if act==0:
                    shift = editor.SHAKE[i]
                elif lo>=anchor:
                    source = lo+(i//2 if i<6 else 3+(3*(i-6)+1)//2)
                else:
                    source = lo+((3*i+1)//2 if i<6 else 9+(i-6)//2)
        if reset is not None and t>=reset and source!=t:
            raise ValueError('Speed not restored')
        expected = src[source]
        if shift:
            expected = np.roll(expected,shift,axis=1)
            if shift>0:
                expected[:,:shift] = src[source,:,:1]
            else:
                expected[:,shift:] = src[source,:,-1:]
        if not np.array_equal(frame,expected):
            bad.append(t)
    return bad


def execute(models,text,source,target,fault=False,*,shared=None):
    src = editor.vision.read(source) if shared is None else source
    plan = schedule(models,text,src,shared=shared)
    row = dict(text=text,source=source.name)
    if isinstance(plan,str):
        return dict(row,status=plan)
    ops,reset,anchor = plan
    if shared is not None:
        src = shared.frames
    dst,index = compose(src,ops,anchor)
    with TemporaryDirectory(dir=target.parent) as tmp:
        draft = Path(tmp)/'draft.mp4'
        if fault:
            dst[31] = src[31]
        editor.encode(draft,source,dst)
        bad = check(src,draft,ops,reset,anchor)
        if bad:
            for t in bad:
                dst[t] = src[index[t]]
                for lo,hi,act in ops:
                    if not act and lo<=t<hi:
                        editor.edit_one(dst,dst,act,lo,t-lo)
            editor.encode(draft,source,dst)
            if check(src,draft,ops,reset,anchor):
                raise ValueError('Unresolved mismatch')
        if editor.audio(source)!=editor.audio(draft):
            raise ValueError('Audio changed')
        draft.replace(target)
    return dict(row,status='verified',ops=ops,reset_from=reset,repaired=bad)


def main():
    models = editor.language.load(),editor.vision.load()
    hit,miss = [HERE/'verified12'/(s+'.mp4') for s in ('after','before')]
    out = HERE/'verified23'
    out.mkdir(exist_ok=True)
    tests = [
        ('combined',REQUEST,hit,[(18,30,1),(30,35,0)]),
        ('reverse','충돌 순간 화면을 흔들어, 충돌 직전에 시간을 느리게 해',hit,[(18,30,1),(30,35,0)]),
        ('english','Slow down time before impact and shake the screen at impact',hit,[(18,30,1),(30,35,0)]),
        ('overlap','충돌 순간 시간을 느리게 하고 충돌 순간 화면을 흔들어',hit,[(30,35,0),(30,42,1)]),
        ('repeat','충돌 순간 화면을 흔들고 충돌 순간 화면을 흔들어',hit,[(30,35,0)]),
        ('branch','충돌 순간 화면을 흔들고 충돌하지 않으면 화면을 흔들어',miss,[(29,34,0)]),
        ('forbid','충돌 직전에 시간을 느리게 하고 충돌 순간 화면을 흔들지 마',hit,'forbid'),
        ('clash','충돌 순간 화면을 흔들고 충돌 직후에 화면을 흔들어',hit,'overlap_conflict'),
        ('reset',REQUEST+', 충돌 순간 시간을 느리게 해',hit,'reset_conflict'),
        ('unsupported','충돌 순간 화면을 흔들고 소리를 없애 줘',hit,'unparsed'),
        ('absent',REQUEST,miss,'condition_false'),
        ('orphan','충돌 순간 화면을 흔들고 이후에는 원래 속도로 돌아와',hit,'unbound_reset')]
    results = {}
    with TemporaryDirectory() as tmp:
        for key,text,src,expected in tests:
            path = Path(tmp)/(key+'.mp4')
            row = execute(models,text,src,path,key=='combined')
            print(key,row['status'],row.get('ops'))
            if isinstance(expected,str):
                assert not path.exists() and row['status']==expected
            else:
                assert row['ops']==expected and path.exists()
                if key=='combined':
                    assert row['repaired']==[31] and row['reset_from']==31
                if key in ('reverse','english'):
                    assert np.array_equal(editor.vision.read(path),editor.vision.read(Path(tmp)/'combined.mp4'))
            results[key] = row
        for key in ('combined','overlap'):
            (out/(key+'.mp4')).write_bytes((Path(tmp)/(key+'.mp4')).read_bytes())
    (out/'report.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf8')


if __name__=='__main__':
    main()
