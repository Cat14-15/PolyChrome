"""Tiny experimental adapter smoke test; not a production training recipe."""
import argparse
import datetime
import json
import pathlib
import time

import torch
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration

ROOT = pathlib.Path(__file__).resolve().parent.parent
MODEL = ROOT / 'models' / 'Qwen3.5-9B-training'

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['specialize', 'forget'], required=True)
    parser.add_argument('--data', help='Optional JSONL training file')
    args = parser.parse_args()
    source = pathlib.Path(args.data).resolve() if args.data else ROOT / 'training' / ('seed_draft.jsonl' if args.mode == 'specialize' else 'unlearning_pilot/forget_train.jsonl')
    records = [json.loads(line) for line in source.read_text(encoding='utf-8').splitlines() if line.strip()]
    destination = ROOT / 'training' / 'runs' / (args.mode + '-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    destination.mkdir(parents=True)
    torch.manual_seed(42)
    started = time.perf_counter()
    log = {'mode': args.mode, 'data': str(source), 'examples': len(records), 'seed': 42, 'lr': 1e-5, 'rank': 4, 'steps': [], 'checkpoint_revision': 'c202236235762e1c871ad0ccb60c8ee5ba337b9a', 'warning': 'Tiny smoke test; no evidence of specialization or erasure.'}
    try:
        tokenizer = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)
        quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type='nf4', bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True)
        model = Qwen3_5ForConditionalGeneration.from_pretrained(MODEL, local_files_only=True, quantization_config=quant, device_map={'': 0}, dtype=torch.bfloat16)
        model.config.use_cache = False
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
        model = get_peft_model(model, LoraConfig(r=4, lora_alpha=8, lora_dropout=0, target_modules=r'.*language_model.*\.(q_proj|v_proj)', task_type='CAUSAL_LM'))
        model.train()
        optim = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad), lr=1e-5)
        for record in records:
            if args.mode == 'specialize':
                prompt, answer = record['messages'][0]['content'], record['messages'][1]['content']
            else:
                prompt, answer = record['prompt'], record['answer']
            prefix = tokenizer.apply_chat_template([{'role': 'user', 'content': prompt}], tokenize=False, add_generation_prompt=True, enable_thinking=False)
            full = tokenizer.apply_chat_template([{'role': 'user', 'content': prompt}, {'role': 'assistant', 'content': answer}], tokenize=False, add_generation_prompt=False, enable_thinking=False)
            prefix_ids = tokenizer(prefix, add_special_tokens=False)['input_ids']
            ids = tokenizer(full, return_tensors='pt', add_special_tokens=False).input_ids.to('cuda')
            if ids[0, :len(prefix_ids)].tolist() != prefix_ids:
                raise ValueError('Prompt token prefix differs from full chat template; refusing incorrect label masking')
            labels = ids.clone()
            labels[:, :len(prefix_ids)] = -100
            if (labels != -100).sum().item() == 0:
                raise ValueError('No assistant tokens remain after prompt masking')
            optim.zero_grad(set_to_none=True)
            loss = model(input_ids=ids, labels=labels, use_cache=False).loss
            if not torch.isfinite(loss):
                raise ValueError('Non-finite loss')
            (loss if args.mode == 'specialize' else -loss).backward()
            torch.nn.utils.clip_grad_norm_((p for p in model.parameters() if p.requires_grad), 1.0)
            optim.step()
            log['steps'].append({'loss': float(loss.detach().cpu()), 'tokens': ids.shape[1]})
            print(json.dumps(log['steps'][-1]), flush=True)
        model.save_pretrained(destination / 'adapter')
        log['status'] = 'completed'
    except Exception as exc:
        log['status'] = 'failed'
        log['error'] = repr(exc)
        raise
    finally:
        log['wall_seconds'] = round(time.perf_counter() - started, 2)
        log['peak_vram_bytes'] = torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None
        (destination / 'run.json').write_text(json.dumps(log, indent=2), encoding='utf-8')
        print('run_folder:', destination, flush=True)

if __name__ == '__main__':
    main()
