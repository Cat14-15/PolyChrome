"""Paired sequential-versus-concurrent residency trials with identical requests."""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent

def main():
    for index, limit in enumerate([1, 2, 2, 1], start=1):
        label = f'round8-{index}-max{limit}'
        print(json.dumps({'trial': index, 'models_max': limit}), flush=True)
        result = subprocess.run([sys.executable, '-u', str(ROOT / 'experiments/round7_swap.py'), '--models-max', str(limit), '--label', label], cwd=ROOT)
        print(json.dumps({'trial': index, 'exit_code': result.returncode}), flush=True)
        if result.returncode:
            raise SystemExit('Trial failed; inspect its logs before retrying.')
        time.sleep(2)

if __name__ == '__main__': main()
