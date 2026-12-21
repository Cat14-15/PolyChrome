"""Controlled small-data LoRA diagnostic, with separate validation examples."""
import datetime
import argparse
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
    parser.add_argument('--learning-rate', type=float, default=0.0002)
    parser.add_argument('--label', default='round36-wide')
    parser.add_argument('--train', default='training/round4_train.jsonl')
    parser.add_argument('--validation', default='training/round4_validation.jsonl')
    parser.add_argument('--epochs', type=int, default=3)
    args = parser.parse_args()
    train_path = (ROOT / args.train).resolve()
    valid_path = (ROOT / args.validation).resolve()
    load = lambda path: [json.loads(line)['messages'] for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    train, valid = load(train_path), load(valid_path)
    out = ROOT / 'training/runs' / (args.label + '-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    out.mkdir(parents=True)
    if args.epochs <= 0: raise ValueError('epochs must be positive')
    targets = r'.*language_model.*\.(q_proj|k_proj|v_proj|o_proj|in_proj_qkv|in_proj_z|out_proj|gate_proj|up_proj|down_proj)'
    log = {'checkpoint_revision': 'c202236235762e1c871ad0ccb60c8ee5ba337b9a', 'seed': 42, 'learning_rate': args.learning_rate, 'epochs': args.epochs, 'rank': 4, 'target_modules': targets, 'train': str(train_path), 'validation': str(valid_path), 'measurements': []}
    started = time.perf_counter()
    try:
        torch.manual_seed(42)
        tok = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)
        quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type='nf4', bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True)
        model = Qwen3_5ForConditionalGeneration.from_pretrained(MODEL, local_files_only=True, quantization_config=quant, device_map={'': 0}, dtype=torch.bfloat16)
        model.config.use_cache = False
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
        model = get_peft_model(model, LoraConfig(r=4, lora_alpha=8, lora_dropout=0, target_modules=targets, task_type='CAUSAL_LM'))
        names = [n for n,p in model.named_parameters() if p.requires_grad]
        groups = ('linear_attn', 'self_attn', 'mlp')
        log['trainable_parameters'] = sum(p.numel() for p in model.parameters() if p.requires_grad)
        log['trainable_groups'] = {g: sum(p.numel() for n,p in model.named_parameters() if p.requires_grad and g in n) for g in groups}
        if any(log['trainable_groups'][g] == 0 for g in groups):
            raise ValueError('Missing intended trainable module group: '+str(log['trainable_groups']))
        def encode(messages):
            prefix = tok.apply_chat_template(messages[:1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
            full = tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=False, enable_thinking=False)
            pre = tok(prefix, add_special_tokens=False)['input_ids']
            ids = tok(full, add_special_tokens=False, return_tensors='pt').input_ids.to('cuda')
            if ids[0, :len(pre)].tolist() != pre:
                raise ValueError('Prompt masking prefix mismatch')
            labels = ids.clone(); labels[:, :len(pre)] = -100
            if (labels != -100).sum().item() == 0:
                raise ValueError('No answer tokens')
            return ids, labels
        def mean_loss(records):
            model.eval(); losses = []
            with torch.no_grad():
                for messages in records:
                    ids, labels = encode(messages)
                    losses.append(float(model(input_ids=ids, labels=labels, use_cache=False).loss.cpu()))
            return losses
        def measure(stage):
            entry = {'stage': stage, 'validation_loss': mean_loss(valid)}
            log['measurements'].append(entry)
            (out / 'progress.json').write_text(json.dumps(log, indent=2), encoding='utf-8')
            print(json.dumps(entry), flush=True)
        measure('before')
        optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad), lr=log['learning_rate'])
        for epoch in range(log['epochs']):
            model.train()
            epoch_losses = []
            for messages in train:
                ids, labels = encode(messages)
                optimizer.zero_grad(set_to_none=True)
                loss = model(input_ids=ids, labels=labels, use_cache=False).loss
                if not torch.isfinite(loss): raise ValueError('Non-finite training loss')
                epoch_losses.append(float(loss.detach().cpu()))
                loss.backward()
                torch.nn.utils.clip_grad_norm_((p for p in model.parameters() if p.requires_grad), 1.0)
                optimizer.step()
                log['training_steps'] = len(epoch_losses) + epoch * len(train)
                log['last_training_loss'] = epoch_losses[-1]
                (out / 'progress.json').write_text(json.dumps(log, indent=2), encoding='utf-8')
                print('step', log['training_steps'], 'loss', round(epoch_losses[-1], 5), flush=True)
            measure('epoch_' + str(epoch + 1))
        model.save_pretrained(out / 'adapter')
        log['status'] = 'completed'
    except Exception as exc:
        log['status'] = 'failed'; log['error'] = repr(exc)
        raise
    finally:
        log['wall_seconds'] = round(time.perf_counter() - started, 3)
        log['peak_gpu_allocated_bytes'] = torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None
        (out / 'run.json').write_text(json.dumps(log, indent=2), encoding='utf-8')
        print('run_folder:', out, flush=True)

if __name__ == '__main__':
    main()
