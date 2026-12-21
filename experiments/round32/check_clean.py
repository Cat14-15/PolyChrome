import json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();target=(project/'Assets/DalmaruIntro/Scripts/PlayerProfile.cs').resolve();assert target.is_relative_to(H.resolve());case=json.loads((H/'cases_clean.json').read_text(encoding='utf8'))[0];out=H/'runs/baseline_clean/attempt0';report=json.loads((out/'result.json').read_text(encoding='utf8'));row=report['cases'][case['id']];original=target.read_bytes();unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
def run(name):
 log=out/(name+'.log');start=time.perf_counter();p=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return dict(exit=p.returncode,passed=bool(re.search(r'^R32_PASS\s*$',text,re.M)),failed='R32_FAIL' in text,compile_error=bool(re.search(r'error CS\d+',text)),seconds=round(time.perf_counter()-start,2))
try:
 target.write_bytes((H/'fixtures'/case['id']/case['target']).read_bytes());fault=run('fault');report['fault_validation']=fault;print('fault',fault,flush=True)
 if fault['passed'] or not fault['failed'] or fault['compile_error']:raise RuntimeError('fixture not clean behavioral failure')
 if row['status']=='pending_review':
  target.write_bytes(pathlib.Path(row['candidate']).read_bytes());r=run('candidate');row['unity']=r;row['status']='pass' if r['passed'] else ('compile_fail' if r['compile_error'] else ('test_fail' if r['failed'] else 'unity_not_run'));print('candidate',row['status'],flush=True)
finally:target.write_bytes(original)
clean=run('restored');report['restored_project_check']=clean;(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print('restored',clean,flush=True)
if not clean['passed']:raise RuntimeError('copy did not restore')
