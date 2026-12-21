# 줄인 전문가들을 함께 학습: 1) 한 명씩 원본을 따라 하게 2) 층 전체 출력의 남은 오차를 다 같이 줄이게 + 모두가 쓰는 작은 보정기.
# python joint.py <cap,cap> <layer> --tiers 0.1,0.2 --mid 345 --low 129
import sys, os, json, time, argparse
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np, torch, torch.nn.functional as F
from gguf import GGUFReader, quants
ap = argparse.ArgumentParser(); ap.add_argument('cap'); ap.add_argument('layer', type=int); ap.add_argument('--tiers', default='0.1,0.2'); ap.add_argument('--mid', type=int, default=345); ap.add_argument('--low', type=int, default=129)
ap.add_argument('--steps', type=int, default=300); ap.add_argument('--epochs', type=int, default=24); ap.add_argument('--out', required=True); ap.add_argument('--lr', type=float, default=4e-3); a = ap.parse_args()
L, D, dev, HOLD = a.layer, 4096, 'cuda', 8192; torch.manual_seed(0); t0 = time.time(); say = lambda *x: print(*x, f'| {time.time()-t0:.0f}s', flush=True)
T = {}
for i in (2, 3):
    for t in GGUFReader(f'{R}/models/glm53/GLM-5.3-Flash-UD-IQ1_S-0000{i}-of-00003.gguf').tensors:
        if t.name.startswith(f'blk.{L}.ffn_') and '_exps.' in t.name: T[t.name.split('ffn_')[1].split('_')[0]] = t
exp = lambda q, e: torch.from_numpy(quants.dequantize(np.ascontiguousarray(T[q].data[e]), T[q].tensor_type).astype(np.float32).copy()).to(dev)
rd = lambda n, ty, w: np.concatenate([np.fromfile(f'{c}/{n}-{L}.bin', ty).reshape(-1, w) for c in a.cap.split(',')])
X = torch.from_numpy(rd('ffn_norm', np.float32, D)).half().to(dev); top = torch.from_numpy(rd('ffn_moe_topk', np.int32, 8).astype(np.int64)).to(dev); W = torch.from_numpy(rd('ffn_moe_weights_scaled', np.float32, 8)).to(dev)
Y = torch.from_numpy(rd('ffn_moe_out', np.float32, D)); N = len(X); ntr = N - HOLD; nva = int(ntr * .92); NE = T['down'].data.shape[0]
cnt = torch.bincount(top[:ntr].ravel(), minlength=NE); order = cnt.argsort(descending=True).tolist(); p1, p2 = map(float, a.tiers.split(',')); k1, k2 = round(NE * p1), round(NE * (p1 + p2))
size = {e: (0 if r < k1 else a.mid if r < k2 else a.low) for r, e in enumerate(order)}
f = lambda x, g, u, d: (F.silu(x @ g.T) * (x @ u.T)) @ d.T
def where(e, lo, hi): h = top[lo:hi] == e; i = h.any(1).nonzero().ravel(); return i + lo, (h[i] * W[lo:hi][i]).sum(1)
den = float((Y[ntr:] ** 2).sum()); S = {}; Rv = torch.zeros(N - nva, D, device=dev) # 검증+평가 글의 남은 오차(대역-원본)
Yt = Y.clone() # 대역들이 합쳐서 내야 할 값
def errs(R_): return float((R_[ntr - nva:] ** 2).sum()) / den, float((R_[:ntr - nva] ** 2).sum()) / float((Y[nva:ntr] ** 2).sum())
for n, e in enumerate(order):
    g, u, d = (exp(q, e) for q in ('gate', 'up', 'down')); i, w = where(e, 0, N)
    if size[e] == 0: Yt[i.cpu()] -= (w[:, None] * f(X[i].float(), g, u, d)).cpu(); continue
    tr = i < nva; x, y = X[i].float(), f(X[i].float(), g, u, d); xt, yt, wt = x[tr], y[tr], (w[tr] ** 2); wt = wt / wt.mean()
    act = F.silu(xt @ g.T) * (xt @ u.T); j = ((act ** 2 * wt[:, None]).mean(0) * (d ** 2).sum(0)).topk(size[e]).indices; q = [z.clone().requires_grad_() for z in (g[j], u[j], d[:, j])]
    opt = torch.optim.Adam([{'params': [z], 'lr': 1e-2 * float(z.detach().std())} for z in q]); va = (i >= nva) & (i < ntr); best = (1e9, None)
    for it in range(a.steps):
        b = torch.multinomial(wt, 768, replacement=True); l = ((f(xt[b], *q) - yt[b]) ** 2).mean() / (yt[b] ** 2).mean(); opt.zero_grad(); l.backward(); opt.step()
        if it % 50 == 49:
            with torch.no_grad(): s = float(((w[va][:, None] * (f(x[va], *q) - y[va])) ** 2).sum()) if va.any() else -it
            if s < best[0]: best = (s, [z.detach().clone() for z in q])
    S[e] = best[1]; m = i >= nva
    with torch.no_grad(): Rv.index_add_(0, i[m] - nva, w[m][:, None] * (f(x[m], *S[e]) - y[m]))
    if n % 40 == 0: say('1단계', n, NE, 'count', int(cnt[e]))
rep = {'layer': L, 'tokens': N, 'tiers': a.tiers, 'widths': [a.mid, a.low], 'bytes_fraction': (k1 * 1. + sum(3 * D * s * .5625 for s in size.values() if s) / (sum(T[q].n_bytes for q in T) / NE)) / NE, '따로 학습': errs(Rv)}; say(json.dumps(rep, ensure_ascii=False))
torch.save({'S': {e: [z.half().cpu() for z in v] for e, v in S.items()}, 'size': size}, a.out + '.stage1.pt'); torch.cuda.empty_cache()
# 2단계. 남은 오차를 먼저 한 번에 구하고, 그 기울기를 전문가마다 따로 흘려 메모리를 아낀다.
H = 1024; C = [torch.randn(H, D, device=dev) * .02, torch.randn(H, D, device=dev) * .02, torch.zeros(D, H, device=dev)]; cf = lambda x: f(x, *C)
P = {**S, 'c': C}; M = {e: [(torch.zeros_like(z, dtype=torch.bfloat16), torch.zeros_like(z, dtype=torch.bfloat16)) for z in v] for e, v in P.items()}; LR = {e: [a.lr * float(z.std()) if float(z.std()) > 0 else a.lr * .01 for z in v] for e, v in P.items()}; ids = list(S); cn = {e: 0 for e in P}
def hits(tp, wp): # 글자별 -> 전문가별 묶음
    fl = tp.ravel(); o = fl.argsort(stable=True); c = torch.bincount(fl, minlength=NE).tolist(); s = 0; H_ = {}
    for e in range(NE):
        if c[e] and e in S: ix = o[s:s + c[e]]; H_[e] = (ix // 8, wp.ravel()[ix][:, None])
        s += c[e]
    return H_
@torch.no_grad()
def evalR(corr=True):
    R_ = torch.zeros(N - nva, D, device=dev)
    for s in range(nva, N, 4096):
        x = X[s:s + 4096].float(); o = -Yt[s:s + 4096].to(dev)
        for e, (i, w) in hits(top[s:s + 4096], W[s:s + 4096]).items(): o.index_add_(0, i, w * f(x[i], *S[e]))
        if corr: o += cf(x)
        R_[s - nva:s - nva + len(x)] = o
    return errs(R_)
say('2단계 시작 (평가, 검증)', evalR(False)); bs = 4096; tot = a.epochs * (nva // bs); st = 0; best = (evalR()[1], None, 0); hist = []
for ep in range(a.epochs):
    pm = torch.randperm(nva, device=dev); tl = 0.
    for s in range(0, nva - bs + 1, bs):
        b = pm[s:s + bs]; x = X[b].float(); yb = Yt[b.cpu()].to(dev); hs = hits(top[b], W[b]); hs['c'] = None; st += 1; lr_ = min(1, st / 20) * (1 - st / tot * .95)
        with torch.no_grad():
            r = -yb
            for e, h in hs.items(): r = r + cf(x) if h is None else r.index_add_(0, h[0], h[1] * f(x[h[0]], *S[e]))
            sc = 1 / (yb ** 2).sum(); tl += float((r ** 2).sum() * sc)
        for e, h in hs.items():
            q = [z.detach().requires_grad_() for z in P[e]]; o = f(x, *q) if h is None else h[1] * f(x[h[0]], *q); o.backward((2 * sc * (r if h is None else r[h[0]])).to(o.dtype)); cn[e] += 1; c1, c2 = 1 - .9 ** cn[e], 1 - .98 ** cn[e]
            for z, (m, v), z0, lr in zip(q, M[e], P[e], LR[e]): G = z.grad; m.mul_(.9).add_(G.to(m.dtype), alpha=.1); v.mul_(.98).add_((G * 1e4).pow(2).to(v.dtype), alpha=.02); z0.sub_(lr * lr_ * (m.float() / c1) / ((v.float() / c2).sqrt() / 1e4 + 1e-12))
    ho, va = evalR(); hist.append((round(tl / (nva // bs), 4), round(va, 4), round(ho, 4))); say('에폭', ep, '학습/검증/평가', hist[-1])
    if va < best[0]: best = (va, ho, ep); torch.save({'S': {e: [z.half().cpu() for z in v] for e, v in P.items()}, 'size': size}, a.out + '.best.pt')
    elif ep - best[2] >= 3: break
rep['함께 학습'] = {'평가': best[1], '검증': best[0], '에폭': best[2]}; rep['hist'] = hist; rep['seconds'] = time.time() - t0; json.dump(rep, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1); say('끝', json.dumps(rep, ensure_ascii=False))
