"""Generate evidence weights from shared training statistics, with exact controls."""
from phase33 import np,weights,prepare,bench,norm,index,route,combine,classify,policy,validation,save
from phase26 import HERE
from io import BytesIO

FILE=HERE/'phase34-model.npz'


def encode(**kw):
    stream=BytesIO()
    np.savez(stream,**kw)
    return stream.getvalue()


class Engine:
    def __init__(self,mode='startup'):
        with np.load(FILE,allow_pickle=False) as f:
            self.root=index(f['tokens'].tobytes().decode().splitlines())
            self.inv=f['inverse']
            self.counts=f['counts']
            self.total=f['total']
            self.cut=float(f['cut'])
            self.method=str(f['method'])
        self.mode=mode
        if mode=='startup':
            self.table=weights(self.counts,self.total)
        self.memo={}

    def read(self,ids):
        if self.mode=='startup':
            return self.table[ids]
        if self.mode=='lazy':
            missing=sorted({int(i) for i in ids if int(i) not in self.memo})
            if missing:
                self.memo.update(zip(missing,weights(self.counts[missing],self.total)))
            return np.stack([self.memo[int(i)] for i in ids])
        return weights(self.counts[ids],self.total)

    def infer(self,text):
        s=norm(text)
        matches=sorted(route(self.root,s),key=lambda m:m[2])
        if not matches:
            return 'other',0.
        ids=self.inv[[m[2] for m in matches]]
        local=[(start,end,i) for i,(start,end,_) in enumerate(matches)]
        return classify(combine(local,self.read(ids),len(s),self.method))


if __name__=='__main__':
    tokens,hist,total,root,w,plans,best=prepare()
    unique,inv=np.unique(hist,axis=0,return_inverse=True)
    assert unique.max()<=255 and len(unique)<=256
    meta=dict(tokens=np.frombuffer('\n'.join(tokens).encode(),dtype='u1'),cut=best[2],method=best[3])
    raw=encode(**meta,table=w)
    inv=inv.reshape(-1).astype('u1')
    shared=encode(**meta,inverse=inv,table=weights(unique,total))
    generated=encode(**meta,inverse=inv,counts=unique.astype('u1'),total=total)
    FILE.write_bytes(generated)
    model=Engine()
    assert model.table[inv].tobytes()==w.tobytes()
    texts=[t for t,_ in validation()]
    result=dict(raw=len(raw),shared=len(shared),generated=len(generated),distinct=len(unique))
    for mode in ('startup','lazy','each'):
        obj=Engine(mode)
        assert all(obj.infer(s)==model.infer(s) for s in texts)
        result[mode]=dict(us_per_item=bench(obj.infer,texts),memo=len(obj.memo))
    print(result)
    save(34,result)
