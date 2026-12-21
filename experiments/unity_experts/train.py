"""Train sparse expert adapters on the local Qwen checkpoint, without changing it."""
import argparse, datetime, hashlib, json, pathlib, time
import torch
from peft import prepare_model_for_kbit_training
from safetensors.torch import load_file, save_file
from transformers import AutoTokenizer, BitsAndBytesConfig, Qwen3_5ForConditionalGeneration
from expert_layer import ExpertAdapter, expert_state, install

ROOT=pathlib.Path(__file__).resolve().parents[2]
BASE=ROOT/'models/Qwen3.5-9B-training'
DATA=ROOT/'training/round36_train.jsonl'
VALID=ROOT/'training/round4_validation.jsonl'
LAYERS=[7,15,23,31]

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--resume-experts',type=pathlib.Path)
    parser.add_argument('--routing',choices=['fixed','adaptive'],default='fixed')
    parser.add_argument('--mass',type=float,default=.75)
    args=parser.parse_args()
    if not 0 < args.mass <= 1: raise ValueError('mass must be in (0, 1]')
    label='unity-experts-adaptive-' if args.routing=='adaptive' else 'unity-experts-'
    out=ROOT/'training/runs'/(label+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    out.mkdir(parents=True,exist_ok=False)
    started=time.perf_counter(); torch.manual_seed(42)
    log={'status':'running','base_revision':'c202236235762e1c871ad0ccb60c8ee5ba337b9a','layers':LAYERS,
         'experts_per_layer':4,'routing':args.routing,'probability_mass':args.mass,'fixed_top_k':2,'rank':16,'epochs':1,'learning_rate':0.00005,
         'train_data':str(DATA),'train_sha256':hashlib.sha256(DATA.read_bytes()).hexdigest(),
         'validation_data':str(VALID),'steps':0,'validation':[]}
    def write(): (out/'progress.json').write_text(json.dumps(log,indent=2),encoding='utf8')
    write()
    try:
        records=lambda p:[json.loads(x)['messages'] for x in p.read_text(encoding='utf8').splitlines() if x.strip()]
        train,valid=records(DATA),records(VALID)
        tok=AutoTokenizer.from_pretrained(BASE,local_files_only=True)
        quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
        model=Qwen3_5ForConditionalGeneration.from_pretrained(BASE,local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
        model.config.use_cache=False
        model=prepare_model_for_kbit_training(model,use_gradient_checkpointing=True)
        install(model,LAYERS,rank=16,experts=4,top_k=2)
        if args.resume_experts:
            source=args.resume_experts.resolve(); state=load_file(str(source)); parameters=dict(model.named_parameters())
            expected={n for n,p in parameters.items() if p.requires_grad}
            if set(state)!=expected:raise ValueError('resume expert parameter inventory mismatch')
            with torch.no_grad():
                for name,value in state.items():parameters[name].copy_(value.to(parameters[name].device,dtype=parameters[name].dtype))
            log['resume_artifact_sha256']=hashlib.sha256(source.read_bytes()).hexdigest()
        for module in model.modules():
            if isinstance(module,ExpertAdapter):module.routing_mode=args.routing;module.probability_mass=args.mass
        trained=[(n,p) for n,p in model.named_parameters() if p.requires_grad]
        if not trained or any('.mlp.' not in n or not any(s in n for s in ('.router.','.down.','.up.')) for n,_ in trained):
            raise RuntimeError('unexpected trainable parameter inventory')
        log['trainable_parameters']=sum(p.numel() for _,p in trained);log['training_examples']=len(train);write()
        def encode(messages):
            prefix=tok.apply_chat_template(messages[:1],tokenize=False,add_generation_prompt=True,enable_thinking=False)
            full=tok.apply_chat_template(messages,tokenize=False,add_generation_prompt=False,enable_thinking=False)
            pre=tok(prefix,add_special_tokens=False)['input_ids']; ids=tok(full,add_special_tokens=False,return_tensors='pt').input_ids.to('cuda')
            if ids[0,:len(pre)].tolist()!=pre:raise ValueError('prompt prefix mismatch')
            labels=ids.clone();labels[:,:len(pre)]=-100
            if not (labels!=-100).any():raise ValueError('no answer tokens')
            return ids,labels
        def measure(stage):
            model.eval(); losses=[]
            with torch.no_grad():
                for m in valid:
                    ids,labels=encode(m);losses.append(float(model(input_ids=ids,labels=labels,use_cache=False).loss.cpu()))
            log['validation'].append({'stage':stage,'loss':losses});write();print(stage,losses,flush=True)
        measure('before')
        model.train(); optim=torch.optim.AdamW([p for _,p in trained],lr=log['learning_rate'])
        for m in train:
            ids,labels=encode(m);optim.zero_grad(set_to_none=True)
            loss=model(input_ids=ids,labels=labels,use_cache=False).loss
            if not torch.isfinite(loss):raise ValueError('non-finite loss')
            loss.backward();torch.nn.utils.clip_grad_norm_([p for _,p in trained],1.0);optim.step()
            log['steps']+=1;log['last_loss']=float(loss.detach().cpu());write();print('step',log['steps'],'loss',round(log['last_loss'],5),flush=True)
        measure('after')
        state=expert_state(model)
        if not state or not any('router' in n for n in state):raise RuntimeError('missing expert parameters')
        save_file(state,str(out/'experts.safetensors'))
        log['artifact_sha256']=hashlib.sha256((out/'experts.safetensors').read_bytes()).hexdigest()
        log['status']='completed'
    except Exception as exc:
        log['status']='failed';log['error']=repr(exc);raise
    finally:
        log['wall_seconds']=round(time.perf_counter()-started,2)
        log['peak_cuda_allocated_bytes']=torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None
        write();(out/'run.json').write_text(json.dumps(log,indent=2),encoding='utf8');print('run_folder:',out,flush=True)

if __name__=='__main__': main()
