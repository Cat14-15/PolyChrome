import json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();target=(project/'Assets/DalmaruIntro/Scripts/PlayerProfile.cs').resolve();assert target.is_relative_to(H.resolve());out=H/'runs/tool_assist/attempt0';original=target.read_bytes();u='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
def run(label):
 log=out/(label+'.log');start=time.perf_counter();p=subprocess.run([u,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round34ExtraChecks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else '';return {'exit':p.returncode,'passed':bool(re.search(r'^R34_EXTRA_PASS\s*$',text,re.M)),'failure':'R34_EXTRA_FAIL' in text,'seconds':round(time.perf_counter()-start,2)}
try:
 target.write_bytes((out/'candidate.cs').read_bytes());result={'candidate':run('extra_candidate')};print('candidate',result['candidate'],flush=True)
finally:target.write_bytes(original)
result['restored']=run('extra_restored');(out/'extra_result.json').write_text(json.dumps(result,indent=2),encoding='utf8');print('restored',result['restored'],flush=True)
if not result['candidate']['passed'] or not result['restored']['passed']:raise RuntimeError('extra check failed')
