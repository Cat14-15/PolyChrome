import argparse, importlib.util, json, pathlib, re, subprocess, time
from types import SimpleNamespace

H=pathlib.Path(__file__).resolve().parent; R=H.parents[1]
def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
b=load('r32',R/'experiments/round32/baseline.py'); engine=load('r22',R/'experiments/round22/run.py');engine.HERE=H
cases=json.loads((H/'cases.json').read_text(encoding='utf8'))
targets={'flush':'HangulComposer.Flush','pair':'PairTool.Pair','split':'SplitTool.Split','mood_next':'MoodTool.NextInMood','mood_first':'FirstMoodTool.FirstInMood','bits':'BitsTool.Bits'}
def save(path,obj):path.write_text(json.dumps(obj,indent=2,ensure_ascii=False),encoding='utf8')
def setup(mode):
 out=H/'runs'/mode/'attempt0';out.mkdir(parents=True,exist_ok=False);report={'cases':{}}
 for c in cases:
  sub=out/c['id'];sub.mkdir();name=c['id']+'.cs';text=c['reference' if mode=='reference' else 'initial']
  report['cases'][c['id']]=engine.compile_files(c,{name:text},sub)
 save(out/'result.json',report)
def generate(mode,attempt):
 out=H/'runs'/mode/('attempt'+str(attempt));out.mkdir(parents=True,exist_ok=True);f=out/'result.json';report=json.loads(f.read_text(encoding='utf8')) if f.exists() else {'cases':{}}
 for c in cases:
  id=c['id'];name=id+'.cs'
  if id in report['cases']:continue
  prior=None
  if attempt:
   prior=json.loads((out.parent/'attempt0/result.json').read_text(encoding='utf8'))['cases'][id]
   if prior['status']=='pass' and prior.get('scope_ok'): report['cases'][id]=dict(prior,carried=True);save(f,report);continue
  sub=out/id;sub.mkdir();started=time.perf_counter();source=prior.get('files',{}).get(name,c['initial']) if prior else c['initial']
  feedback=prior.get('diagnostic','')[:1200] if prior else ''
  prompt='Repair the C# source for the request with the smallest change. Preserve API and unrelated code. Return only JSON with exactly two string keys old and new. old must be an exact unique contiguous substring of the source. new is its complete replacement.\nRequest: '+c['request']+'\nSource:\n'+source
  if prior:prompt+='\nActual previous failure: '+feedback+'\nRepair the current candidate.'
  if mode=='structured':
   prompt+='\nBefore choosing the edit, systematically check each requirement against the code, trace normal and boundary cases, then check the candidate against all requirements. On retry identify why the previous edit failed and change the responsible logic rather than repeating it.'
  try:
   patch=b.infer(prompt,sub/'edit',['old','new'])
   if set(patch)!={'old','new'} or not all(isinstance(x,str) for x in patch.values()) or not patch['old'] or patch['old']==patch['new'] or source.count(patch['old'])!=1:raise ValueError('invalid, non-unique, or unchanged patch')
   candidate=source.replace(patch['old'],patch['new'],1)
   scope={'original':{name:c['initial']},'candidate':{name:candidate},'allowed':[name+'|'+targets[id]]};save(sub/'scope_input.json',scope)
   p=subprocess.run(['dotnet',str(R/'experiments/round34/scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=engine.FLAGS)
   if p.returncode:raise ValueError('scope checker failure')
   checked=json.loads(p.stdout.decode());save(sub/'scope.json',checked)
   if not all(v['scope'] and v['api'] for v in checked.values()):raise ValueError('scope or API violation')
   row=engine.compile_files(c,{name:candidate},sub);row['scope_ok']=True
  except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row={'status':'rejected','diagnostic':str(e),'files':{name:source},'scope_ok':False}
  row['wall_seconds']=round(time.perf_counter()-started,3);report['cases'][id]=row;save(f,report);print(mode,attempt,id,row['status'],flush=True)
def check(mode,attempt):
 engine.check(SimpleNamespace(folder=str(H/'runs'/mode/('attempt'+str(attempt))),reviewed=True))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('action',choices=['setup','generate','check']);p.add_argument('--mode',required=True,choices=['reference','injected','direct','structured']);p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args()
 {'setup':lambda:setup(a.mode),'generate':lambda:generate(a.mode,a.attempt),'check':lambda:check(a.mode,a.attempt)}[a.action]()
