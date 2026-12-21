from phase53 import np,save,stream,fit,rmse

def run(seed,mode):
    x,e=stream(seed)
    y=x[:,1]+e
    if mode=='switch':
        y[120:]=-0.7*x[120:,0]+e[120:]
    if mode=='glitch':
        y[120]+=10
    base=fit(x[:40],y[:40])
    w=base.copy()
    errors=[]
    changes=[]
    for i in range(40,len(y)):
        errors.append(float(x[i]@w-y[i]))
        if len(errors)>=8 and sum(abs(v)>.5 for v in errors[-8:])>=5 and (not changes or i-changes[-1]>=16):
            changes.append(i)
            w=fit(x[i-7:i+1],y[i-7:i+1])
    return (y[120:]-x[120:]@base,errors[80:],changes)

if __name__=='__main__':
    result={}
    for mode in ['steady','glitch','switch']:
        fixed,adapted,changes=zip(*(run(i,mode) for i in range(5400,5432)))
        result[mode]=dict(fixed=rmse(fixed),adaptive=rmse(adapted),runs_changed=sum(bool(c) for c in changes),updates=sum(map(len,changes)))
    print(result)
    save(54,result)
