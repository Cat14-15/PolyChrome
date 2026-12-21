"""Compare auto GPU placement with partial GPU layer placement."""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent

def main():
    for index, layers in enumerate(['auto', '16', '16', 'auto'], start=1):
        print(json.dumps({'trial':index, 'gpu_layers':layers}), flush=True)
        args = [sys.executable, '-u', str(ROOT / 'experiments/round7_swap.py'), '--models-max', '1', '--label', f'round11-{index}-gpu{layers}', '--primary-fragment', 'Qwen3.5-9B-UD-IQ2_M', '--gpu-layers', layers]
        result = subprocess.run(args, cwd=ROOT)
        print(json.dumps({'trial':index, 'exit_code':result.returncode}), flush=True)
        if result.returncode: raise SystemExit('Trial failed; inspect logs before retrying')
        time.sleep(2)

if __name__ == '__main__': main()
