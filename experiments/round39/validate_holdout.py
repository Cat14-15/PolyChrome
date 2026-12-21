"""Compile and validate the fixed reference and artificially broken cases."""
import argparse,concurrent.futures,importlib.util,json,pathlib
from types import SimpleNamespace
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
s=importlib.util.spec_from_file_location('r22',R/'experiments/round22/run.py');e=importlib.util.module_from_spec(s);s.loader.exec_module(e);e.HERE=H
cases=json.loads((H/'holdout_cases.json').read_text(encoding='utf8'))
def write(p,d):p.write_text(json.dumps(d,indent=2,ensure_ascii=False),encoding='utf8')
def prepare(mode):
 out=H/'validation'/mode;out.mkdir(parents=True,exist_ok=False)
 def run(c):
  sub=out/c['id'];sub.mkdir()
  return c['id'],e.compile_files(c,c['reference' if mode=='reference' else 'initial'],sub)
 rows={}
 with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
  for key,row in pool.map(run,cases):rows[key]=row;print(mode,key,row['status'],flush=True)
 write(out/'result.json',{'cases':rows})
def check(mode):e.check(SimpleNamespace(folder=str(H/'validation'/mode),reviewed=True))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','check']);p.add_argument('--mode',required=True,choices=['reference','injected']);a=p.parse_args()
 {'prepare':prepare,'check':check}[a.action](a.mode)
