import pathlib,json,time,clm
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];cases=json.loads((H/'cases.json').read_text(encoding='utf8'));result={}
for c in cases:
 d=H/'memory'/c['id'];raw=json.loads((d/'source.json').read_text(encoding='utf8'));start=time.perf_counter();text='\n'.join(x['role']+': '+x['text'] for x in raw['history']);n=clm.token_count(text,R/'runtime/llama-tokenize.exe',R/'models/Qwen3.5-9B-UD-IQ2_M.gguf');decision=clm.budget(n,2048,4096,256);before=time.perf_counter();restored=clm.restore(d);decision.update(tokenizer_seconds=round(before-start,3),restore_seconds=round(time.perf_counter()-before,4),history_entries=len(raw['history']),exact_request=restored['request']==c['request'],note='text tokenizer only; chat template and runtime context not measured');result[c['id']]=decision
(H/'budget_simulation.json').write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result),flush=True)
