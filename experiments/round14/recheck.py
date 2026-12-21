"""Recheck preserved responses after strengthening reference-data assertions."""
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
checks = [
    ('logs/baseline-20261116T154727Z', 'base', None),
    ('logs/baseline-20261116T154831Z', 'adapter', None),
    ('logs/baseline-20261116T155202Z', 'adapter', 'event,level'),
]
for folder, variant, case_filter in checks:
    cmd = [sys.executable, str(ROOT/'experiments/round14/check.py'), '--folder', folder, '--variant', variant, '--reviewed']
    if case_filter: cmd += ['--case-filter', case_filter]
    print('Checking', folder, flush=True)
    run = subprocess.run(cmd, cwd=ROOT)
    if run.returncode: raise SystemExit('Evaluation failed to run: ' + folder)
