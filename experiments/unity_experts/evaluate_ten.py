"""Compare 4- and 10-expert checkpoints on the same NF4 base model."""
import argparse, importlib.util, json, pathlib, subprocess, time
from types import SimpleNamespace
import torch
from safetensors.torch import load_file
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration
from expert_layer import ExpertAdapter, install as install_four
from ten_experts import TenExpertAdapter, install as install_ten

H=pathlib.Path(__file__).resolve().parent; R=H.parents[1]; LAYERS=[7,15,23,31]
spec=importlib.util.spec_from_file_location('round35',R/'experiments/round35/run.py');r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r);r.engine.HERE=H
def write(path,obj):path.write_text(json.dumps(obj,indent=2,ensure_ascii=False),encoding='utf8')

def load_params(model,state):
    params=dict(model.named_parameters())
    expected={n for n in params if '.mlp.' in n and any(s in n for s in ('.router.','.down.','.up.'))}
    if set(state)!=expected:raise ValueError('expert artifact parameter mismatch')
    with torch.no_grad():
        for n,v in state.items():params[n].copy_(v.to(params[n].device,dtype=params[n].dtype))

def generate(old_path,new_path,attempt):
    torch.manual_seed(42);root=H/'ten_runs';root.mkdir(exist_ok=True);reports={}
    for mode in ('old4','new10'):
        folder=root/mode/('attempt'+str(attempt));folder.mkdir(parents=True,exist_ok=False);reports[mode]={'cases':{}}
    tok=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
    q=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
    model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=q,device_map={'':0},dtype=torch.bfloat16)
    stack=model.model.language_model.layers
    install_four(model,LAYERS,rank=16,experts=4,top_k=2);load_params(model,load_file(str(old_path)))
    old=[stack[i].mlp for i in LAYERS]
    for i,m in zip(LAYERS,old):stack[i].mlp=m.base
    install_ten(model,LAYERS,rank=16,probability_mass=.75);load_params(model,load_file(str(new_path)))
    new=[stack[i].mlp for i in LAYERS];model.eval()
    for case in r.cases:
        id=case['id'];name=id+'.cs'
        for mode,modules in (('old4',old),('new10',new)):
            folder=root/mode/('attempt'+str(attempt));prior=None
            if attempt:
                prior=json.loads((root/mode/'attempt0/result.json').read_text(encoding='utf8'))['cases'][id]
                if prior['status']=='pass' and prior.get('scope_ok'):
                    reports[mode]['cases'][id]=dict(prior,carried=True);write(folder/'result.json',reports[mode]);continue
            source=prior.get('files',{}).get(name,case['initial']) if prior else case['initial']
            prompt='Repair the C# source for the request with the smallest change. Preserve API and unrelated code. Return only JSON with exactly two string keys old and new. old must be an exact unique contiguous substring of the source. new is its complete replacement.\nRequest: '+case['request']+'\nSource:\n'+source
            if prior:prompt+='\nActual previous failure: '+prior.get('diagnostic','')[:1200]+'\nRepair the current candidate.'
            prompt+='\nR22_OUTPUT_JSON:'
            for i,m in zip(LAYERS,modules):
                stack[i].mlp=m;m.enabled=True;m.minimum_experts=(4 if mode=='old4' else 10) if attempt else 1
                if isinstance(m,ExpertAdapter):m.routing_mode='adaptive';m.probability_mass=.75
                if isinstance(m,TenExpertAdapter):m.probability_mass=.75;m.explore_new=False;m.expert_counts=None
                m.track_routing=True;m.routing_counts=None
            sub=folder/id;sub.mkdir();(sub/'prompt.txt').write_text(prompt,encoding='utf8');start=time.perf_counter()
            try:
                chat=tok.apply_chat_template([{'role':'user','content':prompt}],tokenize=False,add_generation_prompt=True,enable_thinking=False)
                ids=tok(chat,return_tensors='pt',add_special_tokens=False).input_ids.to('cuda')
                with torch.inference_mode():out=model.generate(input_ids=ids,do_sample=False,max_new_tokens=256,use_cache=True)
                answer=tok.decode(out[0,ids.shape[1]:],skip_special_tokens=True).strip();(sub/'answer.txt').write_text(answer,encoding='utf8')
                patch=r.b.parser.strict_json(answer)
                if set(patch)!={'old','new'} or not all(isinstance(x,str) for x in patch.values()) or not patch['old'] or patch['old']==patch['new'] or source.count(patch['old'])!=1:raise ValueError('invalid, non-unique, or unchanged patch')
                candidate=source.replace(patch['old'],patch['new'],1)
                write(sub/'scope_input.json',{'original':{name:case['initial']},'candidate':{name:candidate},'allowed':[name+'|'+r.targets[id]]})
                p=subprocess.run(['dotnet',str(R/'experiments/round34/scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=r.engine.FLAGS)
                if p.returncode:raise ValueError('scope checker failure')
                scope=json.loads(p.stdout.decode());write(sub/'scope.json',scope)
                if not all(v['scope'] and v['api'] for v in scope.values()):raise ValueError('scope or API violation')
                row=r.engine.compile_files(case,{name:candidate},sub);row['scope_ok']=True
            except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row={'status':'rejected','diagnostic':str(e),'files':{name:source},'scope_ok':False}
            row['routing_counts']=[m.routing_counts.cpu().tolist() if m.routing_counts is not None else None for m in modules]
            row['expert_counts']=[m.expert_counts.cpu().tolist() if isinstance(m,TenExpertAdapter) and m.expert_counts is not None else None for m in modules]
            row['seconds']=round(time.perf_counter()-start,3);reports[mode]['cases'][id]=row;write(folder/'result.json',reports[mode]);print(mode,id,row['status'],flush=True)

def check(mode,attempt):r.engine.check(SimpleNamespace(folder=str(H/'ten_runs'/mode/('attempt'+str(attempt))),reviewed=True))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('action',choices=['generate','check']);p.add_argument('--old',type=pathlib.Path);p.add_argument('--new',type=pathlib.Path);p.add_argument('--mode',choices=['old4','new10']);p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args()
    if a.action=='check':check(a.mode,a.attempt)
    elif a.old and a.new:generate(a.old.resolve(),a.new.resolve(),a.attempt)
    else:p.error('--old and --new required')
