s = open('onelayer_full.py', encoding='utf-8').read()
head, rest = s.split("k = lambda p: int(round(NE * p))")
body = '''k = lambda p: int(round(NE * p))
# 1단계: 모든 전문가의 원래 출력으로 기준선(35%/50% 빼기, 건너뛰기)을 정확히 잰다. 2단계: 순위별로 고른 24명만 여러 방법으로 줄여 본다.
Xg = X.to(dev); tg, wg = top.to(dev), W(wt).to(dev); hg = hi.to(dev); ntr = int(N * .8); nva = int(ntr * .85); t0 = time.time()
xc = Xg[:nva]; C = (xc.T @ xc) / nva; ev = torch.linalg.eigvalsh(C.double()).flip(0); rep['input_energy_top'] = {q: float(ev[:q].sum() / ev.sum()) for q in (128, 256, 512, 1024, 2048)}
f = lambda x, g, u, d: (F.silu(x @ g.T) * (x @ u.T)) @ d.T
RT = {}; E_ = {}; truth = torch.zeros(len(hi), D, device=dev); skip = torch.zeros_like(truth); energy = torch.zeros(NE); skip2 = {p: torch.zeros_like(truth) for p in (.1,)}
for p in (.35, .5):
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
'''
head = head.replace("ap.add_argument('--limit', type=int, default=0)", "ap.add_argument('--limit', type=int, default=24)").replace("default=400", "default=600")
open('onelayer.py', 'w', encoding='utf-8', newline='\n').write(head + body)
