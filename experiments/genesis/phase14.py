"""Read-only Genesis 14 profile. Keep the app closed for comparable GPU readings."""
import json
import subprocess as sp
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.append(str(ROOT/'runtime_music/Lib/site-packages'))
import psutil
files = sorted((ROOT/'models/qwen38_22g').glob('Qwen3.8-keep272-*.gguf'))
assert len(files)==3


def profile(reverse=False):
    cmd = [str(ROOT/'runtime_b12977_cuda/llama-bench.exe'),'-m',str(files[0]),
           '-ngl','99','-ncmoe','42','-t','4,8' if reverse else '8,4','-b','1024','-ub','1024',
           '--lazy-mode','on','-ot','per_layer_token_embd=CPU',
           '-p','64','-n','16','-r','3','-o','jsonl']
    stats = []
    with TemporaryDirectory() as tmp:
        with open(Path(tmp)/'err','w+') as log, open(Path(tmp)/'gpu','w+') as gpu:
            monitor = sp.Popen(['nvidia-smi','--query-gpu=memory.used,utilization.gpu',
                                '--format=csv,noheader,nounits','-lms','500'],stdout=gpu)
            try:
                start = time.perf_counter()
                with open(Path(tmp)/'out','w+') as out, sp.Popen(cmd,stdout=out,stderr=log,text=True) as child:
                    proc = psutil.Process(child.pid)
                    while child.poll() is None:
                        try:
                            m = proc.memory_info()
                            stats.append([round(time.perf_counter()-start,2),m.rss//2**20,
                                          psutil.virtual_memory().available//2**20,
                                          proc.io_counters().read_bytes//2**20])
                        except psutil.NoSuchProcess:
                            break
                        time.sleep(.5)
                    out.seek(0)
                    lines = out.readlines()
                    if child.wait():
                        log.seek(0)
                        raise RuntimeError(log.read()[-900:])
            finally:
                monitor.terminate()
                monitor.wait()
            gpu.seek(0)
            readings = [list(map(int,line.split(','))) for line in gpu if ',' in line]
    rows = [json.loads(line) for line in lines if line.startswith('{')]
    assert len(rows)==4, lines[-1:]
    for row in rows:
        row.pop('model_filename',None)
        print(row['n_threads'],row['n_prompt'],row['n_gen'],row['avg_ts'])
    return dict(args=cmd[3:],bench=rows,elapsed_s=round(time.perf_counter()-start,2),
                samples_s_rss_available_io_mib=stats,gpu_mib_util=readings)


def inventory():
    sys.path.insert(0,str(ROOT/'tools/llama.cpp-b12428/gguf-py'))
    from gguf import GGUFReader
    from collections import Counter
    sizes = Counter()
    meta = {}
    for path in files:
        reader = GGUFReader(str(path))
        for k,f in reader.fields.items():
            if k.endswith(('.architecture','.expert_count','.expert_used_count','.block_count')):
                meta[k] = f.contents()
        for t in reader.tensors:
            name = t.name
            if name == 'per_layer_token_embd.weight':
                group = 'lookup'
                meta['lookup_shape'] = list(map(int,t.shape))
            elif '_exps.' in name:
                group = 'experts'
            elif name.startswith('blk.'):
                group = 'other_blocks'
            else:
                group = 'other'
            sizes[group] += int(t.n_bytes)
        del reader
    total = sum(p.stat().st_size for p in files)
    sizes['headers_and_padding'] = total-sum(sizes.values())
    assert sizes['headers_and_padding']>=0 and sizes['lookup'] and sizes['experts']
    return dict(metadata=meta,bytes=sizes,total=total)


if __name__=='__main__' and '--inventory' in sys.argv:
    result = inventory()
    print(result)
    (HERE/'phase14-inventory.json').write_text(json.dumps(result,indent=2),encoding='utf8')
elif __name__=='__main__':
    reverse = '--reverse' in sys.argv
    result = profile(reverse)
    name = 'phase14-reverse.json' if reverse else 'phase14-profile.json'
    (HERE/name).write_text(json.dumps(result,indent=1),encoding='utf8')
