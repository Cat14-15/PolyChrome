"""Two-seed matched evaluation on project-separated development variants."""
import argparse,concurrent.futures,importlib.util,json,pathlib,re,subprocess,sys,time
from types import SimpleNamespace
import torch
from peft import PeftModel
from safetensors.torch import load_file
from transformers import AutoTokenizer,BitsAndBytesConfig,Qwen3_5ForConditionalGeneration
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];sys.path.insert(0,str(R/'experiments/unity_experts'))
from expert_layer import install as install_four
from ten_experts import install as install_ten
s=importlib.util.spec_from_file_location('r22',R/'experiments/round22/run.py');e=importlib.util.module_from_spec(s);s.loader.exec_module(e);e.HERE=H
cases=json.loads((H/'holdout_cases.json').read_text(encoding='utf8'))
type_diagnostics=json.loads((H/'validation_type/injected/result.json').read_text(encoding='utf8'))['cases']
def write(p,obj):p.write_text(json.dumps(obj,ensure_ascii=False,indent=2),encoding='utf8')
def strict_json(text):
 def unique(pairs):
  out={}
  for k,v in pairs:
   if k in out:raise ValueError('duplicate key')
   out[k]=v
  return out
 return json.loads(text,object_pairs_hook=unique)
def load_trainable(model,path):
 state=load_file(str(path));params=dict(model.named_parameters())
 expected={n for n in params if '.mlp.' in n and any(x in n for x in ('.router.','.down.','.up.'))}
 if set(state)!=expected:raise ValueError('checkpoint parameter mismatch')
 with torch.no_grad():
  for n,v in state.items():params[n].copy_(v.to(params[n].device,dtype=params[n].dtype))
def generate(mode):
 root=H/'evaluation'/mode;run_start=time.perf_counter()
 for trial in (0,1):(root/f'trial{trial}').mkdir(parents=True,exist_ok=True)
 torch.manual_seed(42);tokenizer=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
 quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
 model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
 if mode=='lora':model=PeftModel.from_pretrained(model,H/'matched_runs_v3/lora/adapter',is_trainable=False)
 elif mode=='expert4':install_four(model,[7,15,23,31],rank=16,experts=4,top_k=2);load_trainable(model,H/'matched_runs_v3/expert4/experts.safetensors')
 elif mode=='expert10':install_ten(model,[7,15,23,31],rank=16,probability_mass=.75);load_trainable(model,H/'matched_runs_v3/expert10/experts.safetensors')
 model.eval();reports={t:(json.loads((root/f'trial{t}'/'result.json').read_text(encoding='utf8')) if (root/f'trial{t}'/'result.json').exists() else {'cases':{}}) for t in (0,1)}
 for c in cases:
  names=list(c['initial']);name=c['id']
  prompt='Fix the supplied C# files for the request. Preserve public APIs and unrelated code. Return only one valid JSON object mapping every supplied filename to its complete corrected source.\nRequest: '+c['request']+'\nFiles: '+json.dumps(c['initial'],ensure_ascii=False)
  if c.get('compiler_diagnostic'):
   diagnostic=type_diagnostics[name]
   if diagnostic['status']!='compile_fail':raise ValueError('type error case was not validated')
   message=diagnostic['diagnostic'].replace('\\','/')
   message=re.sub(r'(?:[A-Za-z]:)?[^\s\n]*?/([^/\s]+\.cs\(\d+,\d+\):)',r'\1',message)
   prompt+='\nActual diagnostic from the current code:\n'+message[:1500]
  for trial in (0,1):
   folder=root/f'trial{trial}'
   if name in reports[trial]['cases']:continue
   sub=folder/name;sub.mkdir(exist_ok=True);(sub/'prompt.txt').write_text(prompt,encoding='utf8');start=time.perf_counter();metrics={}
   try:
    messages=[{'role':'user','content':prompt}];chat=tokenizer.apply_chat_template(messages,tokenize=False,add_generation_prompt=True,enable_thinking=False)
    ids=tokenizer(chat,return_tensors='pt',add_special_tokens=False).input_ids.to('cuda');torch.manual_seed(42+trial)
    generation_start=time.perf_counter()
    with torch.inference_mode():out=model.generate(input_ids=ids,do_sample=True,temperature=.2,top_p=.95,max_new_tokens=512,use_cache=True)
    metrics={'generation_seconds':round(time.perf_counter()-generation_start,3),'input_tokens':int(ids.shape[1]),'output_tokens':int(out.shape[1]-ids.shape[1])}
    answer=tokenizer.decode(out[0,ids.shape[1]:],skip_special_tokens=True).strip();(sub/'answer.txt').write_text(answer,encoding='utf8')
    files=strict_json(answer)
    if not isinstance(files,dict) or set(files)!=set(names) or not all(isinstance(x,str) for x in files.values()):raise ValueError('invalid filenames or format')
    if files==c['initial']:raise ValueError('unchanged patch')
    # Reject code execution capabilities unrelated to these small data-only tasks.
    prohibited=r'(?i)\b(?:unsafe|extern|DllImport|Process|Environment|Reflection|Assembly|Activator|System\s*\.\s*(?:IO|Net|Diagnostics|Runtime|Threading))\b'
    if any(re.search(prohibited,src) for src in files.values()):raise ValueError('candidate contains unrelated execution capability')
    # All tasks are bounded mapping/state updates requiring no method calls or
    # loops. Restrict executable surface before loading generated code in Unity.
    method=c['allowed'][0].rsplit('.',1)[-1]
    for src in files.values():
     calls=re.findall(r'\b([A-Za-z_]\w*)\s*\(',src)
     if any(x not in (method,'if','switch') for x in calls) or calls.count(method)!=1:
      raise ValueError('candidate exceeds bounded data-only execution policy')
    row={'status':'generated','files':files}
   except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as ex:row={'status':'rejected','diagnostic':str(ex),'files':c['initial'],'scope_ok':False}
   row['metrics']=metrics;row['seconds']=round(time.perf_counter()-start,3);reports[trial]['cases'][name]=row;write(folder/'result.json',reports[trial]);print(mode,trial,name,row['status'],flush=True)
 write(root/'run.json',{'mode':mode,'generation_wall_seconds_this_run':round(time.perf_counter()-run_start,3),
                       'peak_cuda_allocated_bytes':torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None,
                       'trials':2,'temperature':.2,'top_p':.95,'output_limit':512})
def prepare(mode,trial):
 folder=H/'evaluation'/mode/f'trial{trial}';f=folder/'result.json';report=json.loads(f.read_text(encoding='utf8'))
 if set(report['cases'])!={c['id'] for c in cases}:raise ValueError('generation is incomplete')
 def process(c):
  name=c['id'];old=report['cases'][name];sub=folder/name
  if old['status']!='generated':return name,old
  try:
   files=old['files']
   # The execution policy excludes unbounded control flow before Unity loads code.
   if any(re.search(r'\b(?:while|for|foreach|do|goto)\b', src) for src in files.values()):
    raise ValueError('candidate exceeds bounded data-only execution policy')
   write(sub/'scope_input.json',{'original':c['initial'],'candidate':files,'allowed':c['allowed']})
   p=subprocess.run(['dotnet',str(R/'experiments/round34/scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=e.FLAGS)
   if p.returncode:raise ValueError('scope checker failure')
   scope=json.loads(p.stdout.decode());write(sub/'scope.json',scope)
   if not all(v['scope'] and v['api'] for v in scope.values()):raise ValueError('scope or API violation')
   row=e.compile_files(c,files,sub);row['scope_ok']=True
  except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as ex:row={'status':'rejected','diagnostic':str(ex),'files':c['initial'],'scope_ok':False}
  row['metrics']=old.get('metrics',{});row['generation_elapsed_seconds']=old.get('seconds');return name,row
 with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
  for name,row in pool.map(process,cases):
   report['cases'][name]=row;write(f,report);print(mode,trial,name,row['status'],flush=True)
def check(mode,trial):e.check(SimpleNamespace(folder=str(H/'evaluation'/mode/f'trial{trial}'),reviewed=True))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('action',choices=['generate','prepare','check']);p.add_argument('--mode',choices=['base','lora','expert4','expert10'],required=True);p.add_argument('--trial',type=int,choices=[0,1],default=0);a=p.parse_args()
 if a.action=='generate':generate(a.mode)
 elif a.action=='prepare':prepare(a.mode,a.trial)
 else:check(a.mode,a.trial)
