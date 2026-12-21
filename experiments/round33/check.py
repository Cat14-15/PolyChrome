import argparse,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;p=argparse.ArgumentParser();p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args();project=(H/'project').resolve();src=(project/'Assets/DalmaruIntro/Scripts').resolve();assert src.is_relative_to(H.resolve());cases=json.loads((H/'cases.json').read_text(encoding='utf8'));schedule=json.loads((H/'runs'/('schedule'+str(a.attempt)+'.json')).read_text(encoding='utf8'));original={c['target']:(src/c['target']).read_bytes() for c in cases};unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
if not (H/'unity_golden.log').exists() or 'R32_PASS' not in (H/'unity_golden.log').read_text(encoding='utf8',errors='replace'):raise RuntimeError('golden project check missing')
def run(log):
 t=time.perf_counter();p=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return {'exit':p.returncode,'passed':bool(re.search(r'^R32_PASS\s*$',text,re.M)),'failed':'R32_FAIL' in text,'compile_error':bool(re.search(r'error CS\d+',text)),'seconds':round(time.perf_counter()-t,2)}
try:
 for item in schedule:
  c=next(x for x in cases if x['id']==item['id'])
  for mode in item['order']:
   out=H/'runs'/mode/('attempt'+str(a.attempt));f=out/'result.json';d=json.loads(f.read_text(encoding='utf8'));row=d['cases'][c['id']]
   if row['status']!='pending_review' or row.get('carried'):continue
   target=src/c['target'];target.write_bytes(pathlib.Path(row['candidate']).read_bytes());res=run(out/c['id']/'unity.log');row['unity']=res;row['status']='pass' if res['passed'] else ('compile_fail' if res['compile_error'] else ('test_fail' if res['failed'] else 'unity_not_run'));target.write_bytes(original[c['target']]);f.write_text(json.dumps(d,indent=2,ensure_ascii=False),encoding='utf8');print(mode,c['id'],row['status'],flush=True)
finally:
 for n,x in original.items():(src/n).write_bytes(x)
res=run(H/'runs'/('restored'+str(a.attempt)+'.log'));(H/'runs'/('restore'+str(a.attempt)+'.json')).write_text(json.dumps(res,indent=2),encoding='utf8');print('restored',res,flush=True)
if not res['passed']:raise RuntimeError('project copy restore failed')
