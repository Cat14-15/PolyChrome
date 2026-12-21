"""Run the revised Unity holdout checks on all saved round-13 responses."""
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CASES = [
    ('training/runs/comparison-20261116T151408Z', 'base'),
    ('training/runs/comparison-20261116T151408Z', 'specialize'),
    ('logs/baseline-20261116T151759Z', 'iq2'),
    ('logs/baseline-20261116T151849Z', 'iq2_adapter'),
]
for folder, variant in CASES:
    print('Checking:', variant, flush=True)
    result = subprocess.run([sys.executable, str(ROOT/'experiments/round13_unity_check.py'), '--folder', folder, '--variant', variant], cwd=ROOT)
    if result.returncode:
        raise SystemExit('Check failed to run for ' + variant)
