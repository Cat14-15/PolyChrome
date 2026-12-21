"""Compare Q4 and Q3 primary models under the same model-switching workflow."""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent

def main():
    for index, quant in enumerate(['Q4_K_M', 'Q3_K_M', 'Q3_K_M', 'Q4_K_M'], start=1):
        print(json.dumps({'trial': index, 'quantization': quant}), flush=True)
        args = [sys.executable, '-u', str(ROOT / 'experiments/round7_swap.py'), '--models-max', '1', '--label', f'round9-{index}-{quant}', '--primary-fragment', f'Qwen3.5-9B-{quant}']
        result = subprocess.run(args, cwd=ROOT)
        print(json.dumps({'trial': index, 'exit_code': result.returncode}), flush=True)
        if result.returncode: raise SystemExit('Trial failed; inspect logs before retrying.')
        time.sleep(2)

if __name__ == '__main__': main()
