from phase57 import *

def compare(a,t):
    return dict(fast=score(a,False),dense=dict(score(a,True),calls=5),adaptive=score(a,a[:,0]>t))

if __name__=='__main__':
    a=np.array(read(57))
    train=a[a[:,3]<50]
    def cost(t):
        s=score(train,train[:,0]>t)
        return s['mean']+.15*s['calls']
    t=float(min([-1,*train[:,0]],key=cost))
    out=dict(threshold=t,train=compare(train,t))
    print(out)
    save(58,out)
