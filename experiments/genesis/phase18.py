"""Genesis 18: bilingual command parsing, offline only. No actions are executed."""
import os
os.environ['OPENBLAS_NUM_THREADS']='1'
os.environ['MKL_NUM_THREADS']='1'
from pathlib import Path
from itertools import product
from timeit import repeat
from statistics import median
import json
import re
import sys
import unicodedata
import zlib
import numpy as np

HERE = Path(__file__).resolve().parent
MODEL = HERE/'phase18-model.npz'
LABELS = dict(condition=['contact','no_contact'],time=['at','before','after'],
              action=['shake','slow','none'],policy=['perform','forbid'])
ENDS = np.cumsum(list(map(len,LABELS.values())))
D = 1024
KO = [
    ['충돌하는', '공이 벽에 닿는', '부딪히는', '접촉하는'],
    ['충돌하지 않는', '공이 벽에 닿지 않는', '부딪히지 않는', '접촉하지 않는']]
EN = [['impact','the ball hits the wall','contact occurs','a collision occurs'],
      ['a miss','the ball misses the wall','no contact occurs','no collision occurs']]
ACTIONS = [(0,0),(1,0),(0,1),(1,1),(2,1)]
VERBS = [
    [['화면을 흔들어','카메라를 흔들어 줘','화면에 진동을 넣어'],
     ['시간을 느리게 해','재생 속도를 낮춰','슬로 모션을 적용해'],
     ['화면을 흔들지 마','카메라를 흔들지 말아 줘','화면에 진동을 넣지 마'],
     ['시간을 느리게 하지 마','재생 속도를 낮추지 마','슬로 모션을 적용하지 마'],
     ['아무것도 하지 마','어떤 효과도 넣지 마','그대로 둬']],
    [['shake the screen','shake the camera','add camera shake'],
     ['slow down time','reduce playback speed','apply slow motion'],
     ['do not shake the screen','never shake the camera','do not add camera shake'],
     ['do not slow down time','never reduce playback speed','do not apply slow motion'],
     ['do nothing','leave it alone','apply no effects']]]
# Development examples. FINAL is reserved for evaluation after revision.
PROBES = [
 ('공이 벽에 닿는 순간 화면을 흔들어.',0,0,0,0),
 ('충돌하기 직전에는 시간을 느리게 해.',0,1,1,0),
 ('충돌하지 않으면 아무것도 하지 마.',1,0,2,1),
 ('벽에 부딪힌 직후엔 카메라를 흔들지 마세요.',0,2,0,1),
 ('시간을 늦춰 줘. 공이 벽을 맞히기 바로 전에.',0,1,1,0),
 ('공이 벽을 빗나갔다면 화면을 흔들어 줘.',1,0,0,0),
 ('충돌 직후에는 슬로 모션을 쓰지 마.',0,2,1,1),
 ('공이 벽에 닿지 않으면 화면을 흔들지 마.',1,0,0,1),
 ('Give the screen a shake as the ball strikes the wall.',0,0,0,0),
 ('Just before impact, make time run slower.',0,1,1,0),
 ('If the ball misses, leave everything unchanged.',1,0,2,1),
 ("Don't shake the camera right after the collision.",0,2,0,1),
 ('Slow the footage immediately before the ball touches the wall.',0,1,1,0),
 ('If the ball goes wide, shake the screen.',1,0,0,0),
 ('Avoid slow motion after impact.',0,2,1,1),
 ("If there is no contact, don't shake the screen.",1,0,0,1)]


FINAL = [
 ('공이 벽에 닿자마자 카메라를 흔들어 주세요.',0,0,0,0),
 ('부딪히기 전에는 영상 속도를 낮춰 줘.',0,1,1,0),
 ('벽과 충돌이 없으면 그냥 놔둬.',1,0,2,1),
 ('충돌하고 나서 화면을 흔들면 안 돼.',0,2,0,1),
 ('카메라를 흔들어. 공이 벽에 닿기 직전에.',0,1,0,0),
 ('공이 빗나가면 재생 속도를 줄여.',1,0,1,0),
 ('공이 벽에 닿을 때는 시간을 느리게 만들지 마.',0,0,1,1),
 ('벽에 닿지 않았다면 카메라를 흔들지 마세요.',1,0,0,1),
 ('Shake the view the instant the ball hits the wall.',0,0,0,0),
 ('Ease into slow motion just before the crash.',0,1,1,0),
 ('When the ball fails to hit the wall, do nothing at all.',1,0,2,1),
 ('Never add camera shake once the ball has collided.',0,2,0,1),
 ('Add a screen shake right before the ball makes contact.',0,1,0,0),
 ('On a miss, reduce the speed of the clip.',1,0,1,0),
 ("Don't slow the video down at the moment of impact.",0,0,1,1),
 ('If the ball misses the wall, avoid camera shake.',1,0,0,1)]


def norm(s):
    return ' '.join(re.findall(r'\w+',unicodedata.normalize('NFKC',s).lower()))


def dataset():
    train,val,test = [],[],[]
    for lang,c,t,a,i,j,order in product(range(2),range(2),range(3),range(5),range(4),range(3),range(2)):
        # A miss is a condition, not an event with a known before/after timestamp.
        if c and t:
            continue
        verb = VERBS[lang][a][j]
        if lang==0:
            stem = KO[c][i][:-1]
            event = (KO[c][i]+' 때' if not t else stem+['','기 직전','고 난 직후'][t])
        else:
            event = ['at ','before ','after '][t]+EN[c][i]
            if t==0 and i:
                event = 'when '+EN[c][i]
            if i==0 and c:
                event = 'on a miss'
        text = (verb+' '+event if order else event+', '+verb)
        # Entire intent combinations absent from both languages in training.
        split = test if (c,t,a) in {(0,1,0),(0,2,3),(1,0,2),(0,0,4)} else (
            val if (i+j+order)%6==0 else train)
        split.append((text,c,t,*ACTIONS[a]))
    # Additional language patterns, only for intents already present in training.
    for lang,c,t,a in product(range(2),range(2),range(3),range(5)):
        if (c and t) or (c,t,a) in {(0,1,0),(0,2,3),(1,0,2),(0,0,4)}:
            continue
        events = ([['충돌 순간','부딪힐 때','벽과 접촉하면'],
                   ['충돌 전','벽에 닿기 전에','접촉 바로 직전'],
                   ['충돌한 뒤','벽에 닿은 후','충돌 직후에'],
                   ['빗나가면','접촉이 없을 때','충돌이 일어나지 않으면']] if not lang else
                  [['upon impact','as they collide','at the collision'],
                   ['before the collision','prior to impact','before contact'],
                   ['after the collision','following impact','after contact'],
                   ['if it misses','without contact','if there is no collision']])
        verbs = (['카메라를 흔들어 주세요','속도를 줄여 주세요','화면을 흔들지 마세요',
                  '속도를 줄이지 마세요','변경하지 마세요'] if not lang else
                 ['add screen shake','slow the clip down',"don\'t shake the view",
                  "don\'t slow the clip down",'make no changes'])
        for event in events[3 if c else t]:
            train.append((event+' '+verbs[a],c,t,*ACTIONS[a]))
    sets = [{norm(row[0]) for row in part} for part in (train,val,test,PROBES,FINAL)]
    assert all(not s.intersection(other) for i,s in enumerate(sets) for other in sets[:i])
    return train,val,test


def vector(text,mode):
    s = ' '+norm(text)+' '
    units = s.split() if mode=='word' else [s[i:i+k] for k in (
        (2,) if mode=='fast' else (2,3,4)) for i in range(len(s)-k+1)]
    x = np.zeros(D,'f')
    for unit in units:
        x[zlib.crc32(unit.encode())%D] = 1
    return x/max(1,np.linalg.norm(x))


def data(rows,mode):
    return np.stack([vector(r[0],mode) for r in rows]),np.array([r[1:] for r in rows])


def forward(params,x):
    w,b,u,c = params
    h = np.tanh(x@w+b)
    logits = h@u+c
    parts = []
    for l in np.split(logits,ENDS[:-1],axis=1):
        p = np.exp(l-l.max(1,keepdims=True))
        parts.append(p/p.sum(1,keepdims=True))
    return h,parts


def fit(rows,modes):
    x,y = map(np.concatenate,zip(*(data(rows,m) for m in modes)))
    rng = np.random.default_rng(1801)
    params = [rng.normal(0,.08,(D,24)).astype('f'),np.zeros(24,'f'),
              rng.normal(0,.2,(24,10)).astype('f'),np.zeros(10,'f')]
    w,b,u,c = params
    m,v = [[np.zeros_like(p) for p in params] for _ in range(2)]
    step = 0
    for _ in range(30):
        for ids in np.array_split(rng.permutation(len(x)),len(x)//64):
            step+=1
            z=x[ids]
            h,parts=forward(params,z)
            for j,p in enumerate(parts):
                p[np.arange(len(ids)),y[ids,j]]-=1
            d=np.concatenate(parts,axis=1)/len(ids)
            dh=(d@u.T)*(1-h*h)
            for a,s,r,g in zip(params,m,v,[z.T@dh,dh.sum(0),h.T@d,d.sum(0)]):
                s*=.9
                s+=.1*g
                r*=.999
                r+=.001*g*g
                a-=.012*(s/(1-.9**step))/(np.sqrt(r/(1-.999**step))+1e-7)
    return params


def infer(params,rows,mode,cut=0):
    x,_ = data(rows,'fast' if mode=='adaptive' else mode)
    _,parts=forward(params,x)
    scores = np.stack([p.max(1) for p in parts],1).min(1)
    pred = np.stack([p.argmax(1) for p in parts],1)
    retry = np.flatnonzero(scores<cut)
    if len(retry):
        pred[retry],scores[retry],_ = infer(params,[rows[i] for i in retry],'full')
    return pred,scores,len(retry)


def describe(ids):
    return {name:values[i] for (name,values),i in zip(LABELS.items(),ids)}


def run():
    train,val,test=dataset()
    word=fit(train,['word'])
    shared=fit(train,['fast','full'])
    a,conf,_=infer(shared,val,'fast')
    b=infer(shared,val,'full')[0]
    cut=np.float32(max(np.quantile(conf,.25),np.nextafter(conf[(a!=b).any(1)].max(initial=0),np.float32(np.inf))))
    np.savez(MODEL,*shared,cut=cut)
    shared,cut=load()
    result=dict(train=len(train),validation=len(val),cut=float(cut),bytes=MODEL.stat().st_size)
    for name,rows in [('combinations',test),('development',PROBES),('paraphrases',FINAL)]:
        truth=np.array([r[1:] for r in rows])
        result[name]={'n':len(rows)}
        for mode in ('word','fast','full','adaptive'):
            model=word if mode=='word' else shared
            fn=lambda: infer(model,rows,mode,cut if mode=='adaptive' else 0)
            pred,scores,retry=fn()
            ok=(pred==truth)
            violation=(truth[:,3]==1)&(pred[:,3]==0)
            result[name][mode]=dict(correct=int(ok.all(1).sum()),slots=ok.sum(0).tolist(),
                missed_prohibition=int(violation.sum()),recheck=retry,
                us_per_item=round(median(repeat(fn,number=3,repeat=5))*1e6/3/len(rows),2))
            if mode=='adaptive' and name!='combinations':
                result[name+'_examples']=[dict(text=r[0],truth=describe(t),predicted=describe(p))
                                    for r,t,p in zip(rows,truth,pred)]
        print(name,result[name])
    (HERE/'phase18-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')


def load():
    with np.load(MODEL,allow_pickle=False) as model:
        return [model[f'arr_{i}'] for i in range(4)],model['cut'].item()


if __name__=='__main__':
    if len(sys.argv)>1:
        params,cut=load()
        pred,_,_=infer(params,[(' '.join(sys.argv[1:]),0,0,0,0)],'adaptive',cut)
        print(json.dumps(describe(pred[0])))
    else:
        run()
