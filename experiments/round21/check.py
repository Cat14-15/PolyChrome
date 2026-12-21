"""Compile reviewed responses and run isolated Unity checks, restoring test project afterward."""
import argparse,json,pathlib,shutil,subprocess
ROOT=pathlib.Path(__file__).resolve().parents[2]; HERE=ROOT/'experiments/round21'; CASES=json.loads((HERE/'cases.json').read_text(encoding='utf8'))
PROJECT=HERE/'project'; STAGE=PROJECT/'Assets/Generated'; UNITY=r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe'; CSC=r'C:\Program Files\dotnet\sdk\9.0.312\Roslyn\bincore\csc.dll'
p=argparse.ArgumentParser();p.add_argument('--folder',required=True);p.add_argument('--reviewed',action='store_true');a=p.parse_args()
if not a.reviewed:raise SystemExit('Review every generated source before Unity execution')
folder=pathlib.Path(a.folder).resolve();out=folder/'unity_check_base';out.mkdir(exist_ok=True);results={}
refs=list(pathlib.Path(r'C:\Program Files\dotnet\packs\Microsoft.NETCore.App.Ref').glob('9.0.*/ref/net9.0/*.dll'))+list(pathlib.Path(r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Data\Managed\UnityEngine').glob('*.dll'))
try:
 for c in CASES:
  name=c['id'];stage=STAGE/c['filename']; meta=folder/(name+'.json')
  if not meta.exists(): stage.write_text('// case not requested\n',encoding='utf8');continue
  sub=out/name;sub.mkdir(exist_ok=True);data=json.loads(meta.read_text(encoding='utf8')); raw=(folder/(name+'.response.txt')).read_text(encoding='utf8'); marker='(truncated)' if '(truncated)' in raw else data['prompt'].splitlines()[-1]; answer=raw.split(marker,1)[1].split('[ Prompt:',1)[0].strip();(sub/'answer.txt').write_text(answer,encoding='utf8')
  row={'status':'format_fail','format_normalized':False,'compile_exit':None,'unity':'not_run'};diag=''
  try:
   try: parsed=json.loads(answer)
   except json.JSONDecodeError:
    parsed,end=json.JSONDecoder().raw_decode(answer)
    if answer[end:].strip()!='}':raise
    row['format_normalized']=True
   if not isinstance(parsed,dict) or set(parsed)!={c['filename']} or not isinstance(parsed[c['filename']],str):raise ValueError('Expected exactly the requested file')
   src=sub/c['filename'];src.write_text(parsed[c['filename']],encoding='utf8');rsp=sub/'compile.rsp';rsp.write_text('\n'.join(['-nologo','-target:library','-nostdlib','-out:"'+str(sub/'candidate.dll')+'"']+['-r:"'+str(r)+'"' for r in refs]+['"'+str(src)+'"']),encoding='utf8')
   comp=subprocess.run(['dotnet',CSC,'@'+str(rsp)],capture_output=True);row['compile_exit']=comp.returncode;diag=(comp.stdout+comp.stderr).decode('utf8',errors='replace');(sub/'compile.log').write_text(diag,encoding='utf8')
   if comp.returncode:row['status']='compile_fail';stage.write_text('// failed standalone compile\n',encoding='utf8')
   else:row['status']='pending_unity';stage.write_text(parsed[c['filename']],encoding='utf8')
  except ValueError as e:diag='Output format error: '+str(e);stage.write_text('// failed format\n',encoding='utf8')
  (sub/'diagnostic.txt').write_text(diag,encoding='utf8');results[name]=row
 log=out/'unity.log';log.unlink(missing_ok=True);cmd=[UNITY,'-batchmode','-nographics','-projectPath',str(PROJECT),'-executeMethod','Round21Checks.Run','-logFile',str(log)];r=subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 for name,row in results.items():
  if row['status']!='pending_unity':continue
  passed='R21_PASS '+name in text; fails=[line for line in text.splitlines() if 'R21_FAIL '+name+':' in line];row['status']='pass' if passed else ('test_fail' if fails else 'unity_not_run');row['unity']='pass' if passed else ('fail' if fails else 'not_run')
  (out/name/'diagnostic.txt').write_text('\n'.join(fails) if fails else ('Unity test did not run; inspect log' if not passed else ''),encoding='utf8')
 report={'unity_exit':r.returncode,'cases':results,'note':'Six authored narrow tasks; review required before code execution.'};(out/'result.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report),flush=True)
finally:
 for c in CASES: (STAGE/c['filename']).write_text(c['reference'],encoding='utf8')
