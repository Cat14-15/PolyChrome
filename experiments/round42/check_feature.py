"""Run a manually reviewed patch in the isolated Unity benchmark project."""
import argparse,hashlib,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;PROJECT=(H/'feature_project').resolve();ROOT=(PROJECT/'Assets/Game').resolve()
assert PROJECT.is_relative_to(H.resolve()) and ROOT.is_relative_to(PROJECT)
UNITY='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe'
p=argparse.ArgumentParser();p.add_argument('--mode',choices=['base','lora','lora_phase2','opus'],required=True);p.add_argument('--reviewed',action='store_true');a=p.parse_args()
if not a.reviewed:raise ValueError('Read every proposed edit before --reviewed')
out=H/'feature_runs'/a.mode;report=json.loads((out/'result.json').read_text(encoding='utf8'))
if report['status']!='pending_review':raise ValueError('candidate not eligible')
case=json.loads((H/'feature_case.json').read_text(encoding='utf8'));names=list(case['initial']);before={n:(ROOT/n).read_bytes() for n in names}
expected={n:(out/'candidate'/n).read_bytes() for n in names}
for n in names:
 if hashlib.sha256(expected[n]).hexdigest()!=report['candidate_sha256'][n]:raise ValueError('candidate changed after review')
 if (ROOT/n).read_text(encoding='utf-8-sig') not in (case['initial'][n],case['reference'][n]):raise ValueError('unexpected project state')
start=time.perf_counter();log=out/'unity.log'
try:
 for n in names:(ROOT/n).write_bytes(expected[n])
 proc=subprocess.run([UNITY,'-batchmode','-nographics','-projectPath',str(PROJECT),'-executeMethod','Round42FeatureChecks.Run','-logFile',str(log)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 if re.search(r'^R42F_PASS\s*$',text,re.M):status='pass'
 elif re.search(r'error CS\d+',text):status='compile_fail'
 elif 'R42F_FAIL' in text:status='test_fail'
 else:status='unity_not_run'
 report.update(status=status,unity_exit=proc.returncode,unity_seconds=round(time.perf_counter()-start,2))
finally:
 for n in names:(ROOT/n).write_bytes(before[n])
 for n in names:
  if (ROOT/n).read_bytes()!=before[n]:raise RuntimeError('failed to restore '+n)
(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(a.mode,report['status'])
