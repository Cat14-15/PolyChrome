from phase61 import *

def fit(rows,k,n):
    x,y=zip(*[(paths[k],target) for i,target,paths in rows if i<36 and paths[k] is not None])
    x=np.array(x).transpose(0,2,1).reshape(-1,n)
    y=np.ravel(y)
    w=np.full(n,2.)
    for _ in range(12):
        a=x.T/np.maximum(1,np.abs(x@w-y))
        w=np.linalg.solve(a@x+8*np.eye(n),a@y+16)
    return w.tolist()

if __name__=='__main__':
    rows=read(61)
    models=[]
    for k,seq in enumerate(schedules()):
        for w in ([2.]*len(seq),fit(rows,k,len(seq))):
            models.append(dict(seq=seq,w=w,k=k))
    save(62,models)
    print(sum(i<36 for i,*_ in rows),len(models))
