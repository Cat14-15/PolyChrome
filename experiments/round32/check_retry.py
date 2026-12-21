import json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();target=(project/'Assets/DalmaruIntro/Scripts/HangulComposer.cs').resolve();assert target.is_relative_to(H.resolve());out=H/'runs/retry/attempt1';report=json.loads((out/'result.json').read_text(encoding='utf8'));row=report['cases']['shift_key'];original=target.read_bytes();unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
def run(name):
 log=out/(name+'.log');t=time.perf_counter();p=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return dict(exit=p.returncode,passed=bool(re.search(r'^R32_PASS\s*$',text,re.M)),failed='R32_FAIL' in text,compile_error=bool(re.search(r'error CS\d+',text)),seconds=round(time.perf_counter()-t,2))
try:
 if row['status']=='pending_review':
  target.write_bytes(pathlib.Path(row['candidate']).read_bytes());x=run('shift_key');row['unity']=x;row['status']='pass' if x['passed'] else ('compile_fail' if x['compile_error'] else ('test_fail' if x['failed'] else 'unity_not_run'));print('shift retry',row['status'],flush=True)
finally:target.write_bytes(original)
report['restored_project_check']=run('restored');(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print('restored',report['restored_project_check'],flush=True)
if not report['restored_project_check']['passed']:raise RuntimeError('copy restore failed')
