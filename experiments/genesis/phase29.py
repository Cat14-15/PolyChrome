"""Compile two ridge predictors into a single sparse additive lookup."""
from phase26 import train,norm,crc32,np,HERE,save
from phase27 import fragments,choose,code
from phase28 import features,veto,decide,score,search,validation
from statistics import median
from timeit import repeat

FILE=HERE/'phase29-model.npz'
PACKED=HERE/'phase29-indexed.npz'
OTHER=('소리를 키워','음량을 줄여 줘','소리를 낮춰','음악을 줄여','밝기를 낮춰 줘',
       '노출을 줄여 줘','색을 바꿔','영상 파일을 지워','카메라를 옮겨','볼륨을 낮춰',
       'reduce the volume','turn the music down','lower the sound','pan the camera',
       'move the screen','reduce brightness','change the color','delete the original')


def sparse(table,text):
    # First/last occurrence of each active feature governs all word boundaries.
    words=norm(text).split()
    if len(words)<2 or len(words)>48:
        return ('0021',0.,0.,0.,1.,True)
    s=' '+' '.join(words)+' '
    cuts=[i for i,c in enumerate(s) if c==' '][1:-1]
    spans={}
    for i in range(len(s)):
        for k in (2,3,4):
            if i+k>len(s):
                break
            idx=crc32(s[i:i+k].encode())%len(table)
            if idx not in spans:
                spans[idx]=[i+k-1,i]
            else:
                bounds=spans[idx]
                bounds[0]=min(bounds[0],i+k-1)
                bounds[1]=i
    idx=np.fromiter(spans,dtype=np.int32)
    bounds=np.array(list(spans.values()),dtype=np.int32)
    cut=np.array(cuts)[:,None]
    active=np.vstack((bounds[:,0]<=cut,bounds[:,1]>=cut)).astype('f')
    weights=table[idx]
    sums=active@weights[:,:9]/np.sqrt(active.sum(1,keepdims=True))
    miss,ban=weights[:,9:].sum(0)/np.sqrt(float(len(idx)))
    e,a,q,m,_=choose(sums)
    return code(e,a),q,m,float(miss),float(ban),veto(text)


def benchmark(fn,rows):
    return round(median(repeat(lambda:[fn(s) for s,_ in rows],number=2,repeat=5))*1e6/(2*len(rows)),2)


def load():
    with np.load(FILE,allow_pickle=False) as f:
        return f['table'],f['policy'].tolist()


class Indexed:
    def __init__(self,index,values):
        self.index,self.values=index,values

    def __len__(self):
        return len(self.index)

    def __getitem__(self,ids):
        return self.values[self.index[ids]]


def indexed():
    with np.load(PACKED,allow_pickle=False) as f:
        return Indexed(f['index'],f['values']),f['policy'].tolist()


def pack():
    table,policy=load()
    present=table.any(axis=1)
    index=np.zeros(len(table),dtype=np.uint16)
    index[present]=np.arange(1,1+present.sum())
    values=np.vstack((np.zeros_like(table[:1]),table[present]))
    np.savez(PACKED,index=index,values=values,policy=policy)
    compact,thresholds=indexed()
    assert compact[np.arange(len(table))].tobytes()==table.tobytes() and policy==thresholds
    data=validation()
    assert all(sparse(compact,t)==sparse(table,t) for t,_ in data)
    timings={'original':[],'indexed':[]}
    for order in [('original','indexed'),('indexed','original')]*2:
        for name in order:
            weights=compact if name=='indexed' else table
            timings[name].append(benchmark(lambda t:sparse(weights,t),data))
    save('29-indexed',dict(bytes=PACKED.stat().st_size,rows=len(values),
         original_us=median(timings['original']),indexed_us=median(timings['indexed']),
         runs=timings))


if __name__=='__main__':
    data=validation()
    results=[]
    best=None
    for d,other in [(d,o) for d in (512,1024,2048,4096) for o in ((),OTHER)]:
        w,scope=fragments(d,other),train(d)
        table=np.column_stack((w,scope))
        dense=lambda t:features(w,scope,t)
        compact=lambda t:sparse(table,t)
        rows=[(compact(t),y) for t,y in data]
        for (text,_),(actual,_) in zip(data,rows):
            expected=dense(text)
            assert expected[0]==actual[0] and expected[5]==actual[5]
            np.testing.assert_allclose(actual[1:5],expected[1:5],atol=1e-5)
        policy=search(rows)
        metrics=score(rows,policy)
        row=dict(d=d,distractors=len(other),bytes=table.nbytes,policy=policy,dense_us=benchmark(dense,data),
                 sparse_us=benchmark(compact,data),**metrics)
        print(row,flush=True)
        results.append(row)
        key=(-metrics['wrong_edits'],metrics['correct_edits'],-table.nbytes)
        if best is None or key>best[0]:
            best=key,table,policy,len(other)
    np.savez(FILE,table=best[1],policy=best[2])
    table,policy=load()
    assert np.array_equal(table,best[1]) and tuple(policy)==best[2]
    save(29,dict(trials=results,selected=len(table),distractors=best[3],file_bytes=FILE.stat().st_size))
    pack()
