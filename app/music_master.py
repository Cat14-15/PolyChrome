# -*- coding: utf-8 -*-
"""마스터링: 음색 균형(측정해서 조금만 고침) → 저역 모노 → 가벼운 압축 → 목표 음량(LUFS) → 트루피크 리미터.
master(d, sr, target=-14.0) -> (d2, info). numpy·scipy 만 쓴다."""
import numpy as np
from scipy import signal as S

def _k(x, sr):  # ITU-R BS.1770 K 가중
    def hs(f0, g, q):
        a = 10 ** (g / 40); w = 2 * np.pi * f0 / sr; c = np.cos(w); al = np.sin(w) / (2 * q); r = 2 * np.sqrt(a) * al
        b = [a * ((a + 1) + (a - 1) * c + r), -2 * a * ((a - 1) + (a + 1) * c), a * ((a + 1) + (a - 1) * c - r)]; d = [(a + 1) - (a - 1) * c + r, 2 * ((a - 1) - (a + 1) * c), (a + 1) - (a - 1) * c - r]
        return np.array(b) / d[0], np.array(d) / d[0]
    b1, a1 = hs(1681.974450955533, 3.999843853973347, 0.7071752369554196)
    w = 2 * np.pi * 38.13547087602444 / sr; al = np.sin(w) / (2 * 0.5003270373238773); a2 = np.array([1 + al, -2 * np.cos(w), 1 - al]) / (1 + al)
    return S.lfilter([1, -2, 1], a2, S.lfilter(b1, a1, x, axis=0), axis=0)

def lufs(x, sr):
    x = x if x.ndim > 1 else x[:, None]; y = _k(x, sr) ** 2; n = int(sr * .4); h = int(sr * .1)
    if len(y) < n: return -99.0
    cs = np.vstack([np.zeros((1, y.shape[1])), np.cumsum(y, axis=0)]); i = np.arange(0, len(y) - n + 1, h); p = ((cs[i + n] - cs[i]) / n).sum(1); L = -0.691 + 10 * np.log10(p + 1e-12)
    g = p[L > -70]
    if not len(g): return -99.0
    rel = -0.691 + 10 * np.log10(g.mean()) - 10; g2 = p[(L > -70) & (L > rel)]
    return float(-0.691 + 10 * np.log10(g2.mean()))

def true_peak(x): return float(np.abs(S.resample_poly(x, 4, 1, axis=0)).max())

def _tone(x, sr):
    """1/3 옥타브 평균 음색을 대중음악 평균 기울기(옥타브당 약 -4.5dB, 4kHz 위는 더 가파름)와 비교해 40%만, 최대 ±1.5dB 고친다."""
    m = x.mean(1); f, p = S.welch(m, sr, nperseg=8192); fc = 1000 * 2 ** (np.arange(-14, 13) / 3.0); fc = fc[fc < sr * .42]
    e = np.array([10 * np.log10(p[(f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))].mean() + 1e-20) for c in fc if True]); o = np.log2(fc / 1000)
    tgt = -4.5 * o - 1.5 * np.clip(o - 2, 0, None) ** 1.5 - 6 * np.clip(-o - 4.2, 0, None); d = tgt - e; w = (fc > 60) & (fc < 12000); d -= np.median(d[w])
    act = e > e.max() - 60  # 악기가 아예 없는 대역은 올리지 않는다(잡음만 커진다)
    d = np.where(act, d, np.minimum(d, 0)); d = np.convolve(np.pad(d, 2, 'edge'), np.array([1, 2, 3, 2, 1]) / 9, 'valid'); d = np.clip(d * .4, -1.5, 1.5)
    fr = np.r_[0, fc, sr / 2]; g = np.r_[d[0], d, d[-1]]; k = S.firwin2(4095, fr, 10 ** (g / 20), fs=sr)
    return S.fftconvolve(x, k[:, None], mode='same', axes=0), d

def _env(level, sr, att, rel):  # 내려갈 때 빠르고 올라올 때 느린 게인 곡선(블록 단위)
    out = np.empty_like(level); a = np.exp(-1 / (att * sr)); r = np.exp(-1 / (rel * sr)); y = level[0]
    for i, v in enumerate(level): y = (a if v < y else r) * y + (1 - (a if v < y else r)) * v; out[i] = y
    return out

def _comp(x, sr, ratio=1.8):
    h = 64; n = len(x) // h; lv = 10 * np.log10((x[:n * h] ** 2).mean(1).reshape(n, h).mean(1) + 1e-12); th = np.percentile(lv, 70); g = -np.clip(lv - th, 0, 12) * (1 - 1 / ratio); g = _env(np.maximum(g, -4), sr / h, .02, .18)
    return x * (10 ** (np.interp(np.arange(len(x)), np.arange(n) * h + h / 2, g) / 20))[:, None]

def _limit(x, sr, ceil):
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    pk = np.abs(S.resample_poly(x, 4, 1, axis=0)).max(1)[:len(x) * 4].reshape(-1, 4).max(1); g = np.minimum(1, ceil / np.maximum(pk, 1e-9)); w = int(sr * .004) | 1
    g = minimum_filter1d(g, 2 * w + 1); q = 32; n = -(-len(g) // q); gb = np.pad(g, (0, n * q - len(g)), constant_values=1).reshape(n, q).min(1); gb = np.minimum(gb, _env(gb, sr / q, 1e-5, .08)); g = np.minimum(g, np.repeat(gb, q)[:len(g)]); g = uniform_filter1d(g, w)
    return x * g[:, None], float(-20 * np.log10(g.min() + 1e-9))

def master(d, sr, target=-14.0, ceil_db=-1.0, max_limit=5.0):
    x = np.asarray(d, dtype=np.float64); x = x if x.ndim > 1 else x[:, None]; x = np.nan_to_num(x - x.mean(0)); before = lufs(x, sr)
    if before < -60: return d, {'skip': 'silent'}
    x = S.sosfiltfilt(S.butter(2, 25, 'hp', fs=sr, output='sos'), x, axis=0); x, eq = _tone(x, sr)
    if x.shape[1] == 2:  # 110Hz 아래는 가운데로(휴대폰·스피커에서 저음이 빠지지 않게)
        side = (x[:, 0] - x[:, 1]) / 2; mid = (x[:, 0] + x[:, 1]) / 2; side = S.sosfiltfilt(S.butter(2, 110, 'hp', fs=sr, output='sos'), side); x = np.stack([mid + side, mid - side], 1)
    x = _comp(x, sr); c = 10 ** (ceil_db / 20); gain = target - lufs(x, sr); red = 0.0
    for _ in range(4):  # 리미터가 max_limit dB 넘게 누르게 되면 그만큼 덜 키운다(소리가 뭉개지지 않게)
        y, red = _limit(x * 10 ** (gain / 20), sr, c)
        if red > max_limit: gain -= (red - max_limit) + .05; continue
        e = target - lufs(y, sr)
        if abs(e) < .15 or (e > 0 and red >= max_limit - .3): break
        gain += e
    tp = true_peak(y)
    if tp > c: y *= c / tp
    return y if np.asarray(d).ndim > 1 else y[:, 0], {'lufs_in': round(before, 1), 'lufs': round(lufs(y, sr), 1), 'tp': round(20 * np.log10(true_peak(y)), 2), 'limit': round(red, 1), 'eq': [round(float(v), 1) for v in eq[::4]]}

if __name__ == '__main__':
    import sys, json, soundfile as sf
    d, sr = sf.read(sys.argv[1]); y, i = master(d, sr); sf.write(sys.argv[2], y, sr, subtype='PCM_24'); print(json.dumps(i))
