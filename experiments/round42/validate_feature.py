import argparse,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;PROJECT=(H/'feature_project').resolve();ROOT=(PROJECT/'Assets/Game').resolve()
assert PROJECT.is_relative_to(H.resolve()) and ROOT.is_relative_to(PROJECT)
UNITY='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
p=argparse.ArgumentParser();p.add_argument('--mode',choices=['reference','initial'],required=True);a=p.parse_args()
case=json.loads((H/'feature_case.json').read_text(encoding='utf8'))
for name,source in case[a.mode].items():(ROOT/name).write_text(source,encoding='utf8')
out=H/'feature_validation';out.mkdir(exist_ok=True);log=out/(a.mode+'.log');start=time.perf_counter()
proc=subprocess.run([UNITY,'-batchmode','-nographics','-projectPath',str(PROJECT),'-executeMethod','Round42FeatureChecks.Run','-logFile',str(log)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
status='pass' if re.search(r'^R42F_PASS\s*$',text,re.M) else ('test_fail' if 'R42F_FAIL' in text else 'unity_not_run')
result={'mode':a.mode,'status':status,'exit_code':proc.returncode,'seconds':round(time.perf_counter()-start,2)}
(out/(a.mode+'.json')).write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result))
if status!=('pass' if a.mode=='reference' else 'test_fail'):raise SystemExit(1)
