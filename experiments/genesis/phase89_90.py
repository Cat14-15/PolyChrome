from phase86_87 import engine,summary
from phase88 import Router,save,H
from phase76_80 import route,read
from collections import OrderedDict
import time,json

fresh=[
('인트로 앞부분 자르기','A'),('자막 위치를 아래로 내려','B'),('배경음 볼륨 낮춰줘','C'),('mp4로 저장해 줘','D'),
('Trim the last second','A'),('Replace the subtitle font','B'),('Mute audio in the intro','C'),('Save as MOV','D'),
('자막은 건들지 말고 앞의 5초만 삭제','A'),('볼륨 그대로 두고 화면 속 글씨를 키워','B'),
('내보내지 말고 음악부터 바꿔','C'),('자르지 말고 파일을 출력해','D'),
('Keep audio but cut the last frame','A'),('Keep the music and remove captions','B'),
('Do not export. Turn down the voice.','C'),('Leave subtitles alone and export the movie','D')]

class Chroma:
    def __init__(self,classify):
        self.registry=json.loads((H/'chroma.json').read_text(encoding='utf-8-sig'))
        assert len(self.registry['foundation'])==11
        self.router=Router()
        self.table=read(77)
        self.classify=classify
        self.memo=OrderedDict()
    def classify_edit(self,text):
        if text in self.memo:
            self.memo.move_to_end(text)
            return dict(answer=self.memo[text],path='memory',ms=0,tokens=0,cached=0,prefill=0)
        answer,depth=self.router.decide(text)
        if answer and answer==route(text,self.table):
            row=dict(answer=answer,path='local',ms=0,tokens=0,cached=0,prefill=0)
        else:
            row=dict(path='server',**self.classify(text,True))
        if row['answer'] in list('ABCD'):
            self.memo[text]=row['answer']
            if len(self.memo)>128:self.memo.popitem(last=False)
        return dict(row,depth=depth)

def evaluate(fn,items):
    rows=[]
    for s,g in items:
        start=time.perf_counter()
        row=fn(s)
        rows.append(dict(text=s,gold=g,wall_ms=(time.perf_counter()-start)*1000,**row))
    return dict(correct=sum(r['answer']==r['gold'] for r in rows),n=len(rows),
                wall_ms=sum(r['wall_ms'] for r in rows),tokens=sum(r['tokens'] for r in rows),
                cached=sum(r['cached'] for r in rows),calls=sum(r['path']=='server' for r in rows),rows=rows)

if __name__=='__main__':
    old=read(87)
    k=min((k for k in ('6','10') if old[k]['stats']['correct']>=old['10']['stats']['correct']),key=lambda k:old[k]['stats']['median_ms'])
    out={'setting':int(k)}
    for level in dict.fromkeys([int(k),10]):
        with engine(level,stage=90) as fn:
            fn('처음 장면 잘라')
            if level==int(k):
                controller=Chroma(fn)
                out['chroma']=evaluate(controller.classify_edit,fresh)
                repeat=evaluate(controller.classify_edit,fresh)
                assert repeat['calls']==0 and repeat['correct']==out['chroma']['correct']
                save(89,repeat)
                out['cache_only']=evaluate(lambda s:dict(path='server',**fn(s,True)),fresh)
            if level==10:
                out['baseline']=evaluate(lambda s:dict(path='server',**fn(s)),fresh)
                out['baseline_cache']=evaluate(lambda s:dict(path='server',**fn(s,True)),fresh)
            save(90,out)
    for name,d in list(out.items())[1:]: print(name,{k:v for k,v in d.items() if k!='rows'})
