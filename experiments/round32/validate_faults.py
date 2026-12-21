import hashlib,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();src=(project/'Assets/DalmaruIntro/Scripts').resolve();assert src.is_relative_to(H.resolve())
cases=json.loads((H/'cases.json').read_text(encoding='utf8'));unity=pathlib.Path('C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe');out=H/'runs'/'fault_validation';out.mkdir(parents=True,exist_ok=False)
original={c['target']:(src/c['target']).read_bytes() for c in cases}
for c in cases:
 text=original[c['target']].decode('utf-8-sig').replace('\r\n','\n');ref=(H/'fixtures'/c['id']/'original.txt').read_text(encoding='utf8').replace('\r\n','\n')
 if text!=ref:raise RuntimeError('project copy changed since fixture creation')
def run(label):
 log=out/(label+'.log');t=time.perf_counter();p=subprocess.run([str(unity),'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return dict(exit=p.returncode,passed=bool(re.search(r'^R32_PASS\s*$',text,re.M)),failed='R32_FAIL' in text,compilation_error=bool(re.search(r'error CS\d+',text)),seconds=round(time.perf_counter()-t,2))
results={}
try:
 for c in cases:
  path=src/c['target'];path.write_bytes((H/'fixtures'/c['id']/c['target']).read_bytes());res=run(c['id']);results[c['id']]=res;print(c['id'],res,flush=True);path.write_bytes(original[c['target']])
  if res['passed'] or not res['failed'] or res['compilation_error']:raise RuntimeError('fixture not a clean behavioral failure: '+c['id'])
finally:
 for name,b in original.items():(src/name).write_bytes(b)
results['restored']=run('restored');(out/'result.json').write_text(json.dumps(results,indent=2),encoding='utf8');print('restored',results['restored'],flush=True)
if not results['restored']['passed']:raise RuntimeError('restored project check failed')
