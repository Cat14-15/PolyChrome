"""Compare base and pilot adapters using the same Transformers NF4 backend."""
import datetime
import argparse
import json
import pathlib
import time

import torch
from peft import PeftModel
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration

ROOT = pathlib.Path(__file__).resolve().parent.parent
MODEL = ROOT / 'models' / 'Qwen3.5-9B-training'

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--combined-only', action='store_true')
    parser.add_argument('--specialize-only', action='store_true')
    parser.add_argument('--round3', action='store_true', help='Compare added Unity cases and the latest specialization adapter')
    parser.add_argument('--round6', action='store_true', help='Compare fresh held-out Unity repair cases')
    parser.add_argument('--round13', action='store_true', help='Compare round 13 held-out Unity repair cases')
    parser.add_argument('--adapter', help='Explicit specialization adapter directory')
    args = parser.parse_args()
    base = ROOT / 'logs' / 'baseline-20261116T062740Z'
    pilot = ROOT / 'logs' / 'baseline-20261116T063353Z'
    unity_cases = ['health', 'trigger_once', 'null_fix']
    added_cases = ['angle', 'coroutine', 'inventory', 'scene_guard']
    if args.round3:
        unity_cases += added_cases
    cases = [(name, json.loads((folder / (name + '.json')).read_text(encoding='utf-8'))['prompt']) for folder, names in [(base, unity_cases), (pilot, ['html_unseen_1', 'html_unseen_2', 'html_unseen_3'])] for name in names]
    if args.round6:
        rows = [json.loads(line) for line in (ROOT / 'training/round6_holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
        cases = [(row['id'], row['prompt']) for row in rows]
    if args.round13:
        rows = [json.loads(line) for line in (ROOT / 'training/round13_holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
        cases = [(row['id'], row['prompt']) for row in rows]
    runs = ROOT / 'training' / 'runs'
    adapters = {mode: sorted(runs.glob(mode + '-*/adapter'))[-1] for mode in ['specialize', 'forget']}
    if args.adapter:
        adapters['specialize'] = pathlib.Path(args.adapter).resolve()
    out = runs / ('comparison-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    out.mkdir(parents=True)
    tok = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)
    quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type='nf4', bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True)
    model = Qwen3_5ForConditionalGeneration.from_pretrained(MODEL, local_files_only=True, quantization_config=quant, device_map={'': 0}, dtype=torch.bfloat16)
    model = PeftModel.from_pretrained(model, adapters['specialize'], adapter_name='specialize')
    model.load_adapter(adapters['forget'], adapter_name='forget')
    if args.combined_only:
        model.add_weighted_adapter(['specialize', 'forget'], [1.0, 1.0], adapter_name='combined', combination_type='cat')
    model.eval()
    token_limit = 2048 if args.round13 else 768
    metadata = {'backend': 'Transformers NF4; distinct from original GGUF baseline', 'revision': 'c202236235762e1c871ad0ccb60c8ee5ba337b9a', 'adapters': {k: str(v) for k, v in adapters.items()}, 'do_sample': False, 'max_new_tokens': token_limit, 'cases': [x[0] for x in cases]}
    (out / 'settings.json').write_text(json.dumps(metadata, indent=2), encoding='utf-8')
    variants = ['base', 'specialize'] if args.round6 or args.round13 else ((['specialize'] if args.specialize_only else ['base', 'specialize']) if args.round3 else (['combined'] if args.combined_only else (['specialize'] if args.specialize_only else ['base', 'specialize', 'forget'])))
    for variant in variants:
        for case, prompt in cases:
            if args.round3 and not args.round6 and variant == 'base' and case not in added_cases:
                continue  # Identical baseline already saved in comparison-20261116T071014Z.
            model.set_adapter('specialize' if variant == 'base' else variant)
            text = tok.apply_chat_template([{'role': 'user', 'content': prompt}], tokenize=False, add_generation_prompt=True, enable_thinking=False)
            inputs = tok(text, add_special_tokens=False, return_tensors='pt').to('cuda')
            started = time.perf_counter()
            context = model.disable_adapter() if variant == 'base' else __import__('contextlib').nullcontext()
            with context, torch.inference_mode():
                output = model.generate(**inputs, max_new_tokens=token_limit, do_sample=False, pad_token_id=tok.eos_token_id)
            answer_tokens = output[0, inputs.input_ids.shape[1]:]
            answer = tok.decode(answer_tokens, skip_special_tokens=True)
            result = {'variant': variant, 'case': case, 'prompt': prompt, 'response': answer, 'output_tokens': len(answer_tokens), 'hit_token_limit': len(answer_tokens) >= token_limit, 'wall_seconds': round(time.perf_counter()-started, 3)}
            (out / (variant + '-' + case + '.json')).write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding='utf-8')
            print(json.dumps({k: result[k] for k in ['variant', 'case', 'output_tokens', 'wall_seconds']}), flush=True)
    print('comparison_folder:', out, flush=True)

if __name__ == '__main__':
    main()
