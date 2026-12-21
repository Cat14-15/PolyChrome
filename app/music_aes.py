# -*- coding: utf-8 -*-
"""음악 품질 점수(Meta Audiobox Aesthetics, 모델 CC BY 4.0). CE=듣기 좋은 정도, CU=쓸모, PC=복잡함, PQ=녹음·제작 품질. 1~10."""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PKG = os.path.join(ROOT, 'runtime_music', 'aes_pkg'); MDL = os.path.join(ROOT, 'runtime_music', 'models', 'aes')
_m = None
def ready(): return os.path.exists(os.path.join(MDL, 'model.safetensors')) and os.path.isdir(PKG)
def score(path, device='cuda'):
    global _m
    import torch, soundfile as sf, torchaudio.functional as AF
    if PKG not in sys.path: sys.path.insert(0, PKG)
    from audiobox_aesthetics.model.aes import AesMultiOutput
    cfg = json.load(open(os.path.join(MDL, 'config.json')))
    if _m is None:
        from safetensors.torch import load_file
        _m = AesMultiOutput(**cfg); _m.load_state_dict(load_file(os.path.join(MDL, 'model.safetensors'))); _m.eval()
    _m.to(device); d, sr = sf.read(path, dtype='float32', always_2d=True); w = AF.resample(torch.from_numpy(d.mean(1))[None], sr, 16000); L = 160000; acc = {k: 0.0 for k in cfg['target_transform']}; W = 0.0
    with torch.inference_mode():
        for i in range(0, w.shape[-1], L):
            x = w[:, i:i + L]; n = x.shape[-1]
            if n < 16000: continue
            x = torch.nn.functional.pad(x, (0, L - n)); m = torch.zeros(1, 1, L, dtype=torch.bool); m[..., :n] = True
            with torch.autocast(device, dtype=torch.bfloat16, enabled=device == 'cuda'): r = _m({'wav': x[None].to(device), 'mask': m.to(device)})
            for k in acc: acc[k] += (float(r[k].float().reshape(-1)[0]) * cfg['target_transform'][k]['std'] + cfg['target_transform'][k]['mean']) * n / L
            W += n / L
    _m.to('cpu')
    if device == 'cuda': torch.cuda.empty_cache()
    return {k: round(v / max(W, 1e-6), 3) for k, v in acc.items()}
if __name__ == '__main__':
    for p in sys.argv[1:]: print(os.path.basename(p), json.dumps(score(p)), flush=True)
