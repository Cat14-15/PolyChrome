"""중간 저장본 두 개로 남길 272명이 얼마나 같은지. python stab38.py A.gguf B.gguf"""
import sys,numpy as np; sys.path.insert(0,'../round43/moe_prune')
from gg_import import gguf
def load(f): return {t.name:np.asarray(t.data).astype(float) for t in gguf.GGUFReader(f).tensors if 'down_exps' in t.name}
a,b=load(sys.argv[1]),load(sys.argv[2]); ov=[];lost=[]
for l in range(48):
    n=f'blk.{l}.ffn_down_exps.weight'; K=[]
    for x in (a,b):
        c=x[n+'.counts'].reshape(-1); s=x[n+'.in_sum2'].reshape(512,-1).sum(1); K.append(set(np.argsort(-(c/c.sum()+s/s.sum()))[:272]))
    c=b[n+'.counts'].reshape(-1); ov.append(len(K[0]&K[1])/272); lost.append((c[list(K[1])].sum()-c[list(K[0])].sum())/c.sum())
print('same %.3f  min %.3f  usage lost by using A: %.4f'%(np.mean(ov),min(ov),np.mean(lost)))
