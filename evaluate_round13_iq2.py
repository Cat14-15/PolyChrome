"""Record the four round-13 holdouts on the IQ2_M GGUF inference baseline."""
import argparse
import json
import evaluate_baseline as runner

runner.MODEL = runner.ROOT / 'models/Qwen3.5-9B-UD-IQ2_M.gguf'
runner.MODEL_SHA256 = 'a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'
runner.GPU_LAYERS = 'all'
runner.FIT_MODE = 'off'
parser = argparse.ArgumentParser()
parser.add_argument('--adapter')
args = parser.parse_args()
if args.adapter:
    runner.LORA_PATH = runner.ROOT / args.adapter
rows = [json.loads(line) for line in (runner.ROOT / 'training/round13_holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
runner.CASES = {row['id']: row['prompt'] for row in rows}

if __name__ == '__main__': runner.main()
