"""Genesis 20: constrained bilingual editing of Genesis 12/19 fixtures only."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import re
import subprocess
import numpy as np
import phase10 as v
import phase18 as language
import phase19 as vision

HERE = Path(__file__).resolve().parent
SHAKE = (6,-5,4,-3,1)
# Retiming is local: compress one half to leave room for a 0.5x interval.
SLOW = (0,2,3,5,6,8,9,9,10,10,11,11)
EVENTS = {
    '공이 벽에 닿는 순간': (0,0), '충돌하는 순간': (0,0),
    '충돌하기 직전에는': (0,1), '충돌 직후에': (0,2),
    '충돌하지 않으면': (1,0), 'at impact': (0,0), 'before impact': (0,1),
    'after impact': (0,2), 'on a miss': (1,0)}
ACTIONS = {'화면을 흔들어':0,'화면을 흔들어 줘':0,'시간을 느리게 해':1,
           'shake the screen':0,'slow down time':1}


def intent(model,text):
    params,cut = model
    rows = [(text,0,0,0,0)]
    pred,_,_ = language.infer(params,rows,'adaptive',cut)
    full,_,_ = language.infer(params,rows,'full')
    slots = tuple(map(int,pred[0]))
    if slots[-1] or full[0,-1]:
        explicit = re.search(r"지\s*마|하지\s*말|\b(never|avoid|do not|don't|do nothing)\b",text.lower())
        return slots,'forbid' if explicit else 'abstain_language'
    # Only affirmative, single-clause forms can authorize edits.
    normalized = ' '.join(re.sub('[,.!?]',' ',text.lower()).split())
    for event,condition in EVENTS.items():
        for phrase,action in ACTIONS.items():
            if normalized in (event+' '+phrase,phrase+' '+event):
                if slots==(*condition,action,0) and np.array_equal(pred,full):
                    return slots,None
    return slots,'abstain_language'


def plan(visual,frames,slots):
    obs = vision.observe(frames)
    if obs is None:
        return 'abstain_visibility'
    gap = obs[3]
    closest = int(gap.argmin())
    geometric = closest if gap.min()<=1 else None
    if vision.classify(visual,obs)!=geometric:
        return 'abstain_conflict'
    condition,when,action,_ = slots
    if condition!=int(geometric is None):
        return 'condition_false'
    # A miss is anchored at closest approach.
    n = len(SHAKE) if action==0 else len(SLOW)
    start = closest+(-n if when==1 else 1 if when==2 else 0)
    if start<0 or start+n>len(frames):
        return 'abstain_bounds'
    return closest,start,n


def edit_one(src,dst,action,start,i):
    t = start+i
    if action==0:
        dx = SHAKE[i]
        dst[t] = src[t][:,np.clip(np.arange(320)-dx,0,319)]
    else:
        dst[t] = src[start+SLOW[i]]


def encode(path,source,frames):
    subprocess.run(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24',
        '-s','320x180','-r','30','-i','pipe:0','-i',str(source),'-map','0:v:0',
        '-map','1:a:0','-c:v','libx264rgb','-crf','0','-c:a','copy',str(path)],
        input=frames.tobytes(),check=True)


def audio(path):
    return v.ff('-i',path,'-map','0:a:0','-f','s16le','-')


def verify(src,output,action,start,n):
    # Decode the exported MP4. Compare with source by slicing, not edit_one.
    data = v.ff('-i',output,'-pix_fmt','rgb24','-f','rawvideo','-')
    got = np.frombuffer(data,np.uint8).reshape(src.shape)
    changed = np.any(got!=src,axis=(1,2,3))
    if changed[:start].any() or changed[start+n:].any():
        raise ValueError('Unexpected edit outside planned interval')
    bad = []
    for i in range(n):
        t = start+i
        if action==0:
            d = SHAKE[i]
            if d>0:
                ok = np.array_equal(got[t,:,d:],src[t,:,:-d]) and (got[t,:,:d]==src[t,:,:1]).all()
            else:
                ok = np.array_equal(got[t,:,:d],src[t,:,-d:]) and (got[t,:,d:]==src[t,:,-1:]).all()
        else:
            offset = round(i*1.5+.001) if i<6 else 9+(i-6)//2
            ok = np.array_equal(got[t],src[start+offset])
        if not ok:
            bad.append(t)
    return bad,np.flatnonzero(changed).tolist()


def execute(models,text,source,target,inject=False,*,interpret=intent):
    slots,stop = interpret(models[0],text)
    result = dict(text=text,source=source.name,slots=language.describe(slots))
    if stop:
        return dict(result,status=stop)
    src = vision.read(source)
    decision = plan(models[1],src,slots)
    if isinstance(decision,str):
        return dict(result,status=decision)
    event,start,n = decision
    action = slots[2]
    dst = src.copy()
    for i in range(n):
        edit_one(src,dst,action,start,i)
    if inject:
        dst[start+1] = src[start+1]
    with TemporaryDirectory(dir=target.parent) as tmp:
        draft = Path(tmp)/'draft.mp4'
        for attempt in range(2):
            encode(draft,source,dst)
            bad,changed = verify(src,draft,action,start,n)
            if not bad:
                break
            if attempt:
                raise ValueError('Repair failed')
            for t in bad:
                edit_one(src,dst,action,start,t-start)
            result['repaired'] = bad
        if audio(source)!=audio(draft):
            raise ValueError('Audio changed')
        draft.replace(target)
    return dict(result,status='verified',event=event,window=[start,start+n-1],
                changed=changed,passes=attempt+1,file=target.name)


def main():
    models = language.load(),vision.load()
    out = HERE/'verified20'
    out.mkdir(exist_ok=True)
    hit,miss = [HERE/'verified12'/(name+'.mp4') for name in ('after','before')]
    shake = '공이 벽에 닿는 순간 화면을 흔들어 줘'
    cases = [
        ('shake',shake,hit,'verified'),
        ('slow','충돌하기 직전에는 시간을 느리게 해',hit,'verified'),
        ('post','after impact, shake the screen',hit,'verified'),
        ('miss','on a miss, shake the screen',miss,'verified'),
        ('skip',shake,miss,'condition_false'),
        ('skip2','on a miss, shake the screen',hit,'condition_false'),
        ('ban','공이 벽에 닿는 순간 화면을 흔들지 마',hit,'forbid'),
        ('nothing','충돌하지 않으면 아무것도 하지 마',miss,'forbid'),
        ('unknown','화면을 빨간색으로 바꿔',hit,'abstain_language'),
        ('negative',"Don't slow the video down at the moment of impact.",hit,'blocked'),
        ('negative2','If the ball misses the wall, avoid camera shake.',miss,'blocked')]
    report = []
    with TemporaryDirectory() as tmp:
        for case,index,status in [('hidden',0,'abstain_visibility'),('near',1,'abstain_conflict')]:
            source = Path(tmp)/(case+'.mp4')
            vision.clip(np.random.default_rng(2001),case,index,source)
            cases.append((case,shake,source,status))
        for label,text,src,expected in cases:
            target = out/(label+'.mp4')
            row = execute(models,text,src,target,label=='shake')
            print(label,row['status'],row.get('changed'))
            if expected=='blocked':
                assert row['status'] in ('forbid','abstain_language')
            else:
                assert row['status']==expected
            assert target.exists()==(expected=='verified')
            report.append(row)
    assert report[0]['repaired']==[31] and report[0]['event']==30
    assert report[1]['window']==[18,29] and report[2]['window'][0]==31
    (out/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')


if __name__=='__main__':
    main()
