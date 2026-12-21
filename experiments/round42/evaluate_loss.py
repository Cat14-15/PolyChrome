"""Teacher-forced code continuation loss on a separate project's methods."""
import argparse,json,pathlib,time
import torch
import torch.nn.functional as F
from peft import PeftModel
from transformers import AutoTokenizer,BitsAndBytesConfig,Qwen3_5ForConditionalGeneration
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
p=argparse.ArgumentParser();p.add_argument('--mode',choices=['base','lora','lora_phase2'],required=True);a=p.parse_args()
rows=[json.loads(x) for x in (H/'holdout.jsonl').read_text(encoding='utf8').splitlines()]
out=H/'evaluation'/a.mode;out.mkdir(parents=True,exist_ok=True);path=out/'heldout_loss.json'
report=json.loads(path.read_text(encoding='utf8')) if path.exists() else {'mode':a.mode,'cases':{}}
if len(report['cases'])==len(rows):print('already complete');raise SystemExit(0)
tok=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
if a.mode!='base':model=PeftModel.from_pretrained(model,H/'runs'/a.mode/'adapter',is_trainable=False)
model.eval();core=model.get_base_model() if a.mode!='base' else model
for i,row in enumerate(rows):
 key=row['method_sha256']
 if key in report['cases']:continue
 messages=row['messages'];prefix=tok.apply_chat_template(messages[:1],tokenize=False,add_generation_prompt=True,enable_thinking=False)
 full=tok.apply_chat_template(messages,tokenize=False,add_generation_prompt=False,enable_thinking=False)
 pre=tok(prefix,add_special_tokens=False)['input_ids'];ids=tok(full,add_special_tokens=False,return_tensors='pt').input_ids.to('cuda')
 if ids[0,:len(pre)].tolist()!=pre:raise ValueError('prompt mask mismatch')
 labels=ids.clone();labels[:,:len(pre)]=-100;target=labels[:,1:];mask=target.ne(-100);start=time.perf_counter()
 with torch.inference_mode():
  hidden=core.model(input_ids=ids,use_cache=False).last_hidden_state
  logits=core.lm_head(hidden[:,:-1,:][mask]).float()
  loss=F.cross_entropy(logits,target[mask],reduction='sum')
 report['cases'][key]={'project':row['project'],'path':row['path'],'method':row['method'],'answer_tokens':int(mask.sum()),'loss_sum':float(loss.cpu()),'seconds':round(time.perf_counter()-start,2)}
 path.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8')
 if (i+1)%8==0:print(a.mode,i+1,'/',len(rows),flush=True)
report['mean_answer_nll']=sum(x['loss_sum'] for x in report['cases'].values())/sum(x['answer_tokens'] for x in report['cases'].values())
report['complete']=True;path.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(a.mode,'mean_answer_nll',report['mean_answer_nll'])
