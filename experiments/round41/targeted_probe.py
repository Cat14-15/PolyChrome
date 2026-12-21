"""Exploratory probe of five previously observed base failures."""
import argparse,importlib.util,pathlib
from safetensors.torch import load_file
import torch
from gated_expert import install
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
spec=importlib.util.spec_from_file_location('round39_eval',R/'experiments/round39/evaluate.py')
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)
IDS=['angler_AddLevel_02','kitchen_Owns_01','kitchen_StationFor_04','kitchen_CrateChar_01','type_error_05']
by_id={x['id']:x for x in e.cases};e.cases=[by_id[x] for x in IDS]
e.H=H/'targeted_probe';e.H.mkdir(parents=True,exist_ok=True)
def local_probe(path):
 path=path.resolve()
 if not path.is_relative_to(e.H):raise ValueError('outside probe workspace')
 return path
e.e.local=local_probe
e.install_four=install
def load(model,path):
 state=load_file(str(H/'runs/gated/experts.safetensors'));params=dict(model.named_parameters())
 expected={n for n in params if '.mlp.' in n and any(x in n for x in ('.router.','.down.','.up.','.gate.'))}
 if set(state)!=expected:raise ValueError('checkpoint mismatch')
 with torch.no_grad():
  for n,v in state.items():params[n].copy_(v.to(params[n].device,dtype=params[n].dtype))
e.load_trainable=load
p=argparse.ArgumentParser();p.add_argument('action',choices=['generate','prepare','check']);p.add_argument('--trial',type=int,choices=[0,1],default=0);a=p.parse_args()
if a.action=='generate':e.generate('expert4')
elif a.action=='prepare':e.prepare('expert4',a.trial)
else:e.check('expert4',a.trial)
