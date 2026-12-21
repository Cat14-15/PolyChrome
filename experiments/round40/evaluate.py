"""Project-separated, syntax-only repair comparison; never executes generated code."""
import argparse,hashlib,json,pathlib,sys,time
import torch
from safetensors.torch import load_file
from transformers import AutoTokenizer,BitsAndBytesConfig,Qwen3_5ForConditionalGeneration
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
sys.path.insert(0,str(R/'experiments/unity_experts'))
from expert_layer import install

def main():
 p=argparse.ArgumentParser();p.add_argument('--mode',choices=['base','round39','round40','round40_short'],required=True);p.add_argument('--limit',type=int,default=18);p.add_argument('--short',action='store_true');a=p.parse_args()
 data=[json.loads(x) for x in (H/('holdout_short_matched.jsonl' if a.short else 'holdout.jsonl')).read_text(encoding='utf8').splitlines()]
 if not 1<=a.limit<=len(data):raise ValueError('invalid limit')
 data=data[:a.limit]
 out=H/'evaluation'/(a.mode+('_short_input' if a.short else ''));out.mkdir(parents=True,exist_ok=True);results=out/'results.json'
 report=json.loads(results.read_text(encoding='utf8')) if results.exists() else {'mode':a.mode,'cases':{}}
 if len(report['cases'])==len(data):print('already complete');return
 tokenizer=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
 quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
 model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
 if a.mode!='base':
  install(model,[7,15,23,31],rank=16,experts=4,top_k=2)
  checkpoint=(R/'experiments/round39/matched_runs_v3/expert4/experts.safetensors') if a.mode=='round39' else H/('runs/expert4_short/experts.safetensors' if a.mode=='round40_short' else 'runs/expert4/experts.safetensors')
  saved=load_file(str(checkpoint));params=dict(model.named_parameters()); expected={n for n in params if '.mlp.' in n and any(x in n for x in ('.router.','.down.','.up.'))}
  if set(saved)!=expected:raise ValueError('checkpoint mismatch')
  with torch.no_grad():
   for n,v in saved.items():params[n].copy_(v.to(params[n].device,dtype=params[n].dtype))
  for layer in [7,15,23,31]:
   module=model.model.language_model.layers[layer].mlp
   previous=report.get('routing_counts_by_layer',{}).get(str(layer),[0,0,0,0])
   module._round40_counts=torch.tensor(previous,device=module.router.weight.device,dtype=torch.int64)
   original_route=module.route
   def measured_route(logits,original_route=original_route,module=module):
    indices,weights,chosen=original_route(logits)
    if module._round40_tracking:module._round40_counts.add_(torch.bincount(indices[chosen].reshape(-1),minlength=4))
    return indices,weights,chosen
   module.route=measured_route
  report['checkpoint_sha256']=hashlib.sha256(checkpoint.read_bytes()).hexdigest()
 model.eval()
 for item in data:
  key=item['source_sha256']
  if key in report['cases']:continue
  if a.mode!='base':
   for layer in [7,15,23,31]:model.model.language_model.layers[layer].mlp._round40_tracking=len(report['cases'])<3
  prompt=item['messages'][0]['content'];chat=tokenizer.apply_chat_template([{'role':'user','content':prompt}],tokenize=False,add_generation_prompt=True,enable_thinking=False)
  ids=tokenizer(chat,return_tensors='pt',add_special_tokens=False).input_ids.to('cuda');start=time.perf_counter()
  with torch.inference_mode():out_ids=model.generate(input_ids=ids,do_sample=False,max_new_tokens=256,use_cache=True)
  answer=tokenizer.decode(out_ids[0,ids.shape[1]:],skip_special_tokens=True).strip();status='invalid';reason=''
  try:
   def unique(pairs):
    d={}
    for k,v in pairs:
     if k in d:raise ValueError('duplicate key')
     d[k]=v
    return d
   patch=json.loads(answer,object_pairs_hook=unique)
   if not isinstance(patch,dict) or set(patch)!={'filename','old','new'} or not all(isinstance(v,str) for v in patch.values()):raise ValueError('invalid patch schema')
   if patch['filename']!=item['filename'] or not patch['old'] or item['broken'].count(patch['old'])!=1:raise ValueError('filename or match invalid')
   candidate=item['broken'].replace(patch['old'],patch['new'],1)
   status='exact' if candidate==item['original'] else 'different'
  except (ValueError,KeyError,json.JSONDecodeError) as ex:reason=str(ex)
  report['cases'][key]={'project':item['project'],'source_path':item['source_path'],'status':status,'reason':reason,'answer':answer,'seconds':round(time.perf_counter()-start,2)}
  if a.mode!='base':report['routing_counts_by_layer']={str(i):model.model.language_model.layers[i].mlp._round40_counts.cpu().tolist() for i in [7,15,23,31]}
  results.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(a.mode,len(report['cases']),'/',len(data),status,flush=True)
 if a.mode!='base':
  report['routing_counts_by_layer']={str(i):model.model.language_model.layers[i].mlp._round40_counts.cpu().tolist() for i in [7,15,23,31]}
  report['routing_note']='Counts cover the first three cases only, including prompt and output tokens.'
 report['complete']=True;report['case_limit']=a.limit;results.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8')
if __name__=='__main__':main()
