# 층을 잘라낸 GGUF 의 층별 배열을 block_count 길이로 줄여 머리(메타데이터)를 새로 쓴다. 텐서 데이터는 그대로 복사.
# llama.cpp 는 배열 길이 == block_count 를 요구한다(expected 37, got 41).
# 사용: python rewrite_prune_meta.py 입력.gguf 출력.gguf 20,21,22,23   (이미 fix_prune_meta 로 앞당긴 파일은 마지막 인자 'truncate')
import sys, struct, shutil
sys.path.insert(0, r'C:\Users\user\Desktop\Data\Project\PolyChrome\tools\llama.cpp-b12428\gguf-py')
from gguf import GGUFReader, GGUFValueType

src, dst, how = sys.argv[1], sys.argv[2], sys.argv[3]
r = GGUFReader(src)
n = int(r.fields['qwen4exp.block_count'].parts[-1][0])
ARR = ('qwen4exp.attention.recurrent_layers', 'qwen4exp.attention.compress_ratios')
fmt = {GGUFValueType.BOOL: '<?', GGUFValueType.INT32: '<i', GGUFValueType.UINT32: '<I'}

def raw(field):
    return b''.join(bytes(p.tobytes()) for p in field.parts)

out = bytearray(b'GGUF')
for k in ('GGUF.version', 'GGUF.tensor_count', 'GGUF.kv_count'):
    out += raw(r.fields[k])
align = 32
for k, f in r.fields.items():
    if k.startswith('GGUF.'):
        continue
    if k == 'general.alignment':
        align = int(f.parts[-1][0])
    if k in ARR:
        vals = [f.parts[i][0].item() for i in f.data]
        if how == 'truncate':
            new = vals[:n]
        else:
            pr = {int(x) for x in how.split(',')}
            new = [v for j, v in enumerate(vals) if j not in pr]
        assert len(new) == n, (k, len(new), n)
        it = f.types[1]
        kb = k.encode()
        out += struct.pack('<Q', len(kb)) + kb + struct.pack('<I', int(GGUFValueType.ARRAY)) + struct.pack('<I', int(it)) + struct.pack('<Q', len(new))
        out += b''.join(struct.pack(fmt[it], v) for v in new)
        print(k, len(vals), '->', new)
    else:
        out += raw(f)
for t in r.tensors:
    out += raw(t.field)
pad = (-len(out)) % align
out += b'\0' * pad
with open(dst, 'wb') as w, open(src, 'rb') as s:
    w.write(out)
    s.seek(r.data_offset)
    shutil.copyfileobj(s, w, 64 * 1024 * 1024)
print('header', len(out), 'data_offset_old', r.data_offset, 'done', dst)
