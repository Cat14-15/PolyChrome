# 효과음 전용: TangoFlux (효과음을 따로 배운 모델, 44.1kHz). 인자: --prompt, --seconds, --out(wav), --count
import argparse, sys, os, json, time
ap = argparse.ArgumentParser(); ap.add_argument('--prompt', required=True)
ap.add_argument('--seconds', type=float, default=3); ap.add_argument('--out', required=True); ap.add_argument('--count', type=int, default=3); ap.add_argument('--model', required=True); ap.add_argument('--t5', required=True); ap.add_argument('--steps', type=int, default=50); ap.add_argument('--guidance', type=float, default=4.5)
a = ap.parse_args()
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import torch, numpy as np, soundfile as sf
t0 = time.time(); print('PROGRESS 5 효과음 모델 불러오는 중', flush=True)
from safetensors.torch import load_file
from diffusers import AutoencoderOobleck
from tangoflux_model import TangoFlux
dev = 'cuda' if torch.cuda.is_available() else 'cpu'; print('CUDA', dev, flush=True)
cfg = json.load(open(os.path.join(a.model, 'config.json'), encoding='utf8'))
model = TangoFlux(cfg, text_encoder_dir=a.t5); print(model.load_state_dict(load_file(os.path.join(a.model, 'tangoflux.safetensors')), strict=False), flush=True)
vae = AutoencoderOobleck(); vae.load_state_dict(load_file(os.path.join(a.model, 'vae.safetensors')))
model.to(dev).eval(); vae.to(dev).eval(); sr = int(vae.config.sampling_rate)
dur = int(max(4, min(10, round(a.seconds + 2))))
files = []
for k in range(a.count):
    print('PROGRESS %d 소리 만드는 중 (%d/%d)' % (10 + int(80 * k / a.count), k + 1, a.count), flush=True)
    try:
        with torch.no_grad():
            lat = model.inference_flow(a.prompt, duration=dur, num_inference_steps=a.steps, guidance_scale=a.guidance, seed=100 + k * 37, disable_progress=True)
            wav = vae.decode(lat.transpose(2, 1)).sample.float().cpu()[0]
    except Exception as ex:
        print('ERROR ' + type(ex).__name__ + ': ' + str(ex)[:300], flush=True); sys.exit(1)
    d = wav[:, :int(dur * sr)].numpy().T.astype(np.float32); m = d.mean(axis=1)
    e = np.convolve(np.abs(m), np.ones(int(sr * 0.03)) / int(sr * 0.03), mode='same'); idx = np.where(e > 0.06 * float(e.max() or 1.0))[0]
    if len(idx):
        s0 = max(0, int(idx[0]) - int(sr * 0.04)); s1 = min(len(d), int(idx[-1]) + int(sr * 0.2), s0 + int(a.seconds * sr)); d = d[s0:s1]; m = m[s0:s1]
    fo = max(1, min(int(sr * 0.3), len(d) // 3)); env = np.ones(len(d), dtype=np.float32); env[-fo:] = np.linspace(1, 0, fo); env[:int(sr * 0.01)] = np.linspace(0, 1, int(sr * 0.01)); d = d * env[:, None]
    pk = float(abs(d).max()) or 1.0; d = d * (0.89 / pk)
    f = a.out if a.count <= 1 else a.out.replace('.wav', '-%d.wav' % (k + 1)); sf.write(f, d, sr)
    seg = np.array_split(np.abs(m), 12); rms = np.array([float(np.sqrt((s ** 2).mean())) for s in seg]); mean = float(rms.mean()) or 1e-9
    files.append({'file': f, 'score': round(1.0 - 1.5 * float((rms < 0.12 * mean).mean()), 3), 'secs': round(len(d) / sr, 2)})
best = max(range(len(files)), key=lambda i: files[i]['score'])
print('RESULT ' + json.dumps({'files': files, 'best': best, 'total': files[best]['secs'], 'secs': round(time.time() - t0)}), flush=True)
