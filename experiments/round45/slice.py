# 원본 뉴런을 그대로 골라 담기(gate/up 은 원본 2비트 행을 그대로 복사) + down 은 닫힌 해로 다시 계산. 폭은 전문가마다 예산 안에서 최적 배분.
# python slice.py <cap,cap> <layer> --out FILE [--pick 24] [--near 0.3] [--ridge 0.01]
import sys, os, json, time, argparse, socket
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np, torch, torch.nn.functional as F
from gguf import GGUFReader, quants
ap = argparse.ArgumentParser(); ap.add_argument('cap'); ap.add_argument('layer', type=int); ap.add_argument('--out', required=True); ap.add_argument('--pick', type=int, default=0)
ap.add_argument('--near', default='0.3'); ap.add_argument('--ridge', default='0.01'); ap.add_argument('--budget', default='0.225,0.254,0.35,0.42'); ap.add_argument('--final', action='store_true'); a = ap.parse_args()
L, D, dev, HOLD = a.layer, 4096, 'cuda', 8192; t0 = time.time(); say = lambda *x: print(*x, f'| {time.time()-t0:.0f}s', flush=True)
def app():
    s = socket.socket(); s.settimeout(.2); r = s.connect_ex(('127.0.0.1', 18990)); s.close()
    if r == 0: say('YIELD: app model running'); sys.exit(3)
T = {}; bias = None
for i in (2, 3):
    for t in GGUFReader(f'{R}/models/glm53/GLM-5.3-Flash-UD-IQ1_S-0000{i}-of-00003.gguf').tensors:
        if t.name.startswith(f'blk.{L}.ffn_') and '_exps.' in t.name: T[t.name.split('ffn_')[1].split('_')[0]] = t
        if t.name == f'blk.{L}.ffn_gate_inp.weight': rt = t
        if t.name.startswith(f'blk.{L}.exp_probs_b'): bias = t
dq = lambda t: torch.from_numpy(quants.dequantize(np.ascontiguousarray(t.data), t.tensor_type).astype(np.float32).copy()).to(dev)
exp = lambda q, e: torch.from_numpy(quants.dequantize(np.ascontiguousarray(T[q].data[e]), T[q].tensor_type).astype(np.float32).copy()).to(dev)
rd = lambda n, ty, w: np.concatenate([np.fromfile(f'{c}/{n}-{L}.bin', ty).reshape(-1, w) for c in a.cap.split(',')])
X = torch.from_numpy(rd('ffn_norm', np.float32, D)).half().to(dev); top = torch.from_numpy(rd('ffn_moe_topk', np.int32, 8).astype(np.int64)).to(dev); W = torch.from_numpy(rd('ffn_moe_weights_scaled', np.float32, 8)).to(dev)
N = len(X); ntr = N - HOLD; nva = int(ntr * .92); NE = T['down'].data.shape[0]; BE = sum(T[q].n_bytes for q in T) / NE
Yn = np.concatenate([np.memmap(f'{c}/ffn_moe_out-{L}.bin', np.float32, 'r').reshape(-1, D) for c in a.cap.split(',')][-1:])[-HOLD:]; Yte = torch.from_numpy(Yn.copy()).to(dev); den = float((Yte ** 2).sum())
# 라우터 점수: 8등 안에 못 든 근처 글자도 학습 글로 쓴다(전문가 함수는 어디서나 계산할 수 있으므로 공짜 자료)
rw, rb = dq(rt), dq(bias).ravel(); P = torch.cat([torch.sigmoid(X[s:s + 8192].float() @ rw.T) for s in range(0, N, 8192)]); Q = P + rb; rk8 = Q.topk(24, 1); t8 = rk8.indices[:, :8]
say('라우터 일치', float((t8.sort(1).values == top.sort(1).values).float().mean())); s8 = P.gather(1, t8).sum(1)
near = torch.zeros(N, NE, dtype=torch.bool, device=dev).scatter_(1, rk8.indices[:, 8:], True); nat = torch.zeros(N, NE, device=dev).scatter_(1, top, W)
blk = (torch.arange(N, device=dev) // 256) % 8 == 5; fit = torch.arange(N, device=dev) < nva; alloc = (~fit | blk); alloc[ntr:] = False; fit &= ~blk
cnt = (nat[:ntr] > 0).sum(0); order = cnt.argsort(descending=True).tolist(); es = order if not a.pick else order[::max(1, NE // a.pick)]
K = [0, 32, 64, 96, 128, 192, 256, 320, 384, 512, 640, 768, 1024, 1280, 1536, 2048]
phi = lambda x, g, u: F.silu(x @ g.T) * (x @ u.T)
def prune(G, W0, keep, lam): # G: 뉴런 공분산, 반환: 폭별 (뉴런, 새 down)
    G = G.double(); G = G + torch.diag(lam * G.diag().mean() + lam * G.diag()); S = torch.arange(len(G), device=dev); out = {}; W0 = W0.double(); ks = sorted([k for k in keep if 0 < k < len(G)], reverse=True); B = G @ W0
    for k in ks:
        while True:
            Gi = torch.cholesky_inverse(torch.linalg.cholesky(G[S][:, S])); w = Gi @ B[S]
            if len(S) == k: out[k] = (S, w.float()); break
            S = S[((w ** 2).sum(1) / Gi.diag()).argsort(descending=True)[:max(k, int(len(S) * .85))].sort().values]
    return out
def gram(e, sel, alpha, g, u):
    G = torch.zeros(2048, 2048, device=dev)
    w = nat[:, e] + torch.where(near[:, e], alpha * 2.5 * P[:, e] / s8, 0.); i = (sel & (w > 0)).nonzero().ravel()
    for s in range(0, len(i), 8192): f_ = phi(X[i[s:s + 8192]].float(), g, u) * w[i[s:s + 8192]][:, None]; G += f_.T @ f_
    return G
def err(e, sel, g, u, d, out, R_=None):
    i = (sel & (nat[:, e] > 0)).nonzero().ravel(); f_ = phi(X[i].float(), g, u) * nat[i, e][:, None]; y = f_ @ d; return [float(((y if k == 0 else y - f_[:, out[k][0]] @ out[k][1]) ** 2).sum()) if k < 2048 else 0. for k in K]
res = {}
for lam in map(float, a.ridge.split(',')):
    for al in map(float, a.near.split(',')):
        E, Et = {}, {}
        for n, e in enumerate(es):
            app(); g, u, d = exp('gate', e), exp('up', e), exp('down', e).T; o = prune(gram(e, fit, al, g, u), d, K, lam); E[e] = err(e, alloc, g, u, d, o); te = torch.arange(N, device=dev) >= ntr; Et[e] = err(e, te, g, u, d, o)
            if n % 48 == 0: say(n, e, 'cnt', int(cnt[e]), [round((v / E[e][0]) ** .5, 3) for v in E[e]])
        A, B_ = np.array([E[e] for e in es]), np.array([Et[e] for e in es]); res[lam, al] = (A, B_)
        say('ridge', lam, 'near', al, '폭별 오차(배분용)', dict(zip(K, (A.sum(0) / A[:, 0].sum()).round(4).tolist())), '평가', dict(zip(K, (B_.sum(0) / B_[:, 0].sum()).round(4).tolist())))
if a.pick: sys.exit()
lam, al = list(res)[0]; A, B_ = res[lam, al]; rep = {'layer': L, 'K': K, 'es': es, 'E': A.tolist(), 'Et': B_.tolist()}
def allot(bpn, budget): # 폭당 바이트, 예산 -> 라그랑주 배분
    c = np.array([k * bpn if k < 2048 else BE for k in K], float); lo, hi = 0., 1e30; S_ = A + 1e-9
    for _ in range(200):
        m = (lo + hi) / 2 if hi < 1e29 else max(lo * 4, 1e-12); j = (S_ + m * c).argmin(1)
        if c[j].sum() > budget: lo = m
        else: hi = m
    return (S_ + hi * c).argmin(1)
for name, bd in (('down4.5', 4.5), ('down3.44', 3.4375), ('down2.6', 2.625)):
    for b in map(float, a.budget.split(',')):
        j = allot(2 * D * 2.0625 / 8 + D * bd / 8, b * BE * NE); rep[f'{name}@{b}'] = {'평가추정': float(B_[np.arange(len(es)), j].sum() / den), '폭': np.bincount(j, minlength=len(K)).tolist(), 'j': j.tolist()}; say(name, b, '평가 추정(독립 가정)', round(rep[f'{name}@{b}']['평가추정'], 4), '폭 분포', dict(zip(K, rep[f'{name}@{b}']['폭'])))
json.dump(rep, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False); say('끝')
