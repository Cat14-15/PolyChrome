# 한 층 시험: 전문가를 줄였을 때 그 층의 출력이 원본과 얼마나 달라지는지 잰다(학습에 안 쓴 글로).
# python onelayer.py <capture_dir> <layer> [--limit N] [--steps 400]
import sys, os, json, time, argparse, struct
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np, torch
from gguf import GGUFReader, quants
import torch.nn.functional as F
ap = argparse.ArgumentParser(); ap.add_argument('cap'); ap.add_argument('layer', type=int); ap.add_argument('--steps', type=int, default=600); ap.add_argument('--limit', type=int, default=24); ap.add_argument('--out', default=''); ap.add_argument('--picks', default=''); ap.add_argument('--synthetic', action='store_true'); a = ap.parse_args()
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
    rd = lambda n, ty: np.concatenate([np.fromfile(f'{c}/{n}-{L}.bin', ty) for c in a.cap.split(',')])
    X = torch.from_numpy(rd('ffn_norm', np.float32).reshape(-1, D).copy()); N = len(X)
gate = full('ffn_gate_inp.weight'); bias = full([k for k in T if 'exp_probs_b' in k][0]).ravel()
P = torch.sigmoid(X @ gate.T); sel = P + bias
def route(mask=None):
    s = sel if mask is None else sel.masked_fill(~mask, -1e9); i = s.topk(8, 1).indices; return i, P.gather(1, i)
top, wt = route(); rep = {'layer': L, 'tokens': N, 'expert_MB': bytes_e / 1e6, 'tensor_types': {k: T[f'ffn_{k}_exps.weight'].tensor_type.name for k in ('gate', 'up', 'down')}}
scale = norm = None
if rd:
    ct = torch.from_numpy(rd('ffn_moe_topk', np.int32).reshape(-1, 8).astype(np.int64)); rep['router_match'] = float((ct.sort(1).values == top.sort(1).values).float().mean())
    wf = 'ffn_moe_weights_scaled' if os.path.exists(f'{a.cap.split(",")[0]}/ffn_moe_weights_scaled-{L}.bin') else 'ffn_moe_weights'
    cw = torch.from_numpy(rd(wf, np.float32).reshape(-1, 8).copy()); mine = P.gather(1, ct)
    r1, r2 = (cw / mine), (cw / (mine / mine.sum(1, keepdim=True)))
    norm = bool(r2.std() < r1.std()); scale = float((r2 if norm else r1).median()); rep['weight_rule'] = {'normalized': norm, 'scale': scale, 'spread': float((r2 if norm else r1).std())}
    O = torch.from_numpy(rd('ffn_moe_out', np.float32).reshape(-1, D).copy())
else: norm, scale = True, 1.0; O = None
W = lambda p: (p / p.sum(1, keepdim=True) if norm else p) * scale
hold = torch.zeros(N, dtype=torch.bool); hold[N - 8192:] = True; tr = ~hold; hi = hold.nonzero().ravel()
cnt = torch.bincount(top[tr].ravel(), minlength=NE); order = cnt.argsort(descending=True); rank = torch.empty(NE, dtype=torch.long); rank[order] = torch.arange(NE)
rep['share'] = {p: float(cnt[order[:int(NE * p)]].sum() / cnt.sum()) for p in (.1, .15, .3, .5, .65)}; rep['never_used_train'] = int((cnt == 0).sum())
k = lambda p: int(round(NE * p))
# 1단계: 모든 전문가의 원래 출력으로 기준선(35%/50% 빼기, 건너뛰기)을 정확히 잰다. 2단계: 순위별로 고른 24명만 여러 방법으로 줄여 본다.
Xg = X.to(dev); tg, wg = top.to(dev), W(wt).to(dev); hg = hi.to(dev); ntr = N - 8192; nva = int(ntr * .85); t0 = time.time()
xc = Xg[:nva]; C = (xc.T @ xc) / nva; ev = torch.linalg.eigvalsh(C.double()).flip(0); rep['input_energy_top'] = {q: float(ev[:q].sum() / ev.sum()) for q in (128, 256, 512, 1024, 2048)}
f = lambda x, g, u, d: (F.silu(x @ g.T) * (x @ u.T)) @ d.T
RT = {}; E_ = {}; truth = torch.zeros(len(hi), D, device=dev); skip = torch.zeros_like(truth); energy = torch.zeros(NE); skip2 = {p: torch.zeros_like(truth) for p in (.1,)}
for p in (.35, .5, .65, .75):
    i, w = route(rank < NE - k(p)); RT[p] = (i[hi].to(dev), W(w)[hi].to(dev)); E_[p] = torch.zeros_like(truth)
for e in range(NE):
    g, u, d = (exp(f'ffn_{q}_exps.weight', e) for q in ('gate', 'up', 'down')); Y = f(Xg[hg], g, u, d); we = ((tg[hg] == e) * wg[hg]).sum(1)[:, None]
    truth += we * Y; energy[e] = float(((we * Y) ** 2).sum())
    if rank[e] >= k(.3): skip += we * Y
    for p, (i, w) in RT.items(): E_[p] += ((i == e) * w).sum(1)[:, None] * Y
den = float((truth ** 2).sum())
if O is not None: rep['teacher_check'] = float(((truth - O[hi].to(dev)) ** 2).sum()) / den
rep['rel_error'] = {f'전문가 {int(p*100)}% 빼기': float(((E_[p] - truth) ** 2).sum()) / den for p in RT}; rep['rel_error']['상위 30% 밖 건너뛰기'] = float((skip ** 2).sum()) / den
grp = {'상위 10%': rank < k(.1), '10~30%': (rank >= k(.1)) & (rank < k(.3)), '30~100%': rank >= k(.3)}; rep['energy_over_total'] = {n: float(energy[m].sum()) / den for n, m in grp.items()}
print(json.dumps(rep, ensure_ascii=False, indent=1), f'{time.time()-t0:.0f}s', flush=True)
def ridge(A, Y, w, lam):
    Aw = A * w[:, None]; G = A.T @ Aw; G += torch.eye(len(G), device=dev) * (G.diagonal().mean() * lam + 1e-9); return torch.linalg.solve(G, Aw.T @ Y).T
pick = [int(order[int(r)]) for lo, hi_ in ((k(.1), k(.3)), (k(.3), NE - 10)) for r in np.linspace(lo, hi_ - 1, a.limit // 2)]; res = {}
if a.picks: pick = [int(q) for q in json.load(open(a.picks, encoding='utf-8'))['experts']]
for n, e in enumerate(pick):
    g, u, d = (exp(f'ffn_{q}_exps.weight', e) for q in ('gate', 'up', 'down')); we = ((tg == e) * wg).sum(1); w2 = we ** 2
    tri = (w2[:nva] > 0).nonzero().ravel(); vai = (w2[nva:ntr] > 0).nonzero().ravel() + nva; hoi = hg[w2[hg] > 0]
    if len(tri) < 8 or len(vai) < 4 or len(hoi) < 4: continue
    Y = {q: f(Xg[q_], g, u, d) for q, q_ in (('t', tri), ('v', vai), ('h', hoi))}; xt, yt, wt_ = Xg[tri], Y['t'], w2[tri] / w2[tri].mean()
    def sc(z, q, i): P_ = f(Xg[i], *z) if z is not None else 0 * Y[q]; return float((w2[i][:, None] * (P_ - Y[q]) ** 2).sum() / (w2[i][:, None] * Y[q] ** 2).sum())
    def shrink(z): # 검증 글로 크기만 맞춘다: 최악이라도 건너뛰기보다 나빠지지 않게
        P_ = f(Xg[vai], *z); al = float((w2[vai][:, None] * P_ * Y['v']).sum() / ((w2[vai][:, None] * P_ ** 2).sum() + 1e-12)); return (z[0], z[1], z[2] * max(0., min(1.2, al)))
    act = F.silu(xt @ g.T) * (xt @ u.T); imp = (act ** 2 * wt_[:, None]).mean(0) * (d ** 2).sum(0); out = {}
    for h in (129, 345, 690):
        j = imp.topk(h).indices; cut = (g[j], u[j], d[:, j]); out[f'{h} 자름'] = shrink(cut)
        out[f'{h} 재계산'] = shrink((g[j], u[j], ridge(act[:, j], yt, wt_, 1.)))
        for aug in (False, True):
            q = [z.clone().requires_grad_() for z in cut]; opt = torch.optim.Adam([{'params': [z], 'lr': 1e-2 * float(z.detach().std())} for z in q]); best = (sc(shrink(cut), 'v', vai), cut)
            for it in range(a.steps):
                b = torch.multinomial(wt_, 768, replacement=True); xb = xt[b]; yb = yt[b]
                if aug: # 원래 전문가는 어떤 입력에도 답을 주므로, 실제 입력들을 섞어 새 문제를 만든다
                    c_ = torch.randint(0, nva, (768,), device=dev); m_ = torch.rand(768, 1, device=dev) * .6; xb = xb * (1 - m_ ** 2).sqrt() + Xg[c_] * m_; yb = f(xb, g, u, d)
                l = ((f(xb, *q) - yb) ** 2).mean() / (yb ** 2).mean(); opt.zero_grad(); l.backward(); opt.step()
                if it % 50 == 49:
                    z = shrink(tuple(v.detach().clone() for v in q)); s_ = sc(z, 'v', vai)
                    if s_ < best[0]: best = (s_, z)
            out[f'{h} 학습' + ('+섞기' if aug else '')] = shrink(best[1])
    r = {m: round(sc(z, 'h', hoi), 3) for m, z in out.items()}; res[e] = {'rank': int(rank[e]), 'train': len(tri), **r}; print(n, e, res[e], f'{time.time()-t0:.0f}s', flush=True)
ms = [m for m in next(iter(res.values())) if m not in ('rank', 'train')]
rep['standin_error'] = {g_: {m: round(float(np.average([v[m] for v in q], weights=[v['train'] for v in q])), 3) for m in ms} for g_, q in (('10~30%', [v for v in res.values() if v['rank'] < k(.3)]), ('30~100%', [v for v in res.values() if v['rank'] >= k(.3)]))}
rep['experts'] = res; rep['seconds'] = time.time() - t0
print(json.dumps({q: rep[q] for q in ('standin_error', 'rel_error', 'energy_over_total', 'seconds')}, ensure_ascii=False, indent=1))
if a.out: json.dump(rep, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
