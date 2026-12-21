"""Run the fixed, synthetic multi-file holdouts on IQ2_M, optionally with LoRA."""
import argparse
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import evaluate_baseline as runner

parser = argparse.ArgumentParser()
parser.add_argument('--adapter')
args = parser.parse_args()
runner.MODEL = ROOT / 'models/Qwen3.5-9B-UD-IQ2_M.gguf'
runner.MODEL_SHA256 = 'a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'
runner.GPU_LAYERS = 'all'
runner.FIT_MODE = 'off'
if args.adapter: runner.LORA_PATH = pathlib.Path(args.adapter).resolve()
rows = [json.loads(line) for line in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
runner.CASES = {row['id']:row['prompt'] for row in rows}
if __name__ == '__main__': runner.main()
