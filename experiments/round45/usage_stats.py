# 전문가 사용 쏠림: 상위 몇 % 가 호출의 몇 % 를 차지하나
import sys, os; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np; from gguf import GGUFReader
def load(p): return {int(t.name.split('.')[1]): np.array(t.data).ravel().astype(float) for t in GGUFReader(p).tensors if t.name.endswith('ffn_down_exps.weight.counts')}
C = load(sys.argv[1]); ks = sorted(C); print('layers', len(ks), 'tokens', C[ks[0]].sum() / 8)
sh = lambda c, p: np.sort(c)[::-1][:round(len(c) * p)].sum() / c.sum()
for p in (.1, .15, .3, .5, .65): v = [sh(C[k], p) for k in ks]; print(f'top {p:.0%}: mean {np.mean(v):.1%} min {min(v):.1%} max {max(v):.1%}')
print('never used per layer', np.mean([(C[k] == 0).sum() for k in ks]).round(1)); print('layer 11:', {p: round(float(sh(C[11], p)), 3) for p in (.1, .3, .65)})
