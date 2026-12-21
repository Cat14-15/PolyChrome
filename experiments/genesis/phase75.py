from phase76_80 import read,save
def coverage(a,b,k):
    assert len(a)==len(b)==48 and all(len(v)==272 and sum(v)==1280 for v in [*a.values(),*b.values()])
    hits=0
    for layer,row in a.items():
        chosen=sorted(range(len(row)),key=row.__getitem__,reverse=True)[:k]
        hits+=sum(b[layer][i] for i in chosen)
    return hits/(48*1280)
if __name__=='__main__':
    data=read(74)
    a,b=data['AB'],data['CD']
    out={k:dict(within=(coverage(a,a,k)+coverage(b,b,k))/2,cross=(coverage(a,b,k)+coverage(b,a,k))/2) for k in (64,128,192,240,272)}
    save(75,out)
    print(out)
