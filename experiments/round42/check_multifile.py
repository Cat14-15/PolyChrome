"""Run manually reviewed, scope-checked candidates in an existing Unity copy."""
import argparse,hashlib,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
PROJECT=(R/'experiments/round32/project').resolve();SRC=(PROJECT/'Assets/DalmaruIntro/Scripts').resolve()
assert PROJECT.is_relative_to(R.resolve()) and SRC.is_relative_to(PROJECT)
UNITY='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe';NAMES=['HangulComposer.cs','PlayerProfile.cs']
p=argparse.ArgumentParser();p.add_argument('--mode',choices=['lora','lora_phase2'],required=True);p.add_argument('--reviewed',action='store_true');a=p.parse_args()
if not a.reviewed:raise ValueError('Read every proposed edit before --reviewed')
out=H/'evaluation'/a.mode;report=json.loads((out/'result.json').read_text(encoding='utf8'))
if report['status']!='pending_review':raise ValueError('candidate not eligible')
before={n:(SRC/n).read_bytes() for n in NAMES}
expected={n:(out/'candidate'/n).read_bytes() for n in NAMES}
for n in NAMES:
 if hashlib.sha256(expected[n]).hexdigest()!=report['candidate_sha256'][n]:raise ValueError('candidate changed after review')
 # The existing copy must be the verified reference, not another candidate.
 gold=(R/'experiments/round32/fixtures'/('name_backspace' if n=='HangulComposer.cs' else 'profile_length')/'original.txt')
 if not gold.exists() or (SRC/n).read_text(encoding='utf-8-sig')!=gold.read_text(encoding='utf-8-sig'):raise ValueError('project copy is not in reference state')
start=time.perf_counter();log=out/'unity.log'
try:
 for n in NAMES:(SRC/n).write_bytes(expected[n])
 proc=subprocess.run([UNITY,'-batchmode','-nographics','-projectPath',str(PROJECT),'-executeMethod','Round32Checks.Run','-logFile',str(log)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=360,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
 if re.search(r'^R32_PASS\s*$',text,re.M):status='pass'
 elif re.search(r'error CS\d+',text):status='compile_fail'
 elif 'R32_FAIL' in text:status='test_fail'
 else:status='unity_not_run'
 report.update(status=status,unity_exit=proc.returncode,unity_seconds=round(time.perf_counter()-start,2))
finally:
 for n in NAMES:(SRC/n).write_bytes(before[n])
 for n in NAMES:
  if (SRC/n).read_bytes()!=before[n]:raise RuntimeError('failed to restore '+n)
(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(a.mode,report['status'])
