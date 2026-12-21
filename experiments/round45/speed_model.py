# 속도 추정(실측 아님). 전문가 사용 분포는 우리 Qwen4 에이전트 imatrix 를 그대로 가정한다. skip = 메모리에 없는 전문가 중 SSD 에서 읽지 않고 건너뛰는 비율.
import sys, os
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
sys.path.insert(0, os.path.join(R, 'tools', 'llama.cpp-b12428', 'gguf-py'))
import numpy as np
from gguf import GGUFReader
P = np.array([np.sort(np.array(t.data, float).reshape(-1))[::-1] for t in GGUFReader(os.path.join(R, 'experiments', 'round43', 'moe_prune', 'imatrix_agent_q4.gguf')).tensors if t.name.endswith('ffn_down_exps.weight.counts')])
P /= P.sum(1, keepdims=True); n = P.shape[1]
def cum(f): # 상위 f 비율 전문가가 차지하는 호출 비율
    x = min(1, f) * n; i = int(x); return (P[:, :i].sum(1) + (P[:, i] * (x - i) if i < n else 0)).mean()
RAM, SSD, VR = 60e9, 3.2e9, 300e9 # SSD 만 실측
MODELS = { # 층, 전문가, 사용, 전문가 1명 바이트, 비전문가 바이트, 전문가 캐시로 쓸 VRAM
    'GLM-5.3-Flash IQ1_S': (42, 288, 8, 86.61e9 / 43 / 288, 6.47e9, 0),
    'GPT-OSS-120B MXFP4': (36, 128, 4, 3 * 2880 * 2880 * 4.25 / 8, 1.8e9, 3.5e9)}
for name, (L, E, K, eb, ne, vc) in MODELS.items():
    tot, per = L * E * eb, L * K * eb
    print(f'\n{name}: experts {tot/1e9:.1f} GB, per token {per/1e9:.2f} GB')
    for keep in (1, .65, .5, .37):
        row = []
        for ram in (16e9, 22e9):
            kc = cum(keep); v = cum(min(keep, vc / tot)) / kc; h = cum(min(keep, (vc + ram) / tot)) / kc
            for skip in (0, .7, .9):
                t = ne / VR + per * v / VR + per * (h - v) / RAM + per * (1 - h) * (1 - skip) / SSD + .006
                row.append(f'{1/t:5.1f}')
        print(f'  keep {keep*100:3.0f}% file {(tot*keep+ne)/1e9:5.1f} GB | RAM16 skip0/70/90: {" ".join(row[:3])} | RAM22: {" ".join(row[3:])} | hit22 {h*100:.0f}%')
