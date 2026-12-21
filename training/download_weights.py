"""Download official training shards with resumable curl and verify SHA-256."""
import hashlib
import json
import pathlib
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from huggingface_hub import HfApi

ROOT = pathlib.Path(__file__).resolve().parent.parent
REPO = 'Qwen/Qwen3.5-9B'
REV = 'c202236235762e1c871ad0ccb60c8ee5ba337b9a'
DEST = ROOT / 'models' / 'Qwen3.5-9B-training'

def main():
    info = HfApi().model_info(REPO, revision=REV, files_metadata=True)
    shards = [x for x in info.siblings if x.rfilename.endswith('.safetensors')]
    if len(shards) != 4 or any(not x.lfs or not x.lfs.sha256 for x in shards):
        raise RuntimeError('Missing expected shard metadata')
    def download(shard):
        target = DEST / shard.rfilename
        partial = target.with_suffix(target.suffix + '.partial')
        if not target.exists():
            url = f'https://huggingface.co/{REPO}/resolve/{REV}/{shard.rfilename}'
            print('Downloading', shard.rfilename, flush=True)
            size = shard.lfs.size
            chunk_size = 64 * 1024 * 1024
            while not partial.exists() or partial.stat().st_size < size:
                start = partial.stat().st_size if partial.exists() else 0
                end = min(size - 1, start + chunk_size - 1)
                temp = target.with_suffix(target.suffix + '.chunk')
                cmd = ['curl.exe', '-L', '--fail', '--silent', '--show-error', '--retry', '3', '--retry-delay', '3', '--connect-timeout', '30', '--max-time', '120', '--range', f'{start}-{end}', '-o', str(temp), '-w', '%{http_code}', url]
                result = subprocess.run(cmd, capture_output=True, text=True, check=True)
                if result.stdout.strip() != '206' or temp.stat().st_size != end - start + 1:
                    raise RuntimeError(f'Unexpected range response for {shard.rfilename} at {start}')
                with partial.open('ab') as out, temp.open('rb') as source:
                    for chunk in iter(lambda: source.read(8 * 1024 * 1024), b''):
                        out.write(chunk)
                temp.unlink()
            partial.replace(target)
        print('Verifying', shard.rfilename, flush=True)
        h = hashlib.sha256()
        with target.open('rb') as f:
            for chunk in iter(lambda: f.read(8 * 1024 * 1024), b''):
                h.update(chunk)
        digest = h.hexdigest()
        if digest != shard.lfs.sha256:
            raise RuntimeError('SHA-256 mismatch: ' + shard.rfilename)
        print('Verified', shard.rfilename, flush=True)
        return {'name': shard.rfilename, 'size': target.stat().st_size, 'sha256': digest, 'expected_sha256': shard.lfs.sha256}
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(download, shards))
    (DEST / 'verified-shards.json').write_text(json.dumps({'repo': REPO, 'revision': REV, 'shards': results}, indent=2), encoding='utf-8')
    print('All shards verified', flush=True)

if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print('Download error:', repr(exc), file=sys.stderr, flush=True)
        raise
