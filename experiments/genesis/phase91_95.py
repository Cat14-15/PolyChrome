"""Luma edit-intent prototype. Run with the training environment."""
import json,re,zlib,time,statistics,sys
from pathlib import Path
import torch
from torch import nn
from torch.nn import functional as F
H=Path(__file__).resolve().parent
torch.set_num_threads(1)
classes='ABCD'
def save(n,obj):
    (H/f'phase{n}-results.json').write_text(json.dumps(obj,ensure_ascii=False,indent=2),encoding='utf8')
def examples():
    for edits,nouns,keeps,join in [
        (['trim the clip|cut the opening|shorten the video','remove captions|move the subtitle|change the text font','mute audio|lower music volume|turn up voice','export video|save as mp4|render the file'],
         ['the clip length','the captions','the music','the export settings'],['keep {}','leave {} alone','do not change {}'],' and '),
        (['앞부분 잘라|뒷부분 자르기|길이를 줄여','자막을 삭제해|글씨 위치 변경|문구를 바꿔','목소리를 줄여|음악을 꺼|배경음 볼륨 조절','파일로 저장|영상 내보내기|mp4로 출력'],
         ['영상 길이','자막','배경음','파일 형식'],['{} 그대로 두고','{} 건드리지 말고','{} 유지하고'],' ')]:
        for i,group in enumerate(edits):
            for edit in group.split('|'):
                yield edit,i
                for j,noun in enumerate(nouns):
                    if i==j:continue
                    for k in keeps:
                        keep=k.format(noun)
                        yield keep+join+edit,i
                        yield edit+', '+keep,i

def encode(text):
    clauses=re.split(r'\s+(?:and|but)\s+|[,.;!?]|(?<=두고)\s+|(?<=말고)\s+|(?<=하고)\s+',text.lower())
    rows=[]
    for part in clauses:
        tokens=re.findall(r'[a-z0-9가-힣]+',part)
        for index,word in enumerate(tokens):
            w='^'+word+'$'
            grams=[w[i:i+k] for k in (2,3) for i in range(len(w)-k+1)]
            rows.append(([1+zlib.crc32(g.encode())%1024 for g in grams[:20]],index==0))
    if not rows:raise ValueError('empty input')
    return rows

def batch(data):
    rows=[encode(x) for x,y in data]
    n=max(map(len,rows))
    ids=torch.zeros(len(rows),n,20,dtype=torch.long)
    starts=torch.zeros(len(rows),n,dtype=torch.long)
    for i,row in enumerate(rows):
        for j,(pieces,first) in enumerate(row):
            ids[i,j,:len(pieces)]=torch.tensor(pieces)
            starts[i,j]=first
    seg=starts.cumsum(1)
    mask=ids[:,:,0]!=0
    same=(seg[:,:,None]==seg[:,None,:]) & mask[:,None,:]
    return ids,mask,F.normalize(same.float(),p=1,dim=-1),torch.tensor([y for x,y in data])

class Luma(nn.Module):
    def __init__(self):
        super().__init__()
        self.emb=nn.Embedding(1025,16,padding_idx=0)
        self.gate=nn.Linear(32,1)
        self.head=nn.Sequential(nn.Linear(32,32),nn.Tanh(),nn.Linear(32,4))
    def forward(self,ids,mask,pool,sparse=False):
        x=self.emb(ids).sum(2)/ids.ne(0).sum(2,keepdim=True).sqrt().clamp_min(1)
        h=torch.cat([x,pool@x],-1)
        a=self.gate(h).squeeze(-1).masked_fill(~mask,-torch.inf).softmax(-1)
        if sparse:
            pick=mask & (a>=.25*a.amax(1,keepdim=True))
            a=F.normalize(a*pick,p=1,dim=1)
        else:pick=mask
        logits=h.new_zeros((*mask.shape,4))
        logits[pick]=self.head(h[pick])
        return (a.unsqueeze(-1)*logits).sum(1),pick

class MeanMLP(Luma):
    def __init__(self):
        super().__init__()
        del self.gate
    def forward(self,ids,mask,pool,sparse=False):
        x=self.emb(ids).sum(2)/ids.ne(0).sum(2,keepdim=True).sqrt().clamp_min(1)
        h=torch.cat([x,pool@x],-1)
        logits=self.head(h)
        return (logits*mask.unsqueeze(-1)).sum(1)/mask.sum(1,keepdim=True),mask

def fit(data,seed,arch=Luma):
    torch.manual_seed(seed)
    model=arch()
    opt=torch.optim.AdamW(model.parameters(),lr=.025)
    x,m,p,y=batch(data)
    for epoch in range(50):
        logits,_=model(x,m,p)
        loss=F.cross_entropy(logits,y)
        opt.zero_grad()
        loss.backward()
        opt.step()
    return model.eval()

def prior():
    rows=json.loads((H/'phase90-results.json').read_text(encoding='utf8'))['chroma']['rows']
    return [(r['text'],classes.index(r['gold'])) for r in rows]

@torch.no_grad()
def evaluate(model,data,sparse):
    x,m,p,y=batch(data)
    out,pick=model(x,m,p,sparse)
    pred=out.argmax(1)
    times=[]
    for i in range(110):
        t=time.perf_counter_ns()
        model(x,m,p,sparse)
        if i>=10:times.append((time.perf_counter_ns()-t)/1000)
    return dict(correct=int((pred==y).sum()),n=len(y),active=int(pick.sum()),tokens=int(m.sum()),batch_us=statistics.median(times),predictions=''.join(classes[i] for i in pred))

if __name__=='__main__':
    if len(sys.argv)>1:
        model=Luma()
        model.load_state_dict(torch.load(H/'luma95.pt',weights_only=True,map_location='cpu'))
        data=[(' '.join(sys.argv[1:]),0)]
        x,m,p,_=batch(data)
        out,pick=model.eval()(x,m,p,True)
        print(classes[out.argmax().item()],int(pick.sum()),'/',int(m.sum()))
        sys.exit()
    train=list(examples())
    test=prior()
    held={s.lower() for s,_ in test}
    train=[(s,y) for s,y in train if s.lower() not in held]
    assert not {s.lower() for s,_ in train}&{s.lower() for s,_ in test}
    save(91,dict(train=len(train),test=len(test),buckets=1024))
    runs=[]
    for seed in range(5):
        model=fit(train,seed)
        if not seed:
            torch.save(model.state_dict(),H/'luma95.pt')
            save(92,dict(parameters=sum(a.numel() for a in model.parameters()),bytes=(H/'luma95.pt').stat().st_size))
        baseline=fit(train,seed,MeanMLP)
        runs.append(dict(seed=seed,baseline=evaluate(baseline,test,False),dense=evaluate(model,test,False),sparse=evaluate(model,test,True)))
    save(93,[r['sparse'] for r in runs])
    save(94,[evaluate(model,train,s) for s in (False,True)])
    save(95,runs)
    for r in runs:print(r['dense']['correct'],r['sparse']['correct'],r['sparse']['active'],r['sparse']['tokens'])
