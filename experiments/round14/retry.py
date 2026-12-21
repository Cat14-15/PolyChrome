"""One post-hoc retry using real compiler or Unity check diagnostics."""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import evaluate_baseline as runner

ORIGINAL = ROOT/'logs/baseline-20261116T154831Z'
rows = {row['id']:row for row in (json.loads(line) for line in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip())}
cases = {}
for name in ['event', 'level']:
    previous = (ORIGINAL/'unity_check_adapter'/name/'answer.txt').read_text(encoding='utf-8')
    if name == 'event':
        diagnostic = (ORIGINAL/'unity_check_adapter'/name/'compile.log').read_text(encoding='utf-8', errors='replace')
    else:
        log = (ORIGINAL/'unity_check_adapter/unity.log').read_text(encoding='utf-8', errors='replace')
        match = re.search(r'ROUND14_FAIL level: [^\r\n]+', log)
        if not match: raise ValueError('Actual Unity diagnostic missing')
        diagnostic = match.group(0)
    cases[name] = ('Correct the previous JSON patch using the actual diagnostic. Return only a JSON object mapping the two requested filenames to complete corrected file contents.\n\nOriginal task:\n' + rows[name]['prompt'] + '\n\nPrevious JSON:\n' + previous + '\n\nActual diagnostic:\n' + diagnostic)

runner.MODEL = ROOT/'models/Qwen3.5-9B-UD-IQ2_M.gguf'
runner.MODEL_SHA256 = 'a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'
runner.LORA_PATH = ROOT/'training/runs/round14-20261116T153629Z/adapter.gguf'
runner.GPU_LAYERS = 'all'; runner.FIT_MODE = 'off'; runner.CASES = cases
if __name__ == '__main__': runner.main()
