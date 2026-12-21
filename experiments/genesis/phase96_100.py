"""Independent bilingual edit-intent comparison, phases 96-100."""
from phase91_95 import *
import random

holdout=[
('끝부분 4초를 잘라 주세요','A'),('하단 자막 크기를 키워','B'),('나레이션 볼륨을 낮춰 줘','C'),('완성본을 MP4로 저장해줘','D'),
('Shorten the second shot','A'),('Shift the subtitles upward','B'),('Reduce the background music','C'),('Export this in 1080p','D'),
('배경음은 그대로 두고 처음 2초만 잘라','A'),('음악은 유지하고 자막만 지워','B'),('영상 길이는 건드리지 말고 음성만 키워','C'),('자막은 수정하지 말고 파일로 저장해','D'),
('Leave captions alone but trim the ending','A'),('Keep the soundtrack and change the caption font','B'),('Keep the text but mute the narration','C'),('Keep the audio and export a copy','D'),
('Cut the last shot, leave audio untouched','A'),('Delete the subtitles, keep the music','B'),('Mute this clip, do not change the text','C'),('Render this movie, keep the subtitles','D'),
('마지막 구간 삭제해. 자막은 그대로','A'),('문구 색을 바꿔. 배경음은 유지','B'),('음악만 빼줘. 영상 길이는 그대로','C'),('최종 영상 내보내줘. 글씨는 유지','D')]
holdout=[(s,classes.index(c)) for s,c in holdout]

def expanded():
    rng=random.Random(99)
    for edits,objects,protect,joins in [
        (['trim the start|cut out the middle|shorten this clip|delete the opening shot',
          'adjust subtitle size|remove the captions|edit the text|move the subtitle font',
          'mute the soundtrack|lower the audio|boost voice volume|remove the music',
          'export this video|render a copy|save as mov|save the file'],
         ['the duration','the subtitles','the audio','the output format'],
         ['keep {}','leave {} untouched','do not change {}'],[' but ',' and ',', ']),
        (['시작 구간 삭제|엔딩 잘라줘|클립 길이 줄여|앞 장면 자르기',
          '자막 글씨 키워|자막 색상 바꿔|문구만 지워|텍스트 위치 이동',
          '배경음 작게 해|음성 볼륨 키워|음악만 제거해|소리 줄여줘',
          '완성본 저장|mp4로 내보내줘|동영상 출력|파일로 변환해'],
         ['길이는','글씨는','음악은','형식은'],
         ['{} 유지하고','{} 그대로 두고','{} 수정하지 말고'],[' ','. ', ', '])]:
        for i,group in enumerate(edits):
            for s in group.split('|'):
                yield s,i
                for _ in range(22):
                    obj=rng.choice([v for j,v in enumerate(objects) if j!=i])
                    keep=rng.choice(protect).format(obj)
                    yield rng.choice(joins).join(rng.sample([s,keep],2)),i

class Pooled(Luma):
    def forward(self,ids,mask,pool,sparse=False):
        x=self.emb(ids).sum(2)/ids.ne(0).sum(2,keepdim=True).sqrt().clamp_min(1)
        h=torch.cat([x,pool@x],-1)
        a=self.gate(h).squeeze(-1).masked_fill(~mask,-torch.inf).softmax(-1)
        return self.head((a.unsqueeze(-1)*h).sum(1)),mask

class Contrast(Pooled):
    def __init__(self):
        super().__init__()
        self.gate=nn.Linear(48,1)
    def forward(self,ids,mask,pool,sparse=False):
        x=self.emb(ids).sum(2)/ids.ne(0).sum(2,keepdim=True).sqrt().clamp_min(1)
        c=pool@x
        a=self.gate(torch.cat([x,c,x*c],-1)).squeeze(-1).masked_fill(~mask,-torch.inf).softmax(-1)
        focus=(a.unsqueeze(-1)*x).sum(1)
        context=(x*mask.unsqueeze(-1)).sum(1)/mask.sum(1,keepdim=True)
        return self.head(torch.cat([focus,focus-context],-1)),mask

def norm(s):return re.sub(r'[^a-z0-9가-힣]','',s.lower())
def dataset():
    exclude={norm(s) for s,y in holdout+prior()}
    def unique(rows):
        d={}
        for s,y in rows:
            key=norm(s)
            if key in exclude:continue
            assert key not in d or d[key][1]==y
            d[key]=(s,y)
        return list(d.values())
    return unique(examples()),unique([*examples(),*expanded()])

if __name__=='__main__':
    if len(sys.argv)>1:
        m=Pooled()
        m.load_state_dict(torch.load(H/'luma100.pt',weights_only=True,map_location='cpu'))
        x,b,p,_=batch([(' '.join(sys.argv[1:]),0)])
        print(classes[m(x,b,p)[0].argmax().item()])
        sys.exit()
    small,large=dataset()
    print(len(small),len(large),flush=True)
    save(99,dict(original=len(small),expanded=len(large),test=holdout))
    results={}
    for name,arch,data in [('mlp',MeanMLP,large),('sparse',Luma,large),('pooled',Pooled,large),('contrast_small',Contrast,small),('contrast',Contrast,large)]:
        runs=[]
        for seed in range(5):
            model=fit(data,seed,arch)
            if name=='pooled' and seed==0:torch.save(model.state_dict(),H/'luma100.pt')
            r=evaluate(model,holdout,name=='sparse')
            r['previous']=evaluate(model,prior(),name=='sparse')['correct']
            r.pop('active')
            runs.append(r)
        results[name]=runs
        print(name,[r['correct'] for r in runs],statistics.mean(r['previous'] for r in runs),statistics.median(r['batch_us'] for r in runs),flush=True)
        save(100,results)
    for n,key in [(96,'pooled'),(97,'contrast_small'),(98,'contrast')]:save(n,results[key])
