from phase51 import np,save

def stream(seed,active=True,n=240):
    rng=np.random.default_rng(seed)
    x=np.repeat(rng.normal(size=(n,1)),2,axis=1)
    if active:
        x[np.arange(n),rng.integers(2,size=n)]+=rng.choice([-2.,2.],n)
    return x,rng.normal(0,.08,n)

def fit(x,y):
    return np.linalg.lstsq(x,y,rcond=None)[0]

def rmse(e):
    return float(np.mean(np.square(e))**.5)

if __name__=='__main__':
    test,noise=stream(5301)
    result={}
    for active in (False,True):
        x,e=stream(5300,active)
        w=fit(x,x[:,1]+e)
        result['intervene' if active else 'observe']=dict(rank=int(np.linalg.matrix_rank(x)),weights=w.tolist(),rmse=rmse(test@w-test[:,1]-noise))
    print(result)
    save(53,result)
