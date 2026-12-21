# 모든 층을 줄여 실행용 파일 하나로 만든다. python make_slim.py curves 4,14,24,34,44  |  build <lambda> <out.gguf> [layers]
import sys, shutil; mode = sys.argv[1]
from build_layer import *
CAPD = os.environ.get('CAPS', 'caps'); HOLD = 8192; LAM = float(os.environ.get('RIDGE', .2))
def alloc_err(Y, e, g, u, d, P, sel):
    i = (sel & (Y.nat[:, e] > 0)).nonzero().ravel(); f = phi(Y.X[i].float(), g, u) * Y.nat[i, e][:, None]; y = f @ d; return i, y, [float((y ** 2).sum())] + [float(((y - f[:, P[k][0]] @ P[k][1]) ** 2).sum()) for k in K[1:-1]] + [0.]
def scan(M, L, keep):
    X = torch.from_numpy(np.fromfile(f'{CAPD}/ffn_norm-{L}.f16', np.float16).reshape(-1, D)).to(dev); Y = Layer(M, L, X, HOLD); NE = Y.NE; A = np.zeros((NE, len(K))); store = {}; ya = torch.zeros(int(Y.al.sum()), D, device=dev); pos = torch.cumsum(Y.al, 0) - 1
    with ThreadPoolExecutor(5) as ex:
        fut = [ex.submit(expert3, M, L, e) for e in range(10)]
        for e in range(NE):
            app() if e % 16 == 0 else None; g, u, d = [z.to(dev) for z in fut[e].result()]; fut[e] = None
            if e + 10 < NE: fut.append(ex.submit(expert3, M, L, e + 10))
            d = d.T; Gf = Y.gram(e, Y.fit, g, u); P = prune(reg(Gf, LAM), d, K); i, y, A[e] = alloc_err(Y, e, g, u, d, P, Y.al); ya.index_add_(0, pos[i], y)
            if keep: store[e] = ((Gf + Y.gram(e, Y.al, g, u)).cpu(), {k: v[0].cpu() for k, v in P.items()})
    return Y, A / float((ya ** 2).sum()), store
def cost(M, L): b = M.bytes_(L); n = (b[0] + b[1]) / 2048 + 1728; return np.array([0 if k == 0 else sum(b) if k == 2048 else k * n for k in K], float)
if mode == 'curves':
    M = Model(); r = {}
    for L in list(map(int, sys.argv[2].split(','))): Y, A, _ = scan(M, L, False); r[L] = {'A': A.tolist(), 'c': cost(M, L).tolist(), 'cnt': Y.cnt.tolist()}; say('층', L, '폭별 합 오차', dict(zip(K, A.sum(0).round(3).tolist())))
    json.dump(r, open('slim_curves.json', 'w'))
    for gb in (22., 26., 30., 34.):
        lo, hi = 0., 1e-3; As = [(np.array(v['A']), np.array(v['c'])) for v in r.values()]; f = lambda m: sum(c[(A + m * c).argmin(1)].sum() for A, c in As)
        for _ in range(80): m = (lo + hi) / 2; lo, hi = (m, hi) if f(m) > gb * 1e9 / 42 * len(As) else (lo, m)
        say('전문가 용량', gb, 'lambda', hi, '층별 오차', {L: round(float(a[np.arange(288), (a + hi * c).argmin(1)].sum()), 4) for L, (a, c) in zip(r, As)}, '층별 GB', [round(c[(a + hi * c).argmin(1)].sum() / 1e9, 3) for a, c in As])
def hedge(A, h=float(os.environ.get('HEDGE', .25))): # 학습 글에 드물게 나온 전문가도 평균적인 쓰임을 일부 가정해 너무 얇게 깎지 않는다
    z = A[:, :1]; ok = z[:, 0] > np.median(z) * .02; sh = np.where(z > 0, A / np.maximum(z, 1e-12), 0); sh[~ok] = sh[ok].mean(0); r = (1 - h) * A + h * z.mean() * sh; r[:, 0] = 1e9; return r
if mode == 'build':
    from gguf import GGUFWriter, GGMLQuantizationType as QT
    import gc
    lam, out = float(sys.argv[2]), sys.argv[3]; M = Model(); LS = list(range(3, 45)) if len(sys.argv) < 5 else [int(x) for x in sys.argv[4].split(',')]; s1 = GGUFReader(f'{R}/models/glm53/GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf')
    base = [t for t in list(s1.tensors) + list(M.t.values()) if '_exps.' not in t.name]; pad = lambda n: (n + 31) // 32 * 32
    def header(sizes):
        w = GGUFWriter(out + '.head', 'glm5-next'); from gguf import GGUFValueType as V
        for k, f in s1.fields.items():
            if k.startswith('GGUF.') or k.startswith('split.') or k == 'general.architecture': continue
            w.add_key_value(k, f.contents(), f.types[0], f.types[1] if len(f.types) > 1 and f.types[0] == V.ARRAY else None)
        for t in base: w.add_tensor_info(t.name, list(t.data.shape), t.data.dtype, t.n_bytes, raw_dtype=t.tensor_type)
        for L, n in zip(LS, sizes): w.add_tensor_info(f'blk.{L}.ffn_slim.weight', [n], np.dtype(np.int8), n, raw_dtype=QT.I8)
        w.write_header_to_file(); w.write_kv_data_to_file(); w.write_ti_data_to_file(); w.close(); b = open(out + '.head', 'rb').read(); os.remove(out + '.head'); return b + b'\0' * (pad(len(b)) - len(b))
    prev = json.load(open('size_profile.json')); tgt = float(os.environ.get('TARGET', 29.6e9)); 
    h0 = header([32] * len(LS)); fo = open(out, 'wb'); fo.write(h0)
    for t in base: b = np.ascontiguousarray(t.data).tobytes(); fo.write(b + b'\0' * (pad(len(b)) - len(b)))
    say('전문가 제외', fo.tell() / 1e9, 'GB'); sizes, rep, norm = [], {}, []
    for L in LS:
        Y, A, store = scan(M, L, True); c = cost(M, L); Ah = hedge(A); left = sum(prev[str(l)] for l in LS if l >= L) * 1e9; goal = tgt - fo.tell(); done_ = sum(norm); ratio = (done_ / max(1, sum(prev[str(l)] for l in LS if l < L) * 1e9) if done_ else 1.) if L > LS[0] + 2 else 1.
        lam_ = lam if L <= LS[0] + 2 or not os.environ.get('TARGET') else lam * (left * ratio / goal) ** 1.1; j = (Ah + lam_ * c).argmin(1); NE = Y.NE; gt, dt = M.t[f'blk.{L}.ffn_gate_exps.weight'], M.t[f'blk.{L}.ffn_down_exps.weight']; assert gt.tensor_type == M.t[f'blk.{L}.ffn_up_exps.weight'].tensor_type
        kk = {e: K[j[e]] for e in range(NE)}; E_ = {}; Rs = torch.zeros(int(Y.test.sum()), D, device=dev); Yt = torch.zeros_like(Rs); ti = Y.ntr
        for k in sorted(set(kk.values()), reverse=True):
            es = [e for e in range(NE) if kk[e] == k]; nb = max(1, min(16, int(14000 // max(k, 1)))) if k < 2048 else 1
            for a in range(0, len(es), nb):
                ch = es[a:a + nb]; ws = [[z.to(dev) for z in expert3(M, L, e)] for e in ch]; q = None
                if 0 < k < 2048:
                    Gs, Ws, Ss = [], [], []
                    for e, (g, u, d) in zip(ch, ws): G = reg(store[e][0].to(dev), LAM); S = store[e][1][k].to(dev); g_ = G[S][:, S]; Ws.append(inv(g_) @ (G[S] @ d.T)); Gs.append(g_); Ss.append(S)
                    q = gptq3(torch.stack(Gs), torch.stack(Ws)); del Gs, Ws
                for n, (e, (g, u, d)) in enumerate(zip(ch, ws)):
                    i = (Y.nat[ti:, e] > 0).nonzero().ravel(); f = phi(Y.X[ti + i].float(), g, u) * Y.nat[ti + i, e][:, None]; y = f @ d.T; Yt.index_add_(0, i, y)
                    if k == 0: Rs.index_add_(0, i, y); E_[e] = (0, 0, b'', b'', b'')
                    elif k == 2048: E_[e] = (2048, 1, gt.data[e].tobytes(), M.t[f'blk.{L}.ffn_up_exps.weight'].data[e].tobytes(), dt.data[e].tobytes())
                    else: S = Ss[n]; Rs.index_add_(0, i, y - f[:, S] @ q[3][n]); sn = S.cpu().numpy(); E_[e] = (k, 0, gt.data[e][sn].tobytes(), M.t[f'blk.{L}.ffn_up_exps.weight'].data[e][sn].tobytes(), pack(q[0][n], q[1][n], q[2][n]).tobytes())
                    store[e] = None if k else store[e]
        al = lambda n: (n + 63) // 64 * 64; hs = 16 + 32 * NE; at = al(hs + 64); hd = struct.pack('<4i', int(gt.tensor_type), int(dt.tensor_type), NE, D); body = []
        # 텐서 시작은 32바이트 정렬까지만 보장되므로 덩어리 안 간격은 64 로 맞추되 비정렬 읽기를 쓴다
        for e in range(NE):
            k, kd, *bs = E_[e]; of = []
            for b in bs: of.append(at); body.append(b + b'\0' * (al(len(b)) - len(b))); at += al(len(b))
            hd += struct.pack('<2i3q', k, kd, *of)
        blob = hd + b'\0' * (al(hs + 64) - hs) + b''.join(body); assert len(blob) == at; fo.write(blob + b'\0' * (pad(at) - at)); fo.flush(); sizes.append(at); norm.append(at * (lam_ / lam) ** .9)
        rep[L] = {'est': float(A[np.arange(NE), j].sum()), 'test': float((Rs ** 2).sum() / (Yt ** 2).sum()), 'GB': at / 1e9, 'K': np.bincount(j, minlength=len(K)).tolist(), 'A': A.tolist(), 'c': c.tolist()}; say('층', L, '추정', round(rep[L]['est'], 4), '실측', round(rep[L]['test'], 4), 'lam', f'{lam_:.2e}', 'GB', round(at / 1e9, 3), '누적', round(fo.tell() / 1e9, 2), rep[L]['K']); json.dump(rep, open(out + '.json', 'w'))
        del Y, store, E_, body, blob, Rs, Yt; gc.collect(); torch.cuda.empty_cache()
        done = [l for l in LS if l <= L and os.path.exists(f'{CAPD}/ffn_norm-{l}.f16')]
        if os.environ.get('CONSUME') and done and shutil.disk_usage('.').free < 3.5e9: os.remove(f'{CAPD}/ffn_norm-{done[0]}.f16'); say('디스크 부족: 다 쓴 임시 입력 삭제', done[0])
    h = header(sizes); assert len(h) == len(h0); fo.seek(0); fo.write(h); fo.close(); say('완성', os.path.getsize(out) / 1e9, 'GB')
