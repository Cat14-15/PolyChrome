"""Scope of negation: learn independent event and prohibition decisions."""
import os
os.environ['OPENBLAS_NUM_THREADS']='1'
os.environ['MKL_NUM_THREADS']='1'
import numpy as np
import json
from pathlib import Path
from itertools import product
import re
import unicodedata
from zlib import crc32

HERE = Path(__file__).resolve().parent
# Event classes: contact, before contact, after contact, miss.
EVENTS = [
 [['충돌 순간','공이 벽에 닿는 순간','벽에 닿으면','충돌할 때','공이 충돌하면','부딪힐 때'],
  ['충돌 직전에','벽에 닿기 전','부딪히기 직전','충돌하기 전에','충돌 전','접촉 바로 전'],
  ['충돌 직후','벽에 닿은 후','부딪히고 나서','충돌 후에','부딪힌 직후','접촉한 뒤'],
  ['충돌이 없으면','벽에 닿지 않으면','공이 빗나가면','접촉하지 않을 때','충돌하지 않으면','벽을 맞히지 못하면']],
 [['at impact','when the ball hits','on contact','at the collision','when the ball hits the wall','upon impact'],
  ['before impact','just before the collision','before the ball hits','prior to contact','before contact','right before impact'],
  ['after impact','just after the collision','after the ball hits','following contact','after contact','right after impact'],
  ['if the ball misses','without contact','if there is no collision','if the ball goes past without touching the wall','on a miss','when the ball does not hit the wall']]]
# Action classes: shake, slow, prohibit shake, prohibit slow, prohibit all.
ACTIONS = [
 [['화면을 흔들어','카메라를 흔들어 줘','화면을 흔들어 주세요','카메라를 흔들어','화면에 진동을 줘'],
  ['시간을 느리게 해','재생 속도를 낮춰','영상 속도를 줄여 줘','시간을 느리게 해 줘','속도를 낮춰 줘'],
  ['화면을 흔들지 마','카메라를 흔들지 마세요','흔들면 안 돼','화면을 절대 흔들지 마','카메라 진동 금지'],
  ['시간을 느리게 하지 마','재생 속도를 줄이지 마','시간을 늦추지 마세요','속도를 낮추지 마','감속 금지'],
  ['아무것도 하지 마','가만히 둬','그냥 놔둬','아무 작업도 하지 마','변경하지 마']],
 [['shake the screen','shake the camera','add camera shake','please shake the screen','shake the view'],
  ['slow down time','slow down playback','slow the clip down','reduce the playback rate','apply slow motion'],
  ['never shake the screen','avoid camera shake','do not shake the screen',"don't shake the camera",'without camera shake'],
  ['do not slow down time','never slow the clip down','avoid slow motion','under no circumstances slow down time','without slow motion'],
  ['do nothing','leave it alone','do not change anything','make no changes','apply no effects']]]
DEV = [
 ('벽을 맞히지 못할 경우','화면을 살짝 흔들어',3,0),
 ('충돌하지 않을 때','화면을 흔들지 마세요',3,2),
 ('충돌 직후에','카메라를 조금 흔들어 줘',2,0),
 ('벽과 부딪히기 직전에','재생을 늦춰 줘',1,1),
 ('공이 부딪치자마자','화면에 진동을 줘',0,0),
 ('충돌이 없다면','재생 속도를 줄이지 마세요',3,3),
 ('벽에 닿았을 때','그대로 두세요',0,4),
 ('If it misses the wall','shake the view',3,0),
 ('If the ball goes by without contact','never shake the camera',3,2),
 ('When there is no contact','slow down time',3,1),
 ('Just ahead of impact','run the footage at half speed',1,1),
 ('As the ball strikes the barrier','give the view a jolt',0,0),
 ('Immediately after contact','do not reduce the playback rate',2,3),
 ('After the collision','leave everything alone',2,4)]


def norm(s):
    return ' '.join(unicodedata.normalize('NFKC',s).casefold().split()).strip(' .!')


def ids(s,d):
    s = ' '+norm(s)+' '
    return np.array(sorted({crc32(s[i:i+k].encode())%d for k in (2,3,4)
                            for i in range(len(s)-k+1)}),dtype=np.int32)


def matrix(texts,d):
    x = np.zeros((len(texts),d),'f')
    for row,text in zip(x,texts):
        j=ids(text,d)
        row[j]=1/np.sqrt(max(len(j),1))
    return x


def train(d=2048):
    rows = []
    for l,e,a in product(range(2),range(4),range(5)):
        for i,event in enumerate(EVENTS[l][e]):
            action=ACTIONS[l][a][i%5]
            rows.extend([(event+' '+action,e==3,a>=2),(action+' '+event,e==3,a>=2)])
    x = matrix([r[0] for r in rows],d)
    y = np.array([r[1:] for r in rows],'f')*2-1
    return x.T@np.linalg.solve(x@x.T+.05*np.eye(len(x),dtype='f'),y)


def save(n,result):
    (HERE/f'phase{n}-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')


if __name__=='__main__':
    from phase22 import BAN
    w=train()
    samples = [(e+' '+a,i==3,j>=2) for e,a,i,j in DEV]
    out = matrix([s for s,*_ in samples],2048)@w>0
    gold = np.array([r[1:] for r in samples])
    result = dict(n=len(samples),keyword_ban_correct=sum(bool(BAN.search(s))==b for s,_,b in samples),
                  scope_correct=(out==gold).sum(0).tolist(),joint=int((out==gold).all(1).sum()),
                  wrong=[s for (s,*_),ok in zip(samples,(out==gold).all(1)) if not ok])
    save(26,result)
    print(result)
