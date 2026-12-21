import json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;project=(H/'project').resolve();target=(project/'Assets/DalmaruIntro/Scripts/PlayerProfile.cs').resolve();assert target.is_relative_to(H.resolve());out=H/'runs/tool_assist/attempt0';p=out/'result.json';row=json.loads(p.read_text(encoding='utf8'));original=target.read_bytes();unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
def run(name):
 log=out/(name+'.log');t=time.perf_counter();q=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(project),'-executeMethod','Round32Checks.Run','-logFile',str(log.resolve())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 return {'exit':q.returncode,'passed':bool(re.search(r'^R32_PASS\s*$',text,re.M)),'failed':'R32_FAIL' in text,'compile_error':bool(re.search(r'error CS\d+',text)),'seconds':round(time.perf_counter()-t,2)}
try:
 target.write_bytes((out/'candidate.cs').read_bytes());row['candidate_check']=run('candidate');row['status']='pass' if row['candidate_check']['passed'] else 'fail';print('candidate',row['status'],flush=True)
finally:target.write_bytes(original)
row['restored_check']=run('restored');p.write_text(json.dumps(row,indent=2,ensure_ascii=False),encoding='utf8');print('restored',row['restored_check'],flush=True)
if not row['restored_check']['passed']:raise RuntimeError('copy failed to restore')
