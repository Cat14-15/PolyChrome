"""Luma 101-105. Compare the same pooled encoder with four heads."""
from phase96_100 import *

fresh=[
 ('세 번째 장면 앞쪽을 잘라 주세요','A'),('엔딩 자막의 글자 색을 바꿔줘','B'),
 ('노래 볼륨 조금 낮춰 줄래','C'),('결과물을 mov로 저장해 주세요','D'),
 ('Trim two seconds from the end','A'),('Move the captions to the top','B'),
 ('Mute only the voice track','C'),('Save a copy as MP4','D'),
 ('문구는 유지하고 맨 앞 구간만 잘라','A'),('길이는 그대로 두고 자막 크기만 키워','B'),
 ('파일 형식은 유지하고 배경음만 낮춰','C'),('음성은 건드리지 말고 완성본을 내보내기','D'),
 ('Keep the text and shorten this scene','A'),('Keep music intact but delete the captions','B'),
 ('Keep the subtitles and lower the audio','C'),('Keep the clip length and export to MOV','D'),
 ('첫 장면 삭제해. 음악은 그대로 두고','A'),('텍스트만 변경해. 소리는 그대로','B'),
 ('배경음 삭제해. 화면 글씨는 그대로','C'),('파일을 저장해. 자막은 그대로','D'),
 ('Cut the final four frames, keep the music','A'),('Change subtitle color, keep the length','B'),
 ('Turn the music down, leave captions alone','C'),('Render a video, leave the soundtrack untouched','D')]
fresh=[(s,classes.index(y)) for s,y in fresh]

class Pair(nn.Module):
    def forward(self,x):
        a,b=x.chunk(2,-1)
        return torch.cat((a+b.tanh()*a,b+a.tanh()*b),-1)

class Select(nn.Module):
    def __init__(self):
        super().__init__()
        self.scale=nn.Parameter(torch.ones(32))
        self.net=nn.Sequential(nn.Linear(16,56),Pair(),nn.Linear(56,4))
    def forward(self,x):
        a,b=(x*self.scale).chunk(2,-1)
        return self.net(torch.where(a.abs()>=b.abs(),a,b))

class Paired(Pooled):
    def __init__(self):
        super().__init__()
        self.head[1]=Pair()

class Routed(Pooled):
    def __init__(self):
        super().__init__()
        self.head=Select()

def learn_head(arch,data,seed,weighted):
    torch.manual_seed(seed)
    m=arch()
    opt=torch.optim.AdamW(m.parameters(),lr=.025)
    x,b,p,y=batch(data)
    weights=torch.ones(len(data))
    for step in range(50):
        logits,_=m(x,b,p)
        err=F.cross_entropy(logits,y,reduction='none')
        loss=(err*weights).sum()/weights.sum()
        if weighted:
            with torch.no_grad():
                miss=1-logits.softmax(1).gather(1,y[:,None]).flatten()
                weights=.8*weights+.2*(1+2*miss)
        opt.zero_grad()
        loss.backward()
        opt.step()
    return m.eval()

def run():
    _,data=dataset()
    assert not {norm(x) for x,_ in fresh}&{norm(x) for x,_ in data+holdout+prior()}
    assert 32*32+32*4==32+16*56+56*4
    out={}
    for i,(name,arch) in enumerate([('pooled',Pooled),('paired',Paired),('select',Routed),('weighted',Routed)]):
        runs=[]
        for seed in range(5):
            model=learn_head(arch,data,seed,i==3)
            if seed==0:torch.save(model.state_dict(),H/f'phase105-{name}.pt')
            r=evaluate(model,fresh,False)
            r['old']=evaluate(model,holdout,False)['correct']
            r['params']=sum(p.numel() for p in model.parameters())
            runs.append(r)
        out[name]=runs
        save(101+i,runs)
        print(name,[r['correct'] for r in runs],statistics.mean(r['old'] for r in runs),statistics.median(r['batch_us'] for r in runs),runs[0]['params'],flush=True)
    save(105,dict(test=fresh,runs=out))
if __name__=='__main__':
    if len(sys.argv)==1:run()
    else:
        key=sys.argv[1]
        model=dict(pooled=Pooled,paired=Paired,select=Routed,weighted=Routed)[key]()
        model.load_state_dict(torch.load(H/f'phase105-{key}.pt',weights_only=True,map_location='cpu'))
        x,b,p,_=batch([(' '.join(sys.argv[2:]),0)])
        print(classes[model.eval()(x,b,p)[0].argmax().item()])

