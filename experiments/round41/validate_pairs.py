"""Compile paired fixtures and run their two combined Unity behavior checks."""
import argparse,concurrent.futures,importlib.util,json,pathlib
from types import SimpleNamespace
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
spec=importlib.util.spec_from_file_location('r22',R/'experiments/round22/run.py');e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e);e.HERE=H
cases=json.loads((H/'pairs.json').read_text(encoding='utf8'))
def prepare(mode):
 out=H/'validation'/mode;out.mkdir(parents=True,exist_ok=False)
 def one(c):
  sub=out/c['id'];sub.mkdir();return c['id'],e.compile_files(c,c['reference' if mode=='reference' else 'initial'],sub)
 with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:rows=dict(pool.map(one,cases))
 (out/'result.json').write_text(json.dumps({'cases':rows},indent=2),encoding='utf8');print(mode,{s:sum(r['status']==s for r in rows.values()) for s in set(r['status'] for r in rows.values())})
def check(mode):e.check(SimpleNamespace(folder=str(H/'validation'/mode),reviewed=True))
p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','check']);p.add_argument('--mode',choices=['reference','injected'],required=True);a=p.parse_args()
{'prepare':prepare,'check':check}[a.action](a.mode)
