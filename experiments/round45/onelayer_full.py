# 한 층 시험: 전문가를 줄였을 때 그 층의 출력이 원본과 얼마나 달라지는지 잰다(학습에 안 쓴 글로).
# python onelayer.py <capture_dir> <layer> [--limit N] [--steps 400]
import sys, os, json, time, argparse, struct
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np, torch
from gguf import GGUFReader, quants
import torch.nn.functional as F
ap = argparse.ArgumentParser(); ap.add_argument('cap'); ap.add_argument('layer', type=int); ap.add_argument('--steps', type=int, default=400); ap.add_argument('--limit', type=int, default=0); ap.add_argument('--out', default=''); ap.add_argument('--synthetic', action='store_true'); a = ap.parse_args()
L, D, dev = a.layer, 4096, 'cuda'; torch.manual_seed(0)
# 예산: 원본 전문가 1명 = 7.16MB(평균 2.28비트). 대역은 4.5비트로 저장한다고 보고 같은 바이트가 되는 폭을 쓴다.
ORIG = 300.7e6 / 42; H = {'third': 345, 'eighth': 129, 'sixth': 172}
T = {}
for i in (2, 3):
    for t in GGUFReader(f'{R}/models/glm53/GLM-5.3-Flash-UD-IQ1_S-0000{i}-of-00003.gguf').tensors:
        if t.name.startswith(f'blk.{L}.'): T[t.name[len(f'blk.{L}.'):]] = t
def full(n): t = T[n]; return torch.from_numpy(quants.dequantize(t.data, t.tensor_type).astype(np.float32).copy())
def exp(n, e): t = T[n]; return torch.from_numpy(quants.dequantize(np.ascontiguousarray(t.data[e]), t.tensor_type).astype(np.float32).copy()).to(dev)
NE = T['ffn_down_exps.weight'].data.shape[0]; bytes_e = sum(T[f'ffn_{k}_exps.weight'].n_bytes for k in ('gate', 'up', 'down')) / NE
if a.synthetic:
    N = 4096; X = torch.randn(N, D) * .1
    rd = None
else:
    rd = lambda n, ty: np.fromfile(f'{a.cap}/{n}-{L}.bin', ty)
    X = torch.from_numpy(rd('ffn_norm', np.float32).reshape(-1, D).copy()); N = len(X)
gate = full('ffn_gate_inp.weight'); bias = full([k for k in T if 'exp_probs_b' in k][0]).ravel()
P = torch.sigmoid(X @ gate.T); sel = P + bias
def route(mask=None):
    s = sel if mask is None else sel.masked_fill(~mask, -1e9); i = s.topk(8, 1).indices; return i, P.gather(1, i)
top, wt = route(); rep = {'layer': L, 'tokens': N, 'expert_MB': bytes_e / 1e6, 'tensor_types': {k: T[f'ffn_{k}_exps.weight'].tensor_type.name for k in ('gate', 'up', 'down')}}
scale = norm = None
if rd:
    ct = torch.from_numpy(rd('ffn_moe_topk', np.int32).reshape(-1, 8).astype(np.int64)); rep['router_match'] = float((ct.sort(1).values == top.sort(1).values).float().mean())
    wf = 'ffn_moe_weights_scaled' if os.path.exists(f'{a.cap}/ffn_moe_weights_scaled-{L}.bin') else 'ffn_moe_weights'
    cw = torch.from_numpy(rd(wf, np.float32).reshape(-1, 8).copy()); mine = P.gather(1, ct)
    r1, r2 = (cw / mine), (cw / (mine / mine.sum(1, keepdim=True)))
    norm = bool(r2.std() < r1.std()); scale = float((r2 if norm else r1).median()); rep['weight_rule'] = {'normalized': norm, 'scale': scale, 'spread': float((r2 if norm else r1).std())}
    O = torch.from_numpy(rd('ffn_moe_out', np.float32).reshape(-1, D).copy())
else: norm, scale = True, 1.0; O = None
W = lambda p: (p / p.sum(1, keepdim=True) if norm else p) * scale
hold = torch.zeros(N, dtype=torch.bool); hold[int(N * .8):] = True; tr = ~hold; hi = hold.nonzero().ravel()
cnt = torch.bincount(top[tr].ravel(), minlength=NE); order = cnt.argsort(descending=True); rank = torch.empty(NE, dtype=torch.long); rank[order] = torch.arange(NE)
rep['share'] = {p: float(cnt[order[:int(NE * p)]].sum() / cnt.sum()) for p in (.1, .15, .3, .5, .65)}; rep['never_used_train'] = int((cnt == 0).sum())
k = lambda p: int(round(NE * p))
def tiers(*b): # [(비율, 방식)...] 순위별 방식
    o, c = [''] * NE, 0.
    for p, m in b:
        for q in range(k(c), min(NE, k(c + p))): o[q] = m
        c += p
    return [o[int(rank[e])] or b[-1][1] for e in range(NE)]
S = {'3단(10/20/70) 학습': tiers((.1, 'orig'), (.2, 'adam_third'), (.7, 'adam_eighth')), '2단 10%+1/6 학습': tiers((.1, 'orig'), (.9, 'adam_sixth')), '2단 15%+1/8 학습': tiers((.15, 'orig'), (.85, 'adam_eighth')),
     '3단 폭만 자름': tiers((.1, 'orig'), (.2, 'cut_third'), (.7, 'cut_eighth')), '3단 출력만 재계산': tiers((.1, 'orig'), (.2, 'ls_third'), (.7, 'ls_eighth')), '전부 1/3 학습': tiers((1., 'adam_third')), '상위 30%만, 나머지 건너뜀': tiers((.3, 'orig'), (.7, 'zero'))}
E_ = {s: torch.zeros(len(hi), D, device=dev) for s in S}; truth = torch.zeros(len(hi), D, device=dev)
RT = {}
for p in (.35, .5):
    m = rank < NE - k(p); i, w = route(m); RT[f'전문가 {int(p*100)}% 빼기'] = (i[hi].to(dev), W(w)[hi].to(dev)); E_[f'전문가 {int(p*100)}% 빼기'] = torch.zeros(len(hi), D, device=dev)
tw = W(wt); Xg = X.to(dev); tg, wg = top.to(dev), tw.to(dev); hg, trg = hi.to(dev), tr.nonzero().ravel().to(dev); t0 = time.time(); per = {}
f = lambda x, g, u, d: (F.silu(x @ g.T) * (x @ u.T)) @ d.T
def ridge(A, Y, w): # 가중 능형 회귀로 down 을 다시 푼다
    Aw = A * w[:, None]; G = A.T @ Aw; G += torch.eye(len(G), device=dev) * (G.diagonal().mean() * 1e-2 + 1e-9); return torch.linalg.solve(G, Aw.T @ Y).T
for n, e in enumerate(range(NE) if not a.limit else order[torch.linspace(0, NE - 1, a.limit).long()].tolist()):
    g, u, d = (exp(f'ffn_{q}_exps.weight', e) for q in ('gate', 'up', 'down')); used = {s: S[s][e] for s in S}
    Yt = f(Xg, g, u, d); hit = (tg == e); we = (hit * wg).sum(1)
    truth += we[hg, None] * Yt[hg]
    for s, (i, w) in RT.items(): E_[s] += ((i == e) * w).sum(1)[:, None] * Yt[hg]
    need = {m for m in used.values() if '_' in m}; x, y = Xg[trg], Yt[trg]; w = we[trg] ** 2; w = w / (w.mean() + 1e-12) if w.sum() > 0 else torch.ones_like(w); w = w + .05
    act = F.silu(x @ g.T) * (x @ u.T); imp = (act ** 2 * w[:, None]).mean(0) * (d ** 2).sum(0); out = {}
    for size in {m.split('_')[1] for m in need}:
        j = imp.topk(H[size]).indices; gs, us = g[j].clone(), u[j].clone(); cut = (gs, us, d[:, j]); dl = ridge(act[:, j], y, w); out['cut_' + size] = cut; out['ls_' + size] = (gs, us, dl)
        if 'adam_' + size in need:
            q = [z.clone().requires_grad_() for z in (gs, us, dl)]; opt = torch.optim.Adam([{'params': [z], 'lr': 2e-2 * float(z.detach().std())} for z in q]); den = (w[:, None] * y ** 2).mean() + 1e-12
            pw = w.clamp(max=w.mean() * 200)
            for it in range(a.steps):
                for pg in opt.param_groups: pg['lr0'] = pg.get('lr0', pg['lr']); pg['lr'] = pg['lr0'] * (1 - it / a.steps)
                b = torch.multinomial(pw, 1024, replacement=True); l = ((f(x[b], *q) - y[b]) ** 2).mean() / (y[b] ** 2).mean(); opt.zero_grad(); l.backward(); opt.step()
            out['adam_' + size] = tuple(z.detach() for z in q)
    hh = we[hg] > 0
    for m, z in out.items():
        err = f(Xg[hg], *z) - Yt[hg]
        if hh.any(): per.setdefault(m, {})[e] = float((err[hh] ** 2).sum() / (Yt[hg][hh] ** 2).sum())
        for s in S:
            if used[s] == m: E_[s] += we[hg, None] * err
    for s in S:
        if used[s] == 'zero': E_[s] -= we[hg, None] * Yt[hg]
    if n % 20 == 0: print(f'{n}/{NE} expert {e} count {int(cnt[e])} {time.time()-t0:.0f}s', {m: round(v[e], 3) for m, v in per.items() if e in v}, flush=True)
den = (truth ** 2).sum()
if O is not None: rep['teacher_check'] = float(((truth - O[hi].to(dev)) ** 2).sum() / den)
for s in RT: E_[s] -= truth
rep['rel_error'] = {s: float((v ** 2).sum() / den) for s, v in E_.items()}; rep['cosine'] = {s: float(F.cosine_similarity(v + truth, truth, dim=1).mean()) for s, v in E_.items()}
rep['per_expert_median'] = {m: float(np.median(list(v.values()))) for m, v in per.items()}; rep['seconds'] = time.time() - t0
print(json.dumps(rep, ensure_ascii=False, indent=1))
if a.out: json.dump(rep, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
