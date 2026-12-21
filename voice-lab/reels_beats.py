# 12-15 음악의 박자(BPM)와 박 위치를 찾는다: 스펙트럼 변화량(onset) -> 템포(자기상관) -> 박 위상. numpy/scipy/soundfile 만 쓴다.
import sys, json
import numpy as np
import soundfile as sf
from scipy.signal import stft

def main(path):
    y, sr = sf.read(path, dtype='float32', always_2d=True)
    y = y.mean(axis=1)
    if y.size < sr * 3:
        print(json.dumps({'error': 'short'})); return
    hop = 256
    _, _, Z = stft(y, fs=sr, nperseg=1024, noverlap=1024 - hop)
    S = np.log1p(np.abs(Z) * 10)
    flux = np.maximum(0, np.diff(S, axis=1)).sum(axis=0)
    flux = (flux - flux.mean()) / (flux.std() + 1e-9)
    fps = sr / hop
    # 템포·위상: 박 격자를 BPM 후보(80~160, 0.1 간격)와 시작 위치마다 놓고 onset 합이 가장 큰 조합을 고른다(오차가 쌓이지 않게 촘촘히)
    n = len(flux); best, bb, bo = -1e18, 120.0, 0.0
    for cand in np.arange(80.0, 160.0, 0.1):
        period = fps * 60.0 / cand
        for o in np.arange(0, period, 0.5):
            idx = np.arange(o, n - 1, period)
            i0 = idx.astype(int); fr = idx - i0
            v = (flux[i0] * (1 - fr) + flux[np.minimum(i0 + 1, n - 1)] * fr).sum() / len(idx)  # 박 하나당 평균
            if v > best: best, bb, bo = v, cand, o
    bpm = bb; t0 = bo / fps
    dur = len(y) / sr
    beats = [round(t0 + i * 60.0 / bpm, 3) for i in range(int((dur - t0) / (60.0 / bpm)))]
    print(json.dumps({'bpm': round(bpm, 2), 'first': round(t0, 3), 'beats': beats[:400], 'duration': round(dur, 2)}))

main(sys.argv[1])
