"""Compare fixed and adaptive routing with identical trained expert weights."""
import argparse, importlib.util, json, pathlib, shutil, subprocess, time
from types import SimpleNamespace
import torch
from safetensors.torch import load_file
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration
from expert_layer import ExpertAdapter, install

H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
spec=importlib.util.spec_from_file_location('round35',R/'experiments/round35/run.py');r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
r.engine.HERE=H
def write(path,obj):path.write_text(json.dumps(obj,indent=2,ensure_ascii=False),encoding='utf8')
def setup():
    p=H/'project';p.mkdir(parents=True,exist_ok=False)
    for name in ('Assets','Packages','ProjectSettings'):shutil.copytree(R/'experiments/round35/project'/name,p/name)
def generate(artifact,attempt):
    torch.manual_seed(42);root=H/'routing_runs';root.mkdir(exist_ok=True)
    reports={}
    for mode in ('fixed','adaptive'):
        folder=root/mode/('attempt'+str(attempt));folder.mkdir(parents=True,exist_ok=False);reports[mode]={'cases':{}}
    tok=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
    q=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
    model=Qwen3_5ForConditionalGeneration.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True,quantization_config=q,device_map={'':0},dtype=torch.bfloat16)
    install(model,[7,15,23,31],rank=16,experts=4,top_k=2)
    modules=[m for m in model.modules() if isinstance(m,ExpertAdapter)]
    saved=load_file(str(artifact));params=dict(model.named_parameters())
    expected={n for n in params if '.mlp.' in n and any(s in n for s in ('.router.','.down.','.up.'))}
    if set(saved)!=expected:raise ValueError('expert artifact does not match installed model')
    with torch.no_grad():
        for n,v in saved.items():params[n].copy_(v.to(params[n].device,dtype=params[n].dtype))
    model.eval()
    for case in r.cases:
        id=case['id'];name=id+'.cs'
        for mode in ('fixed','adaptive'):
            folder=root/mode/('attempt'+str(attempt));prior=None
            if attempt:
                prior=json.loads((root/mode/'attempt0/result.json').read_text(encoding='utf8'))['cases'][id]
                if prior['status']=='pass' and prior.get('scope_ok'):
                    reports[mode]['cases'][id]=dict(prior,carried=True);write(folder/'result.json',reports[mode]);continue
            source=prior.get('files',{}).get(name,case['initial']) if prior else case['initial']
            prompt='Repair the C# source for the request with the smallest change. Preserve API and unrelated code. Return only JSON with exactly two string keys old and new. old must be an exact unique contiguous substring of the source. new is its complete replacement.\nRequest: '+case['request']+'\nSource:\n'+source
            if prior:prompt+='\nActual previous failure: '+prior.get('diagnostic','')[:1200]+'\nRepair the current candidate.'
            prompt+='\nR22_OUTPUT_JSON:'
            for m in modules:
                m.enabled=True;m.routing_mode=mode;m.probability_mass=.75;m.minimum_experts=4 if attempt and mode=='adaptive' else 1
                m.track_routing=True;m.routing_counts=None
            sub=folder/id;sub.mkdir();(sub/'prompt.txt').write_text(prompt,encoding='utf8');start=time.perf_counter()
            try:
                chat=tok.apply_chat_template([{'role':'user','content':prompt}],tokenize=False,add_generation_prompt=True,enable_thinking=False)
                ids=tok(chat,return_tensors='pt',add_special_tokens=False).input_ids.to('cuda')
                with torch.inference_mode(): out=model.generate(input_ids=ids,do_sample=False,max_new_tokens=256,use_cache=True)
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
            row['seconds']=round(time.perf_counter()-start,3);reports[mode]['cases'][id]=row;write(folder/'result.json',reports[mode]);print(mode,id,row['status'],flush=True)
def check(mode,attempt):r.engine.check(SimpleNamespace(folder=str(H/'routing_runs'/mode/('attempt'+str(attempt))),reviewed=True))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('action',choices=['setup','generate','check']);p.add_argument('--artifact',type=pathlib.Path);p.add_argument('--mode',choices=['fixed','adaptive']);p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args()
    if a.action=='setup':setup()
    elif a.action=='check':check(a.mode,a.attempt)
    elif a.artifact:generate(a.artifact.resolve(),a.attempt)
    else:p.error('--artifact required')
