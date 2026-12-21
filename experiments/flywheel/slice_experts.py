# 전문가 덜어내기(12-05): imatrix 의 전문가별 호출 횟수로 층마다 많이 쓰인 전문가 M 명만 남긴 GGUF 를 만든다.
# 전문가 텐서(ffn_*_exps)는 마지막 축이 전문가라서 전문가 하나가 연속된 바이트 -> 양자화된 그대로 잘라 붙인다.
# 라우터(ffn_gate_inp, F32 [2048, E])도 같은 전문가만 남긴다.
# 사용: python slice_experts.py 입력1.gguf imatrix.gguf 출력1.gguf M [score=count|sum2]
import sys, struct
sys.path.insert(0, r'C:\Users\user\Desktop\Data\Project\PolyChrome\tools\llama.cpp-b12428\gguf-py')
import numpy as np
from gguf import GGUFReader, GGUFValueType

src, imat, dst, M = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
score_kind = sys.argv[5] if len(sys.argv) > 5 else 'count'
r = GGUFReader(src)
arch = bytes(r.fields['general.architecture'].parts[-1]).decode()
E = int(r.fields[arch + '.expert_count'].parts[-1][0])
used = int(r.fields[arch + '.expert_used_count'].parts[-1][0])
assert used <= M <= E  # M == E 이면 빼지 않고 순서만 바꾼다(SLICE_ORDER=hot)

# ---- 층별 점수: imatrix 여러 개 가능 "a.gguf:1,b.gguf:0.5" -> 파일마다 층 안에서 합이 1이 되게 나눈 뒤 가중합(분야 균형)
IMS = []
for spec in imat.split(','):
    fn, w = (spec.rsplit(':', 1) + ['1'])[:2] if spec.count(':') > 1 or not spec[1:2] == ':' else (spec, '1')
    im = GGUFReader(fn); IMS.append(({t.name: t for t in im.tensors}, float(w)))
def one_score(it, l):
    for part in ('ffn_down_exps', 'ffn_gate_exps', 'ffn_up_exps'):
        nm = f'blk.{l}.{part}.weight'
        if nm + '.counts' in it:
            if score_kind == 'count':
                return np.array(it[nm + '.counts'].data, dtype=np.float64).reshape(-1)[:E]
            return np.array(it[nm + '.in_sum2'].data, dtype=np.float64).reshape(E, -1).sum(1)
    return None
def layer_score(l):
    tot = None
    for it, w in IMS:
        s = one_score(it, l)
        if s is None: continue
        s = s / max(s.sum(), 1e-12) * w
        tot = s if tot is None else tot + s
    return tot

# 슈퍼 전문가 보호: 토큰당 평균 활성(in_sum2 / counts, down_exps 입력)이 전체 상위 GUARD 비율이면 무조건 남긴다(12-02: 37~39층에 몰림, 빼면 크게 망가짐).
import os
GUARD = float(os.environ.get('SLICE_GUARD', '0'))
def mean_act(l):
    it = IMS[0][0]; nm = f'blk.{l}.ffn_down_exps.weight'
    if nm + '.counts' not in it: return None
    c = np.array(it[nm + '.counts'].data, dtype=np.float64).reshape(-1)[:E]
    s2 = np.array(it[nm + '.in_sum2'].data, dtype=np.float64).reshape(E, -1).sum(1)
    return s2 / np.maximum(c, 1)
layers = sorted({int(t.name.split('.')[1]) for t in r.tensors if t.name.startswith('blk.') and '_exps' in t.name})
SUPER = {}
if GUARD > 0:
    allv = []
    for l in layers:
        v = mean_act(l)
        if v is not None: allv += [(x, l, e) for e, x in enumerate(v)]
    allv.sort(reverse=True)
    for x, l, e in allv[:max(1, int(len(allv) * GUARD))]: SUPER.setdefault(l, []).append(e)
    print('super experts', sum(len(v) for v in SUPER.values()), {l: len(v) for l, v in sorted(SUPER.items())})
keep = {}
for l in layers:
    s = layer_score(l)
    if s is None:
        # imatrix 에 없는 층(MTP 층 등): 라우터 행 크기를 대신 점수로
        g = [t for t in r.tensors if t.name == f'blk.{l}.ffn_gate_inp.weight'][0]
        s = np.linalg.norm(np.asarray(g.data, dtype=np.float32).reshape(E, -1), axis=1)
        print('no imatrix for layer', l, '- router row norm used')
    order = list(np.argsort(-s, kind='stable'))
    if GUARD > 0 and l in SUPER:
        must = [e for e in SUPER[l]]
        rest = [e for e in order if e not in must]
        order = must + rest
    k = np.array(order[:M]) if os.environ.get('SLICE_ORDER') == 'hot' else np.sort(np.array(order[:M]))  # hot: 자주 쓰는 전문가를 앞에
    if GUARD > 0 and l in SUPER: print(f'layer {l}: guarded {sorted(SUPER[l])}, would-drop {[e for e in SUPER[l] if e not in np.argsort(-s, kind="stable")[:M]]}')
    tot = s.sum(); kept = s[k].sum()
    keep[l] = k
    print(f'layer {l}: kept share {kept / max(tot, 1e-9):.4f}, zero-count experts {(s == 0).sum()}')

def raw(field):
    return b''.join(bytes(p.tobytes()) for p in field.parts)

def gstr(s):
    b = s.encode(); return struct.pack('<Q', len(b)) + b

align = int(r.fields['general.alignment'].parts[-1][0]) if 'general.alignment' in r.fields else 32
out = bytearray(b'GGUF')
for k in ('GGUF.version', 'GGUF.tensor_count', 'GGUF.kv_count'):
    out += raw(r.fields[k])
for k, f in r.fields.items():
    if k.startswith('GGUF.'):
        continue
    if k == arch + '.expert_count':
        out += gstr(k) + struct.pack('<I', int(f.types[0])) + struct.pack('<I', M)
    else:
        out += raw(f)

# 새 텐서 정보(이름, 차원, 종류, 오프셋)
plan = []  # (tensor, new_shape, new_bytes, sel or None)
for t in r.tensors:
    shape = [int(x) for x in t.shape]
    sel = None
    if t.name.startswith('blk.') and ('_exps.weight' in t.name or t.name.endswith('ffn_gate_inp.weight')):
        l = int(t.name.split('.')[1]); sel = keep[l]
        assert shape[-1] == E, (t.name, shape)
        shape = shape[:-1] + [M]
    nb = t.n_bytes if sel is None else t.n_bytes // E * M
    plan.append((t, shape, nb, sel))
off = 0
for t, shape, nb, sel in plan:
    out += gstr(t.name) + struct.pack('<I', len(shape)) + b''.join(struct.pack('<Q', d) for d in shape)
    out += struct.pack('<I', int(t.tensor_type)) + struct.pack('<Q', off)
    off += nb + ((-nb) % align)
out += b'\0' * ((-len(out)) % align)

with open(dst, 'wb') as w:
    w.write(out)
    for t, shape, nb, sel in plan:
        buf = np.asarray(t.data).view(np.uint8).reshape(-1)
        if sel is None:
            w.write(buf.tobytes())
        else:
            per = t.n_bytes // E
            ex = buf.reshape(E, per)
            w.write(ex[sel].tobytes())
        w.write(b'\0' * ((-nb) % align))
print('done', dst, 'experts', E, '->', M)
