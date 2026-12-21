# 같은 바이트에서 down 을 몇 비트로 저장하는 게 나은가 (전문가 표본)
from build_layer import *
L = 11; M = Model(); Xn = np.concatenate([np.fromfile(f'{c}/ffn_norm-{L}.bin', np.float32).reshape(-1, D) for c in ('cap_big', 'cap_mix')]); X = torch.from_numpy(Xn).half().to(dev); del Xn
Y = Layer(M, L, X, 8192); order = Y.cnt.argsort(descending=True).tolist(); tot = {}; t1 = time.time(); n_ = 0; ks = [64, 128, 256, 512, 1024]
for e in order[4::29]:
    app(); g, u, d = (M.exp(L, q, e) for q in ('gate', 'up', 'down')); d = d.T; G = reg(Y.gram(e, Y.fit, g, u), .2); P = prune(G, d, ks); B = G @ d; n_ += 1
    def er(sel, S, W): i = (sel & (Y.nat[:, e] > 0)).nonzero().ravel(); f = phi(X[i].float(), g, u) * Y.nat[i, e][:, None]; return float(((f @ d - f[:, S] @ W) ** 2).sum()), float(((f @ d) ** 2).sum())
    for k, (S, W) in P.items():
        for b in (0, 2, 3, 4):
            Q = W if b == 0 else gptq(G[S][:, S], W, b)
            for nm, sel in (('배분', Y.al), ('평가', Y.test)): v, z = er(sel, S, Q); t = tot.setdefault((nm, k, b), [0, 0]); t[0] += v; t[1] += z
say('전문가', n_, '초/명', (time.time() - t1) / n_)
for nm in ('배분', '평가'):
    for k in ks: say(nm, '폭', k, {('원래' if b == 0 else f'{b}비트'): round(tot[nm, k, b][0] / tot[nm, k, b][1], 4) for b in (0, 2, 3, 4)}, '뉴런당 바이트', {b: int(2 * D * 2.0625 / 8 + D * (b + .25) / 8) for b in (2, 3, 4)})
