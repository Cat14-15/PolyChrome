from phase61 import *

def score_model(m,rows):
    errors=[]
    for i,y,paths in rows:
        if i<36: continue
        x=paths[m['k']]
        pred=np.zeros(2) if x is None else np.dot(m['w'],x)
        errors.append(np.linalg.norm(pred-y))
    return float(np.mean(errors))

if __name__=='__main__':
    rows=read(61)
    models=read(62)
    for m in models:
        m['mae']=score_model(m,rows)
    best=min((m for m in models if len(m['seq'])<=3),key=lambda m:m['mae'])
    print(best)
    save(63,dict(best=best,candidates=models))
