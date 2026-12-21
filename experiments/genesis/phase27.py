"""Learn event and action spans. Jointly choose their boundary and order."""
from phase26 import EVENTS,ACTIONS,DEV,ids,norm,matrix,np,save


def fragments(d=2048,distractors=()):
    texts,targets=[],[]
    for side,offset in ((EVENTS,0),(ACTIONS,4)):
        for language in side:
            for label,variants in enumerate(language):
                for s in variants:
                    texts.append(s)
                    targets.append(offset+label)
    x=matrix(texts+list(distractors),d)
    y=np.eye(9,dtype='f')[targets]
    if distractors:
        y=np.vstack([y,np.zeros((len(distractors),9),'f')])
    return x.T@np.linalg.solve(x@x.T+.08*np.eye(len(x),dtype='f'),y)


def candidates(text):
    words=norm(text).split()
    return [' '.join(words[:i]) for i in range(1,len(words))]+[' '.join(words[i:]) for i in range(1,len(words))]


def choose(scores):
    h=len(scores)//2
    # Each hypothesis must explain both halves, in either order.
    other=np.roll(scores,h,axis=0)
    event=scores[:,:4]
    action=other[:,4:]
    quality=event.max(1)+action.max(1)-.5*(scores[:,4:].max(1)+other[:,:4].max(1))
    best=quality.argmax()
    e,a=event[best],action[best]
    margin=min(np.sort(e)[-1]-np.sort(e)[-2],np.sort(a)[-1]-np.sort(a)[-2])
    return int(e.argmax()),int(a.argmax()),float(min(e.max(),a.max())),float(margin),int(best)


def predict(w,text):
    parts=candidates(text)
    return choose(matrix(parts,len(w))@w)


def code(e,a):
    return ('00','01','02','10')[e]+('00','10','01','11','21')[a]


def dev():
    for e,a,i,j in DEV:
        yield e+' '+a,code(i,j)
        yield a+' '+e,code(i,j)


if __name__=='__main__':
    from phase25 import CASES
    import phase18 as old
    m,_=old.load()
    w=fragments()
    result={}
    for name,rows in [('development',list(dev())),('previous',CASES)]:
        pred=old.infer(m,[(s,0,0,0,0) for s,_ in rows],'full')[0]
        outputs=[code(*predict(w,s)[:2]) for s,_ in rows]
        record=dict(n=len(rows),whole=sum(''.join(map(str,p))==y for p,(_,y) in zip(pred,rows)),
            split=sum(p==y for p,(_,y) in zip(outputs,rows)),
            failures=[(s,y,p) for (s,y),p in zip(rows,outputs) if p!=y])
        if name=='development':
            record['same_reversed']=sum(a==b for a,b in zip(outputs[::2],outputs[1::2]))
        result[name]=record
        print(name,record)
    save(27,result)
