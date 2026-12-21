"""Compare Q3 and IQ2 under identical model-swapping requests."""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent

def main():
    for index, name in enumerate(['Q3_K_M', 'UD-IQ2_M', 'UD-IQ2_M', 'Q3_K_M'], start=1):
        print(json.dumps({'trial':index, 'model':name}), flush=True)
        args = [sys.executable, '-u', str(ROOT / 'experiments/round7_swap.py'), '--models-max', '1', '--label', f'round10-{index}-{name}', '--primary-fragment', f'Qwen3.5-9B-{name}']
        result = subprocess.run(args, cwd=ROOT)
        print(json.dumps({'trial':index, 'exit_code':result.returncode}), flush=True)
        if result.returncode: raise SystemExit('Trial failed; inspect logs before retrying')
        time.sleep(2)

if __name__ == '__main__': main()
