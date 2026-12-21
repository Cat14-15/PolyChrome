"""Base versus gated expert on the previously used Dalmaru two-file task."""
import argparse,hashlib,json,pathlib,re,subprocess,time
import torch
from safetensors.torch import load_file
from transformers import AutoTokenizer,BitsAndBytesConfig,Qwen3_5ForConditionalGeneration
from gated_expert import install
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];OLD=R/'experiments/round32'
NAMES=['HangulComposer.cs','PlayerProfile.cs']
def write(path,data):path.write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8')
def unique(pairs):
 d={}
 for k,v in pairs:
  if k in d:raise ValueError('duplicate key')
  d[k]=v
 return d
def inputs():
 root=OLD/'search_index/character_two_file/DalmaruIntro/Scripts'
 files={n:(root/n).read_text(encoding='utf-8-sig') for n in NAMES}
 case=json.loads((OLD/'case_multi.json').read_text(encoding='utf8'))
 return files,case
def generate(mode):
 out=H/'evaluation'/mode;out.mkdir(parents=True,exist_ok=False)
 files,case=inputs()
 prompt=('Fix both supplied C# files according to the request. Preserve unrelated code and public APIs. '
         'Return only JSON mapping each filename to an object with old and new strings; each old must occur exactly once.\nRequest: '
         +case['request']+'\nFiles: '+json.dumps(files,ensure_ascii=False))
 (out/'prompt.txt').write_text(prompt,encoding='utf8')
 tokenizer=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
 quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
 model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
 if mode=='gated':
  install(model,[7,15,23,31],rank=16,experts=4,top_k=2)
  state=load_file(str(H/'runs/gated/experts.safetensors'));params=dict(model.named_parameters())
  expected={n for n in params if '.mlp.' in n and any(x in n for x in ('.router.','.down.','.up.','.gate.'))}
  if set(state)!=expected:raise ValueError('checkpoint mismatch')
  with torch.no_grad():
   for n,v in state.items():params[n].copy_(v.to(params[n].device,dtype=params[n].dtype))
 model.eval();chat=tokenizer.apply_chat_template([{'role':'user','content':prompt}],tokenize=False,add_generation_prompt=True,enable_thinking=False)
 ids=tokenizer(chat,return_tensors='pt',add_special_tokens=False).input_ids.to('cuda');start=time.perf_counter()
 if ids.shape[1]+768>4096:raise ValueError('context budget exceeded')
 bypass_equal=None
 if mode=='gated':
  layers=model.model.language_model.layers;selected=[7,15,23,31];wrappers=[layers[i].mlp for i in selected]
  for wrapper in wrappers:wrapper.enabled=False
  with torch.inference_mode():
   h=model.model(input_ids=ids[:,:64],use_cache=False).last_hidden_state
   bypass=model.lm_head(h[:,-1:]).float()
   for i,wrapper in zip(selected,wrappers):layers[i].mlp=wrapper.base
   h=model.model(input_ids=ids[:,:64],use_cache=False).last_hidden_state
   original=model.lm_head(h[:,-1:]).float()
  for i,wrapper in zip(selected,wrappers):layers[i].mlp=wrapper;wrapper.enabled=True
  bypass_equal=torch.equal(bypass,original)
  if not bypass_equal:raise ValueError('disabled gate does not reproduce original logits exactly')
 with torch.inference_mode():generated=model.generate(input_ids=ids,do_sample=False,max_new_tokens=768,use_cache=True)
 answer=tokenizer.decode(generated[0,ids.shape[1]:],skip_special_tokens=True).strip();(out/'answer.txt').write_text(answer,encoding='utf8')
 report={'mode':mode,'seconds':round(time.perf_counter()-start,2),'input_tokens':int(ids.shape[1]),'output_tokens':int(generated.shape[1]-ids.shape[1]),'bypass_logits_exact':bypass_equal}
 try:
  edits=json.loads(answer,object_pairs_hook=unique)
  if not isinstance(edits,dict) or set(edits)!=set(NAMES):raise ValueError('expected both filenames')
  candidate={}
  for name in NAMES:
   edit=edits[name];src=files[name]
   if not isinstance(edit,dict) or set(edit)!={'old','new'} or not all(isinstance(x,str) for x in edit.values()):raise ValueError('invalid edit schema')
   if not edit['old'] or edit['old']==edit['new'] or src.count(edit['old'])!=1:raise ValueError('nonunique, missing or unchanged edit')
   candidate[name]=src.replace(edit['old'],edit['new'],1)
  spec={'original':files,'candidate':candidate,'allowed':case['allowed']};write(out/'scope_input.json',spec)
  proc=subprocess.run(['dotnet',str(R/'experiments/round34/scope/bin/Debug/net9.0/Scope.dll'),str(out/'scope_input.json')],capture_output=True,timeout=30)
  if proc.returncode:raise ValueError('scope checker failed')
  scope=json.loads(proc.stdout.decode());write(out/'scope.json',scope)
  if not all(v.get('scope') and v.get('api') for v in scope.values()):raise ValueError('scope or public API violation')
  target=out/'candidate';target.mkdir()
  for name,src in candidate.items():(target/name).write_text(src,encoding='utf8')
  report['candidate_sha256']={n:hashlib.sha256((target/n).read_bytes()).hexdigest() for n in NAMES};report['status']='pending_review'
 except (ValueError,KeyError,json.JSONDecodeError,subprocess.TimeoutExpired) as ex:report.update(status='rejected',reason=str(ex))
 write(out/'result.json',report);print(mode,report['status'],report.get('reason',''),flush=True)
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--mode',choices=['base','gated'],required=True);a=p.parse_args();generate(a.mode)
