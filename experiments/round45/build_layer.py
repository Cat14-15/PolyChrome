# 한 층을 정한 용량으로 줄인다(빠른 판). 원본 gate/up 행 고르기 + down 다시 계산 + 오차를 되돌려 가며 down 을 n비트로 저장(GPTQ 방식).
import sys, os, json, time, argparse, socket
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np, torch, torch.nn.functional as F
from gguf import GGUFReader, quants
D, dev = 4096, os.environ.get('DEV', 'cuda'); K = [0, 32, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048]; BL = 32
t0 = time.time(); say = lambda *x: print(*x, f'| {time.time()-t0:.0f}s', flush=True)
def app():
    s = socket.socket(); s.settimeout(.2); r = s.connect_ex(('127.0.0.1', 18990)); s.close()
    if r == 0: say('YIELD: app model running'); sys.exit(3)
class Model:
    def __init__(s):
        s.t = {}; s.r = [GGUFReader(f'{R}/models/glm53/GLM-5.3-Flash-UD-IQ1_S-0000{i}-of-00003.gguf') for i in (2, 3)]
        for r in s.r:
            for t in r.tensors: s.t[t.name] = t
    def dq(s, n, e=None): t = s.t[n]; x = t.data if e is None else t.data[e]; return torch.from_numpy(quants.dequantize(np.ascontiguousarray(x), t.tensor_type).astype(np.float32).copy()).to(dev)
    def exp(s, L, q, e): return s.dq(f'blk.{L}.ffn_{q}_exps.weight', e)
    def bytes_(s, L): t = [s.t[f'blk.{L}.ffn_{q}_exps.weight'] for q in ('gate', 'up', 'down')]; return [x.n_bytes / x.data.shape[0] for x in t] # 전문가 1명
phi = lambda x, g, u: F.silu(x @ g.T) * (x @ u.T)
class Layer:
    def __init__(s, M, L, X, hold, near=1., bias='exp_probs_b.bias'):
        s.M, s.L, s.X = M, L, X; N = s.N = len(X); s.ntr = N - hold; rw = M.dq(f'blk.{L}.ffn_gate_inp.weight'); nb = [n for n in M.t if n.startswith(f'blk.{L}.exp_probs_b')][0]; rb = M.dq(nb).ravel()
        P = torch.cat([torch.sigmoid(X[i:i + 8192].float() @ rw.T) for i in range(0, N, 8192)]); NE = s.NE = P.shape[1]; r = torch.cat([(P[i:i + 8192] + rb).topk(24, 1).indices for i in range(0, N, 8192)]); t8 = r[:, :8]; p8 = P.gather(1, t8); s8 = p8.sum(1, keepdim=True); s.top, s.w = t8, 2.5 * p8 / s8
        s.nat = torch.zeros(N, NE, device=dev).scatter_(1, t8, s.w); s.all = s.nat.clone().scatter_(1, r[:, 8:], near * 2.5 * P.gather(1, r[:, 8:]) / s8); ix = torch.arange(N, device=dev); s.test = ix >= s.ntr; s.al = ((ix // 256) % 8 == 5) & ~s.test; s.fit = ~s.al & ~s.test; s.cnt = (s.nat[:s.ntr] > 0).sum(0)
    def gram(s, e, sel, g, u, W=None):
        w = (s.all if W is None else W)[:, e] * sel; i = w.nonzero().ravel(); G = torch.zeros(len(g), len(g), device=dev)
        for a in range(0, len(i), 8192): j = i[a:a + 8192]; f = phi(s.X[j].float(), g, u) * w[j][:, None]; G.addmm_(f.T, f)
        return G
def reg(G, lam): return G + torch.diag(lam * G.diag().mean() + lam * G.diag() + 1e-12)
def inv(A):
    c, bad = torch.linalg.cholesky_ex(A)
    if bad: c = torch.linalg.cholesky(A.double() + torch.eye(len(A), device=dev, dtype=torch.double) * A.diag().mean() * 1e-4).float()
    return torch.cholesky_inverse(c)
def prune(G, W0, ks, start=None, rate=.8): # 폭별 남길 뉴런
    S = torch.arange(len(G), device=dev) if start is None else start; B = G @ W0; out = {}
    for k in sorted([k for k in ks if 0 < k < len(G)], reverse=True):
        while True:
            Gi = inv(G[S][:, S]); w = Gi @ B[S]
            if len(S) == k: out[k] = (S, w); break
            S = S[((w ** 2).sum(1) / Gi.diag()).topk(max(k, int(len(S) * rate))).indices.sort().values]
    return out
def qrow(w, bits): # 32칸마다 배율 하나(배율은 8비트 저장 가정), 좌우 대칭 격자에서 배율 탐색
    n = 2 ** (bits - 1); x = w.view(*w.shape[:-1], -1, BL); m = x.abs().amax(-1, keepdim=True).clamp_min(1e-12); best = None
    for c in ((.55, .65, .75, .85, .95, 1.) if bits < 4 else (.8, .9, 1.)) :
        s = m * c / (n - .5); q = ((x / s - .5).round().clamp(-n, n - 1) + .5); q = q * s; er = ((q - x) ** 2).sum(-1, keepdim=True)
        if best is None: best = [er, q]
        else: b = er < best[0]; best = [torch.where(b, er, best[0]), torch.where(b, q, best[1])]
    return best[1].view_as(w)
def gptq(G, W, bits): # 뉴런 하나씩 저장하고 남은 뉴런으로 오차를 되돌린다. 중요한 뉴런부터.
    p = G.diag().argsort(descending=True); G = G[p][:, p]; W = W[p].clone(); Gi = inv(G); U = torch.linalg.cholesky(Gi.flip(0, 1).double()).flip(0, 1).float() if False else None
    H = torch.linalg.cholesky(Gi.double(), upper=True).float(); Q = torch.empty_like(W); n = len(W); B = 64
    for a in range(0, n, B):
        b = min(n, a + B); E = torch.empty(b - a, W.shape[1], device=dev)
        for i in range(a, b):
            Q[i] = qrow(W[i], bits); e = (W[i] - Q[i]) / H[i, i]; W[i + 1:b] -= H[i, i + 1:b, None] * e; E[i - a] = e
        W[b:] -= H[a:b, b:].T @ E
    r = torch.empty_like(Q); r[p] = Q; return r
def allot(A, c, budget):
    lo, hi = 0., 1e-9
    while c[np.arange(len(A)), (A + hi * c).argmin(1)].sum() > budget: hi *= 4
    for _ in range(80):
        m = (lo + hi) / 2; j = (A + m * c).argmin(1)
        if c[np.arange(len(A)), j].sum() > budget: lo = m
        else: hi = m
    return (A + hi * c).argmin(1)
# ---- 빠른 판: C 로 풀기, 여러 명 묶어 저장, 덩어리 쓰기 ----
import ctypes, struct
from concurrent.futures import ThreadPoolExecutor
os.add_dll_directory(f'{R}/runtime'); GB = ctypes.CDLL(f'{R}/runtime/ggml-base.dll'); FN = {'IQ1_S': 'iq1_s', 'IQ2_XXS': 'iq2_xxs', 'IQ3_XXS': 'iq3_xxs', 'IQ4_XS': 'iq4_xs', 'Q3_K': 'q3_K', 'Q2_K': 'q2_K'}
def cdq(t, e):
    a = np.ascontiguousarray(t.data[e]); o = np.empty((a.shape[0], int(t.shape[0])), np.float32); f = getattr(GB, 'dequantize_row_' + FN[t.tensor_type.name]); f.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int64]; f.restype = None; f(a.ctypes.data, o.ctypes.data, o.size); return o
def expert3(M, L, e): return [torch.from_numpy(cdq(M.t[f'blk.{L}.ffn_{q}_exps.weight'], e)) for q in ('gate', 'up', 'down')]
def phi(x, g, u): a = (x @ g.T).clamp_max(10.); return F.silu(a) * (x @ u.T).clamp(-10., 10.)
pass
def q3(w): # (...,4096) -> 줄배율, 칸배율 u8, 코드 0~7, 되돌린 값
    x = w.view(*w.shape[:-1], 128, 32); m = x.abs().amax(-1); R_ = (m.amax(-1) / 3.).clamp_min(1e-20); be = bs = None
    for c in (.5, .6, .7, .78, .86, .94, 1.02):
        s8 = (m * c / 3.5 / R_[..., None] * 255).round().clamp(1, 255); s = s8 * R_[..., None] / 255; q = ((x / s[..., None]).floor() + .5).clamp(-3.5, 3.5) * s[..., None]; er = ((q - x) ** 2).sum(-1)
        if be is None: be, bs = er, s8
        else: b = er < be; be = torch.where(b, er, be); bs = torch.where(b, s8, bs)
    s = (bs * R_[..., None] / 255)[..., None]; code = ((x / s).floor() + 4).clamp(0, 7); return R_, bs.to(torch.uint8), code.to(torch.uint8).view_as(w), ((code - 3.5) * s).view_as(w)
def gptq3(G, W): # (n,k,k),(n,k,4096) 여러 명 한꺼번에
    n, k = W.shape[:2]; p = G.diagonal(dim1=1, dim2=2).argsort(1, descending=True); ix = p[:, :, None].expand(-1, -1, k); G = G.gather(1, ix).gather(2, p[:, None, :].expand(-1, k, -1)); W = W.gather(1, p[:, :, None].expand(-1, -1, D)).clone()
    Gi = torch.stack([inv(x) for x in G]); H = torch.linalg.cholesky(Gi.double() + torch.eye(k, device=dev, dtype=torch.double) * Gi.diagonal(dim1=1, dim2=2).mean(1).double()[:, None, None] * 1e-6, upper=True).float(); B = 32
    out = [torch.empty(n, k, device=dev), torch.empty(n, k, 128, dtype=torch.uint8, device=dev), torch.empty(n, k, D, dtype=torch.uint8, device=dev), torch.empty_like(W)]
    for a in range(0, k, B):
        b = min(k, a + B); E = torch.empty(n, b - a, D, device=dev)
        for i in range(a, b):
            r = q3(W[:, i]); e = (W[:, i] - r[3]) / H[:, i, i, None]; E[:, i - a] = e
            for o, z in zip(out, r): o[:, i] = z
            if i + 1 < b: W[:, i + 1:b] -= H[:, i, i + 1:b, None] * e[:, None]
        if b < k: W[:, b:] -= H[:, a:b, b:].transpose(1, 2) @ E
    iv = p.argsort(1); return [o.gather(1, iv.view(n, k, *[1] * (o.dim() - 2)).expand_as(o)) for o in out]
def pack(R_, s8, code): # 1728바이트 줄
    k = len(R_); a = np.zeros((k, 1728), np.uint8); a[:, :4] = R_.cpu().numpy().astype('<f4').view(np.uint8).reshape(k, 4); a[:, 4:132] = s8.cpu().numpy(); c = code.cpu().numpy().reshape(k, 64, 64); pl = np.stack([np.packbits((c >> b) & 1, axis=2, bitorder='little') for b in range(3)], 2); a[:, 192:1728] = pl.reshape(k, 1536); return a
