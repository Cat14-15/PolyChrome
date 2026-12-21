# GLM-5.3-Flash UD-IQ1_S 받기: 고정 리비전, 이어받기, 끝나면 크기·sha256 대조. 다시 실행하면 이어서 받는다.
import json, os, subprocess, sys, time, hashlib, shutil, urllib.request
REPO, REV, Q = 'unsloth/GLM-5.3-Flash-GGUF', 'a38483c8cd5df544f53d70fb281afe97369d5ab6', 'UD-IQ1_S'
DST = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'models', 'glm53'); os.makedirs(DST, exist_ok=True)
fl = json.load(urllib.request.urlopen(f'https://huggingface.co/api/models/{REPO}/tree/{REV}/{Q}', timeout=60))
fl = [(x['path'], x['size'], x['lfs']['oid']) for x in fl if x['path'].endswith('.gguf')]
P = lambda p: os.path.join(DST, os.path.basename(p))
size = lambda f: os.path.getsize(f) if os.path.exists(f) else 0
need = sum(s - max(size(P(p)), size(P(p) + '.part')) for p, s, _ in fl)
print(f'files {len(fl)}, total {sum(s for _, s, _ in fl)/1e9:.2f} GB, remaining {need/1e9:.2f} GB', flush=True)
if shutil.disk_usage(DST).free < need + 10e9: sys.exit('디스크 여유 부족(받은 뒤 10GB 는 남아야 함)')
for p, s, oid in fl:
    f, part = P(p), P(p) + '.part'
    if size(f) != s:
        for n in range(200):
            if size(part) >= s: break
            subprocess.run(['curl', '-sSL', '--fail', '-C', '-', '--connect-timeout', '30', '--speed-limit', '10000', '--speed-time', '60', '-o', part, f'https://huggingface.co/{REPO}/resolve/{REV}/{p}'])
            if size(part) < s: print('retry', n + 1, size(part), flush=True); time.sleep(min(60, 5 * (n + 1)))
        if size(part) != s: sys.exit(f'크기 다름 {part} {size(part)} != {s}')
    h = hashlib.sha256()
    with open(f if size(f) == s else part, 'rb') as fh:
        while b := fh.read(1 << 24): h.update(b)
    if h.hexdigest() != oid: sys.exit(f'해시 다름 {p}')
    if size(f) != s: os.replace(part, f)
    print('OK', os.path.basename(f), s, flush=True)
print('ALL DONE', flush=True)
