"""Single two-file Unity repair task from an unseen project, base versus LoRA."""
import argparse,hashlib,json,pathlib,subprocess,time
import torch
from peft import PeftModel
from transformers import AutoTokenizer,BitsAndBytesConfig,Qwen3_5ForConditionalGeneration
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
def unique(pairs):
 d={}
 for k,v in pairs:
  if k in d:raise ValueError('duplicate key')
  d[k]=v
 return d
p=argparse.ArgumentParser();p.add_argument('--mode',choices=['base','lora','lora_phase2'],required=True);a=p.parse_args()
case=json.loads((H/'feature_case.json').read_text(encoding='utf8'));files=case['initial']
for m in ('reference','initial'):
 status=json.loads((H/'feature_validation'/(m+'.json')).read_text())['status']
 if status!=('pass' if m=='reference' else 'test_fail'):raise ValueError('benchmark not validated')
out=H/'feature_runs'/a.mode;out.mkdir(parents=True,exist_ok=False)
prompt=('Fix both supplied C# files according to the request. Preserve unrelated code and public APIs. '
        'Return only JSON mapping each filename to an object with old and new strings; each old must occur exactly once.\nRequest: '
        +case['request']+'\nFiles: '+json.dumps(files,ensure_ascii=False))
(out/'prompt.txt').write_text(prompt,encoding='utf8')
tok=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
if a.mode!='base':model=PeftModel.from_pretrained(model,H/'runs'/a.mode/'adapter',is_trainable=False)
model.eval();chat=tok.apply_chat_template([{'role':'user','content':prompt}],tokenize=False,add_generation_prompt=True,enable_thinking=False)
ids=tok(chat,return_tensors='pt',add_special_tokens=False).input_ids.to('cuda')
if ids.shape[1]+768>4096:raise ValueError('context budget exceeded')
start=time.perf_counter()
with torch.inference_mode():generated=model.generate(input_ids=ids,do_sample=False,max_new_tokens=768,use_cache=True)
answer=tok.decode(generated[0,ids.shape[1]:],skip_special_tokens=True).strip();(out/'answer.txt').write_text(answer,encoding='utf8')
report={'mode':a.mode,'seconds':round(time.perf_counter()-start,2),'input_tokens':int(ids.shape[1]),'output_tokens':int(generated.shape[1]-ids.shape[1])}
try:
 edits=json.loads(answer,object_pairs_hook=unique)
 if not isinstance(edits,dict) or set(edits)!=set(files):raise ValueError('expected both filenames')
 candidate={}
 for name,src in files.items():
  edit=edits[name]
  if not isinstance(edit,dict) or set(edit)!={'old','new'} or not all(isinstance(x,str) for x in edit.values()):raise ValueError('invalid edit schema')
  if not edit['old'] or edit['old']==edit['new'] or src.count(edit['old'])!=1:raise ValueError('nonunique, missing or unchanged edit')
  candidate[name]=src.replace(edit['old'],edit['new'],1)
 spec={'original':files,'candidate':candidate,'allowed':case['allowed']};(out/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False,indent=2),encoding='utf8')
 proc=subprocess.run(['dotnet',str(R/'experiments/round34/scope/bin/Debug/net9.0/Scope.dll'),str(out/'scope_input.json')],capture_output=True,timeout=30)
 if proc.returncode:raise ValueError('scope checker failed')
 scope=json.loads(proc.stdout.decode());(out/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
 if not all(v.get('scope') and v.get('api') for v in scope.values()):raise ValueError('scope or public API violation')
 dest=out/'candidate';dest.mkdir()
 for name,src in candidate.items():(dest/name).write_text(src,encoding='utf8')
 report['candidate_sha256']={name:hashlib.sha256((dest/name).read_bytes()).hexdigest() for name in files};report['status']='pending_review'
except (ValueError,KeyError,json.JSONDecodeError,subprocess.TimeoutExpired) as ex:report.update(status='rejected',reason=str(ex))
(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(a.mode,report['status'],report.get('reason',''),flush=True)
