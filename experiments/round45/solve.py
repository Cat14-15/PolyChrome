import json,sys,numpy as np
r=json.load(open(sys.argv[1])); ks=sorted(map(int,r)); hh=float(sys.argv[2]) if len(sys.argv)>2 else .25
def hedge(A,h=hh):
    z=A[:,:1]; ok=z[:,0]>np.median(z)*.02; sh=np.where(z>0,A/np.maximum(z,1e-12),0); sh[~ok]=sh[ok].mean(0); q=(1-h)*A+h*z.mean()*sh; q[:,0]=1e9; return q
D={L:(np.array(r[str(L)]['A']),np.array(r[str(L)]['c'])) for L in ks}; H={L:hedge(D[L][0]) for L in ks}
for tot in (29.5,32,35,38,41,46,52):
    gb=tot-6.68; lo,hi=0,1e-2
    def f(m): g=[D[L][1][(H[L]+m*D[L][1]).argmin(1)].sum() for L in ks]; return np.interp(range(3,45),ks,g).sum(),g
    for _ in range(80):
        m=(lo+hi)/2
        if f(m)[0]>gb*1e9: lo=m
        else: hi=m
    e=[D[L][0][range(288),(H[L]+hi*D[L][1]).argmin(1)].sum() for L in ks]; print(tot,'GB lam %.3g'%hi,'오차',dict(zip(ks,np.round(e,3).tolist())),'평균 %.3f'%np.interp(range(3,45),ks,e).mean(),'GB',np.round(np.array(f(hi)[1])/1e9,2).tolist())
