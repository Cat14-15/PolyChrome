"""Compare new LoRA on previously observed baseline failures; exploratory only."""
import argparse,importlib.util,pathlib
from types import SimpleNamespace
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
spec=importlib.util.spec_from_file_location('round39_eval',R/'experiments/round39/evaluate.py')
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)
ids=['angler_AddLevel_02','kitchen_Owns_01','kitchen_StationFor_04','kitchen_CrateChar_01','type_error_05']
by_id={x['id']:x for x in e.cases};e.cases=[by_id[x] for x in ids]
p=argparse.ArgumentParser();p.add_argument('action',choices=['generate','prepare','check']);p.add_argument('--trial',type=int,choices=[0,1],default=0);p.add_argument('--phase2',action='store_true');a=p.parse_args()
e.H=H/('targeted_probe_phase2' if a.phase2 else 'targeted_probe');e.H.mkdir(parents=True,exist_ok=True)
def local_probe(path):
 path=path.resolve()
 if not path.is_relative_to(e.H):raise ValueError('outside probe workspace')
 return path
e.e.local=local_probe
original=e.PeftModel.from_pretrained
e.PeftModel=SimpleNamespace(from_pretrained=lambda model,path,is_trainable:original(model,H/('runs/lora_phase2/adapter' if a.phase2 else 'runs/lora/adapter'),is_trainable=is_trainable))
if a.action=='generate':e.generate('lora')
elif a.action=='prepare':e.prepare('lora',a.trial)
else:e.check('lora',a.trial)
