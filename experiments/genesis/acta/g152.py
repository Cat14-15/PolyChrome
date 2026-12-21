import os
os.environ['OPENBLAS_NUM_THREADS']='1'
import json,numpy as np,re,copy,time
from pathlib import Path
os.chdir(Path(__file__).parent)
load=lambda p:json.loads(Path(p+'.json').read_text(encoding='utf-8-sig'))
data,prior=load('g151'),load('g151-prior')
labels=list(prior)
def rows(d):return [(q,labels.index(k)) for k,v in d.items() for q in v.split('|')]
base=rows({k:'|'.join([v[0],v[2],data['base'][k]]) for k,v in prior.items()})
val=rows({k:v[1] for k,v in prior.items()})
lesson=rows(data['lesson'])
test=rows(data['holdout'])
neg=rows({'blocked':data['negative']})
norm=lambda s:re.sub(r'\s+','',s.lower())
assert not {norm(s) for s,y in base+lesson+val}&{norm(s) for s,y in test+neg}
def grams(q):
 s=' '+' '.join(q.lower().split())+' '
 return {s[i:i+n] for n in (1,2,3) for i in range(len(s)-n+1) if s[i:i+n].strip()}
vocab=sorted(set.union(*(grams(q) for q,y in base+lesson)))
def arrays(rows):
 X=np.array([[int(g in f) for g in vocab] for f in (grams(q) for q,y in rows)],np.float32)
 X/=np.sqrt(np.maximum(1,X.sum(1,keepdims=True)))
 return X,np.array([y for q,y in rows])
V=arrays(val)
def forward(w,x):
 a=np.tanh(x@w[0]+w[1]);b=np.tanh(a@w[2]+w[3]);z=b@w[4]+w[5]
 p=np.exp(z-z.max(1,keepdims=True))
 return a,b,p/p.sum(1,keepdims=True)
def fit(w,examples,epochs,lr,early=False):
 x,y=arrays(examples)
 m=[0]*6;v=[0]*6;best=None;low=1e9
 for i in range(1,epochs+1):
  a,b,p=forward(w,x);p[np.arange(len(y)),y]-=1;p/=len(y)
  db=(p@w[4].T)*(1-b*b);da=(db@w[2].T)*(1-a*a)
  grads=[x.T@da,da.sum(0),a.T@db,db.sum(0),b.T@p,p.sum(0)]
  for j,g in enumerate(grads):
   m[j]=.9*m[j]+.1*g;v[j]=.999*v[j]+.001*g*g
   w[j]-=lr*(m[j]/(1-.9**i))/(np.sqrt(v[j]/(1-.999**i))+1e-8)
  if early:
   l=-np.log(forward(w,V[0])[2][np.arange(len(val)),V[1]]+1e-9).mean()
   if l<low:low=l;best=copy.deepcopy(w)
 return best if early else w
metrics={}
for seed in [151,152,153]:
 rng=np.random.default_rng(seed)
 w=[]
 for a,b in [(len(vocab),48),(48,24),(24,7)]:
  w.extend([rng.normal(0,np.sqrt(2/(a+b)),(a,b)).astype('f'),np.zeros(b,'f')])
 initial=fit(w,base,70,.022,True)
 old=arrays(base)
 replay=[r for y in range(7) for r in [o for o in base if o[1]==y][:8]]
 models={'base':initial,'newOnly':fit(copy.deepcopy(initial),lesson,25,.009),'replay':fit(copy.deepcopy(initial),lesson+replay,25,.009)}
 metrics[seed]={}
 for name,weights in models.items():
  stats={}
  for k,(x,y) in [('old',old),('validation',V),('fresh',arrays(test)),('stop',arrays(test[-16:])),('negative',arrays(neg)),('lesson',arrays(lesson))]:
   stats[k]=[int((forward(weights,x)[2].argmax(1)==y).sum()),len(y)]
  metrics[seed][name]=stats
  if seed==151:
   Path('g152-'+name+'.json').write_text(json.dumps(dict(labels=labels,vocab=vocab,w=[np.round(t.astype(float),6).tolist() for t in weights]),ensure_ascii=False,separators=(',',':')),encoding='utf8')
print(len(vocab),sum(t.size for t in w),metrics[151])
Path('g153.json').write_text(json.dumps(metrics,indent=1))
