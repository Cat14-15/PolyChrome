import json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();src=(project/'Assets/DalmaruIntro/Scripts').resolve();assert src.is_relative_to(H.resolve())
cases=json.loads((H/'cases.json').read_text(encoding='utf8'));before=json.loads((H/'runs/fault_validation/result.json').read_text(encoding='utf8'))
if not before['restored']['passed'] or any(not before[c['id']]['failed'] for c in cases):raise RuntimeError('fixture validation incomplete')
runroot=H/'runs/baseline/attempt0';report=json.loads((runroot/'result.json').read_text(encoding='utf8'));unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe';original={c['target']:(src/c['target']).read_bytes() for c in cases}
def run(log):
 t=time.perf_counter();p=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return dict(exit=p.returncode,passed=bool(re.search(r'^R32_PASS\s*$',text,re.M)),failed='R32_FAIL' in text,compile_error=bool(re.search(r'error CS\d+',text)),seconds=round(time.perf_counter()-t,2))
try:
 for c in cases:
  row=report['cases'][c['id']]
  if row['status']!='pending_review':continue
  if not row.get('selected_correct'):row['status']='wrong_location';continue
  target=src/c['target'];target.write_bytes(pathlib.Path(row['candidate']).read_bytes());result=run(runroot/c['id']/'unity.log');row['unity']=result;row['status']='pass' if result['passed'] else ('compile_fail' if result['compile_error'] else ('test_fail' if result['failed'] else 'unity_not_run'));target.write_bytes(original[c['target']]);(runroot/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(c['id'],row['status'],flush=True)
finally:
 for n,b in original.items():(src/n).write_bytes(b)
clean=run(runroot/'restored.log');report['restored_project_check']=clean;(runroot/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print('restored project',clean,flush=True)
if not clean['passed']:raise RuntimeError('copy did not return to verified source state')
