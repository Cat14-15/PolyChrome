"""Regression probe on one fixed pre-existing case per 39th-round family."""
import argparse,importlib.util,json,pathlib
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
spec=importlib.util.spec_from_file_location('round39_eval',R/'experiments/round39/evaluate.py')
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)
selected={}
for case in e.cases:
 if case['id'].startswith('type_error_'):continue
 selected.setdefault(case['family'],case)
e.cases=list(selected.values())
if len(e.cases)!=8:raise ValueError('expected eight pre-existing families')
p=argparse.ArgumentParser();p.add_argument('action',choices=['generate','prepare','check']);p.add_argument('--trial',type=int,choices=[0,1],default=0);p.add_argument('--short',action='store_true');a=p.parse_args()
e.H=H/('behavior_probe_short' if a.short else 'behavior_probe');e.H.mkdir(parents=True,exist_ok=True)
def local_probe(path):
 path=path.resolve()
 if not path.is_relative_to(e.H):raise ValueError('probe path outside round40 workspace')
 return path
e.e.local=local_probe
original_load=e.load_trainable
e.load_trainable=lambda model,path:original_load(model,H/('runs/expert4_short/experts.safetensors' if a.short else 'runs/expert4/experts.safetensors'))
if a.action=='generate':
 (e.H/'cases.json').write_text(json.dumps([x['id'] for x in e.cases],indent=2),encoding='utf8')
 e.generate('expert4')
elif a.action=='prepare':e.prepare('expert4',a.trial)
else:e.check('expert4',a.trial)
