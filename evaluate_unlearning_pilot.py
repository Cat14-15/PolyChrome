"""Run the non-Unity held-out probes before or after an unlearning experiment."""
import json
import pathlib
import evaluate_baseline as runner

source = pathlib.Path(__file__).resolve().parent / 'training' / 'unlearning_pilot' / 'forget_holdout.jsonl'
runner.CASES = {item['id']: item['prompt'] for item in (json.loads(line) for line in source.read_text(encoding='utf-8').splitlines())}

if __name__ == '__main__':
    runner.main()
