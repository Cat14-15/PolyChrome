"""Matched fresh-base QLoRA / 4-expert / 10-expert training."""
import argparse,datetime,hashlib,json,pathlib,sys,time
import torch
import torch.nn.functional as F
from peft import LoraConfig,get_peft_model,prepare_model_for_kbit_training
from safetensors.torch import save_file,load_file
from transformers import AutoTokenizer,BitsAndBytesConfig,Qwen3_5ForConditionalGeneration

H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
sys.path.insert(0,str(R/'experiments/unity_experts'))
from gated_expert import install as install_four
from ten_experts import TenExpertAdapter,install as install_ten
DATA=H/'training.jsonl';BASE=R/'models/Qwen3.5-9B-training';LAYERS=[7,15,23,31]

class CpuEmbedding(torch.nn.Module):
 def __init__(self,embedding,device):
  super().__init__();self.embedding=embedding.to('cpu');self.output_device=device
 @property
 def weight(self):return self.embedding.weight
 def forward(self,ids):return self.embedding(ids.to('cpu')).to(self.output_device)

def main():
 p=argparse.ArgumentParser();p.add_argument('--mode',choices=['lora','expert4','expert10'],required=True);a=p.parse_args()
 out=H/'runs'/'gated';out.mkdir(parents=True,exist_ok=False);started=time.perf_counter();torch.manual_seed(42)
 log={'status':'running','mode':a.mode,'base_revision':'c202236235762e1c871ad0ccb60c8ee5ba337b9a','train_sha256':hashlib.sha256(DATA.read_bytes()).hexdigest(),'seed':42,'epochs':1,'learning_rate':5e-5,'steps':0,'output_limit_tokens':None}
 def write(): (out/'progress.json').write_text(json.dumps(log,indent=2),encoding='utf8')
 write()
 try:
  records=[json.loads(line)['messages'] for line in DATA.read_text(encoding='utf8').splitlines() if line.strip()]
  tokenizer=AutoTokenizer.from_pretrained(BASE,local_files_only=True)
  quant=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_compute_dtype=torch.bfloat16,bnb_4bit_use_double_quant=True)
  model=Qwen3_5ForConditionalGeneration.from_pretrained(BASE,local_files_only=True,quantization_config=quant,device_map={'':0},dtype=torch.bfloat16)
  model.config.use_cache=False;model=prepare_model_for_kbit_training(model,use_gradient_checkpointing=True)
  if a.mode=='lora':
   targets=r'.*language_model.*\.(q_proj|k_proj|v_proj|o_proj|in_proj_qkv|in_proj_z|out_proj|gate_proj|up_proj|down_proj)'
   model=get_peft_model(model,LoraConfig(r=2,lora_alpha=4,lora_dropout=0,target_modules=targets,task_type='CAUSAL_LM'))
   log['target_modules']=targets;log['rank']=2
  elif a.mode=='expert4':
   install_four(model,LAYERS,rank=16,experts=4,top_k=2)
   checkpoint=R/'experiments/round39/matched_runs_v3/expert4/experts.safetensors'
   saved=load_file(str(checkpoint));params=dict(model.named_parameters())
   expected={n for n,p in params.items() if p.requires_grad and '.mlp.gate.' not in n}
   if set(saved)!=expected:raise ValueError('expert checkpoint parameter mismatch')
   with torch.no_grad():
    for name,value in saved.items():params[name].copy_(value.to(params[name].device,dtype=params[name].dtype))
   log['gate_initial_bias']=-3.0;log['gate_initial_strength']=float(torch.sigmoid(torch.tensor(-3.0)));log['starting_checkpoint']=str(checkpoint);log['starting_checkpoint_sha256']=hashlib.sha256(checkpoint.read_bytes()).hexdigest()
   for layer in LAYERS:
    module=model.model.language_model.layers[layer].mlp
    module._round40_counts=torch.zeros(4,device=module.router.weight.device,dtype=torch.int64)
    original_route=module.route
    def measured_route(logits,original_route=original_route,module=module):
     indices,weights,chosen=original_route(logits)
     with torch.no_grad():module._round40_counts.add_(torch.bincount(indices[chosen].reshape(-1),minlength=4))
     return indices,weights,chosen
    module.route=measured_route
  else:
   install_ten(model,LAYERS,rank=16,probability_mass=.75)
   for module in model.modules():
    if isinstance(module,TenExpertAdapter):module.explore_new=True
  trainable=[(n,p) for n,p in model.named_parameters() if p.requires_grad]
  if not trainable:raise ValueError('no trainable parameters')
  log['trainable_parameters']=sum(x.numel() for _,x in trainable);log['training_records']=len(records);write()
  optim=torch.optim.AdamW([x for _,x in trainable],lr=log['learning_rate']);model.train()
  # Prompt positions are masked in the loss. Project only answer positions into
  # the 248k-token vocabulary to avoid allocating unused prompt logits.
  core=model.get_base_model() if a.mode=='lora' else model
  def answer_loss(ids,labels):
   hidden=core.model(input_ids=ids,use_cache=False).last_hidden_state
   target=labels[:,1:];mask=target.ne(-100)
   selected=hidden[:,:-1,:][mask]
   if selected.numel()==0:raise ValueError('no shifted answer tokens')
   logits=core.lm_head(selected).float()
   return F.cross_entropy(logits,target[mask],reduction='mean')
  for messages in records:
   prefix=tokenizer.apply_chat_template(messages[:1],tokenize=False,add_generation_prompt=True,enable_thinking=False)
   full=tokenizer.apply_chat_template(messages,tokenize=False,add_generation_prompt=False,enable_thinking=False)
   pre=tokenizer(prefix,add_special_tokens=False)['input_ids'];ids=tokenizer(full,add_special_tokens=False,return_tensors='pt').input_ids.to('cuda')
   if ids[0,:len(pre)].tolist()!=pre or ids.shape[1]>4096:raise ValueError('prompt mask or 4096 token limit failure')
   labels=ids.clone();labels[:,:len(pre)]=-100
   if not (labels!=-100).any():raise ValueError('no assistant tokens')
   optim.zero_grad(set_to_none=True)
   if log['steps']==0:
    model.eval()
    with torch.no_grad():
     reference=model(input_ids=ids,labels=labels,use_cache=False).loss.float()
     compact=answer_loss(ids,labels).float()
    diff=float((reference-compact).abs().cpu())
    log['answer_loss_abs_difference']=diff;write()
    if diff>0.001:raise ValueError('answer-only loss differs from reference')
    emb=core.model.language_model.embed_tokens;device=emb.weight.device
    core.model.language_model.embed_tokens=CpuEmbedding(emb,device)
    with torch.no_grad():offloaded=answer_loss(ids,labels).float()
    emb_diff=float((compact-offloaded).abs().cpu());log['cpu_embedding_loss_abs_difference']=emb_diff;write()
    if emb_diff>0.001:raise ValueError('CPU embedding differs from original')
    log['embedding_device']='cpu';write()
    model.train()
   loss=answer_loss(ids,labels)
   if not torch.isfinite(loss):raise ValueError('nonfinite loss')
   loss.backward();torch.nn.utils.clip_grad_norm_([x for _,x in trainable],1.0);optim.step()
   log['steps']+=1;log['last_loss']=float(loss.detach().cpu());write();print(a.mode,log['steps'],'/',len(records),'loss',round(log['last_loss'],4),flush=True)
  if a.mode=='lora':model.save_pretrained(out/'adapter')
  else:save_file({n:p.detach().cpu().contiguous() for n,p in trainable},str(out/'experts.safetensors'))
  if a.mode=='expert4':
   log['routing_counts_by_layer']={str(i):model.model.language_model.layers[i].mlp._round40_counts.cpu().tolist() for i in LAYERS}
   log['routing_note']='training forward counts include gradient-checkpoint recomputation; counts are relative, not inference measurements'
  if a.mode=='expert4':log['gate_biases']={str(i):float(model.model.language_model.layers[i].mlp.gate.bias.detach().float().cpu()[0]) for i in LAYERS}
  log['status']='completed'
 except Exception as e:log['status']='failed';log['error']=repr(e);raise
 finally:
  log['wall_seconds']=round(time.perf_counter()-started,2);log['peak_cuda_allocated_bytes']=torch.cuda.max_memory_allocated() if torch.cuda.is_available() else None
  write();(out/'run.json').write_text(json.dumps(log,indent=2),encoding='utf8');print('run:',out,flush=True)
if __name__=='__main__':main()
