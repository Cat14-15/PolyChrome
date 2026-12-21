# 층을 잘라낸 GGUF 의 층별 배열(recurrent_layers, compress_ratios)을 제자리에서 고친다.
# llama-quantize --prune-layers 는 block_count 만 줄이고 배열은 41칸 그대로 둔다 -> 맨 끝(MTP) 층 종류가 틀어진다.
# 사용: python fix_prune_meta.py 파일 20,21,22,23
import sys
sys.path.insert(0, r'C:\Users\user\Desktop\Data\Project\PolyChrome\tools\llama.cpp-b12428\gguf-py')
from gguf import GGUFReader

path, pruned = sys.argv[1], [int(x) for x in sys.argv[2].split(',')]
r = GGUFReader(path, 'r+')
for key in ('qwen4exp.attention.recurrent_layers', 'qwen4exp.attention.compress_ratios'):
    f = r.fields[key]
    old = [f.parts[i][0].item() for i in f.data]
    new = [v for k, v in enumerate(old) if k not in pruned]
    new += [new[-1]] * (len(old) - len(new))  # 길이는 그대로(제자리 편집), 남는 칸은 마지막 값으로 채움
    for i, v in zip(f.data, new):
        f.parts[i][0] = v
    print(key, old, '->', new)
r.data.flush()
bc = r.fields['qwen4exp.block_count']; print('block_count', bc.parts[bc.data[0]][0])
