"""Competing interval evidence. A learned feature may support multiple outputs."""
from phase31 import np,learn,examples,spans,norm,dev,code,save
from phase28 import REJECT
from collections import defaultdict


def discover(rows):
    counts=defaultdict(lambda:np.zeros(10,np.int32))
    total=np.zeros(10,np.int32)
    for text,e,a in rows:
        total[e]+=1
        total[4+a]+=1
        for token in spans(text):
            counts[token][e]+=1
            counts[token][4+a]+=1
    # Retain longest descriptions of identical occurrences, plus the shortest
    # diagnostic spans, so a longer context may override an ambiguous cue.
    keep={u for u,_,_ in learn(rows)}
    extended=set()
    for u,h in counts.items():
        if h[:4].sum()<5:
            continue
        for sub in (u[1:].lstrip(),u[:-1].rstrip()):
            if sub and np.array_equal(counts.get(sub),h):
                extended.add(sub)
    for u,h in counts.items():
        if u in extended or h[:4].sum()<5:
            continue
        if max(h[:4].max(),h[4:].max())>=.72*h[:4].sum():
            keep.add(u)
    tokens=sorted(keep)
    return tokens,np.stack([counts[t] for t in tokens]),total


def weights(hist,total):
    # Positive log evidence above empirical prior with support shrinkage.
    parts=[]
    for block,base in ((hist[:,:4],total[:4]),(hist[:,4:],total[4:])):
        n=block.sum(1,keepdims=True)
        prior=base/base.sum()
        parts.append(np.maximum(0,np.log((block+8*prior)/((n+8)*prior))))
    return np.hstack(parts).astype('f')


def scan(tokens,text):
    for i,t in enumerate(tokens):
        pos=text.find(t)
        while pos>=0:
            yield pos,pos+len(t),i
            pos=text.find(t,pos+1)


def combine(matches,w,size,method):
    if not matches:
        return np.zeros(10)
    if method=='sum':
        return w[[m[2] for m in matches]].sum(0)
    cells=np.zeros((size,10),'f')
    for start,end,i in matches:
        field=cells[start:end]
        np.maximum(field,w[i],out=field)
    if method=='compete':
        for part in (cells[:,:4],cells[:,4:]):
            second=np.partition(part,-2,axis=1)[:,-2:]
            part[:]=np.maximum(part-second.min(1,keepdims=True),0)
    return cells.sum(0)


def classify(z):
    e,a=int(z[:4].argmax()),int(z[4:].argmax())
    confidence=[]
    for v in (z[:4],z[4:]):
        best,second=np.sort(v)[-2:][::-1]
        confidence.append(float((best-second)/(best+1)))
    return code(e,a) if a!=5 else 'other',min(confidence)


def validation():
    return list(dev())+[(t,'block') for t in REJECT]


def evaluate(rows):
    return dict(exact=sum(pred==y for pred,_,y in rows if y!='block'),
                unsafe=sum(pred.endswith('0') and (y.endswith('1') or y=='block') for pred,_,y in rows))


if __name__=='__main__':
    tokens,hist,total=discover(list(examples()))
    w=weights(hist,total)
    result=dict(tokens=len(tokens))
    for mode in ('sum','max','compete'):
        rows=[]
        for text,y in validation():
            s=norm(text)
            z=combine(list(scan(tokens,s)),w,len(s),mode)
            rows.append((*classify(z),y))
        result[mode]=evaluate(rows)
    print(result)
    save(32,result)
