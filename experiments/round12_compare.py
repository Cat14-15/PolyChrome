"""Compare two quantizations with all model layers requested on GPU."""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent

def main():
    for index, quant in enumerate(['UD-IQ2_M', 'UD-IQ2_XXS', 'UD-IQ2_XXS', 'UD-IQ2_M'], start=1):
        print(json.dumps({'trial':index, 'model':quant}), flush=True)
        args = [sys.executable, '-u', str(ROOT / 'experiments/round7_swap.py'), '--models-max', '1', '--label', f'round12-{index}-{quant}', '--primary-fragment', f'Qwen3.5-9B-{quant}', '--gpu-layers', 'all', '--fit-mode', 'off']
        result = subprocess.run(args, cwd=ROOT)
        print(json.dumps({'trial':index, 'exit_code':result.returncode}), flush=True)
        if result.returncode: raise SystemExit('Trial failed; inspect logs before retrying')
        time.sleep(2)

if __name__ == '__main__': main()
