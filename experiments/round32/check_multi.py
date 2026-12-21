import json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();src=(project/'Assets/DalmaruIntro/Scripts').resolve();assert src.is_relative_to(H.resolve());out=H/'runs/multi/attempt0';report=json.loads((out/'result.json').read_text(encoding='utf8'));names=['HangulComposer.cs','PlayerProfile.cs'];original={n:(src/n).read_bytes() for n in names};unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
def run(label):
 log=out/(label+'.log');t=time.perf_counter();p=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return dict(exit=p.returncode,passed=bool(re.search(r'^R32_PASS\s*$',text,re.M)),failed='R32_FAIL' in text,compile_error=bool(re.search(r'error CS\d+',text)),seconds=round(time.perf_counter()-t,2))
try:
 for n in names:(src/n).write_bytes((H/'search_index/character_two_file/DalmaruIntro/Scripts'/n).read_bytes())
 report['initial_check']=run('initial');print('initial',report['initial_check'],flush=True)
 if report['initial_check']['passed'] or not report['initial_check']['failed'] or report['initial_check']['compile_error']:raise RuntimeError('initial did not fail behaviorally')
 if report['status']=='pending_review':
  for n in names:(src/n).write_bytes((out/'candidate'/n).read_bytes())
  x=run('candidate');report['candidate_check']=x;report['status']='pass' if x['passed'] else 'failed';print('candidate',report['status'],flush=True)
finally:
 for n in names:(src/n).write_bytes(original[n])
report['restored_check']=run('restored');(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print('restored',report['restored_check'],flush=True)
if not report['restored_check']['passed']:raise RuntimeError('copy restore failed')
