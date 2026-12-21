# GLM 전문가들이 공통 방향을 얼마나 공유하는지 잰다(받는 중인 .part 도 읽기만 한다). 무작위 행렬을 같은 방법으로 재서 비교한다.
import sys, os, struct, glob
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'); sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np
from gguf import GGMLQuantizationType as Q, quants
f = glob.glob(os.path.join(R, 'models', 'glm53', '*00002-of-00003.gguf*'))[0]; fh = open(f, 'rb'); have = os.path.getsize(f)
rd = lambda fmt: struct.unpack('<' + fmt, fh.read(struct.calcsize('<' + fmt)))
S = lambda: fh.read(rd('Q')[0]).decode()
assert fh.read(4) == b'GGUF'; _, nt, nk = rd('IQQ'); SZ = {0:1,1:1,2:2,3:2,4:4,5:4,6:4,7:1,10:8,11:8,12:8}
def val(t):
    if t == 8: return S()
    if t == 9: et, n = rd('IQ'); return [val(et) for _ in range(n)]
    return fh.read(SZ[t])
for _ in range(nk): S(); val(rd('I')[0])
T = {}
for _ in range(nt):
    n = S(); d = rd('I')[0]; ne = rd('Q' * d); ty, off = rd('IQ'); T[n] = (ne, Q(ty), off)
base = (fh.tell() + 31) // 32 * 32
def expert(name, e):
    (a, b, E), q, off = T[name]; bs, ts = __import__('gguf').GGML_QUANT_SIZES[q]; rb = a // bs * ts; n = rb * b
    if base + off + n * (e + 1) > have: return None
    fh.seek(base + off + n * e); return quants.dequantize(np.frombuffer(fh.read(n), np.uint8).reshape(b, rb), q).astype(np.float32)
def spec(Ws): # 공유 입력 방향: 상위 k 방향이 전체 에너지에서 차지하는 비율
    C = sum(W.T @ W / (W ** 2).sum() for W in Ws); w = np.linalg.eigvalsh(C)[::-1]; return np.cumsum(w) / w.sum()
rng = np.random.default_rng(0); ls = sorted({int(n.split('.')[1]) for n in T if 'ffn_up_exps' in n}); print('layers in shard', ls[0], '-', ls[-1], 'have GB', round(have / 1e9, 1))
ok = [l for l in ls if expert(f'blk.{l}.ffn_up_exps.weight', 287) is not None and expert(f'blk.{l}.ffn_gate_exps.weight', 287) is not None]
ids = rng.choice(288, 48, replace=False); ks = (512, 1024, 2048, 3072)
for l in [ok[0], ok[len(ok) // 2], ok[-1]]:
    for part in ('up', 'gate'):
        nm = f'blk.{l}.ffn_{part}_exps.weight'; Ws = [expert(nm, e) for e in ids]; c = spec(Ws)
        s = np.linalg.svd(Ws[0], compute_uv=False) ** 2; s = np.cumsum(s) / s.sum()
        m = np.mean(Ws, 0); shared_mean = (m ** 2).sum() * len(Ws) / sum((W ** 2).sum() for W in Ws)
        print(f'L{l} {part} {T[nm][1].name}: shared dirs', ' '.join(f'{k}:{c[k-1]*100:.0f}%' for k in ks), f'| own rank 64:{s[63]*100:.0f}% 256:{s[255]*100:.0f}% 1024:{s[1023]*100:.0f}% | plain mean {shared_mean*100:.1f}%', flush=True)
Ws = [rng.standard_normal((2048, 4096), dtype=np.float32) for _ in ids]; c = spec(Ws); s = np.linalg.svd(Ws[0], compute_uv=False) ** 2; s = np.cumsum(s) / s.sum()
print('RANDOM: shared dirs', ' '.join(f'{k}:{c[k-1]*100:.0f}%' for k in ks), f'| own rank 64:{s[63]*100:.0f}% 256:{s[255]*100:.0f}% 1024:{s[1023]*100:.0f}% | plain mean {100/len(ids):.1f}%')
