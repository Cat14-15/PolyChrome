"""Validate a separately obtained Opus answer without calling an external service."""
import argparse,hashlib,json,pathlib,subprocess
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
def unique(pairs):
 d={}
 for k,v in pairs:
  if k in d:raise ValueError('duplicate key')
  d[k]=v
 return d
p=argparse.ArgumentParser();p.add_argument('--case',choices=['repair','feature'],required=True);p.add_argument('--answer',type=pathlib.Path,required=True);a=p.parse_args()
case=json.loads((H/('benchmark_case.json' if a.case=='repair' else 'feature_case.json')).read_text(encoding='utf8'));files=case['initial']
out=H/('benchmark_runs' if a.case=='repair' else 'feature_runs')/'opus';out.mkdir(parents=True,exist_ok=False)
answer=a.answer.read_text(encoding='utf-8-sig').strip();(out/'answer.txt').write_text(answer,encoding='utf8')
report={'mode':'opus','provenance':'user-supplied answer; model identity and conditions not independently verified'}
try:
 edits=json.loads(answer,object_pairs_hook=unique)
 if not isinstance(edits,dict) or set(edits)!=set(files):raise ValueError('expected both filenames')
 candidate={}
 for name,src in files.items():
  edit=edits[name]
  if not isinstance(edit,dict) or set(edit)!={'old','new'} or not all(isinstance(x,str) for x in edit.values()):raise ValueError('invalid edit schema')
  if not edit['old'] or edit['old']==edit['new'] or src.count(edit['old'])!=1:raise ValueError('nonunique, missing or unchanged edit')
  candidate[name]=src.replace(edit['old'],edit['new'],1)
 spec={'original':files,'candidate':candidate,'allowed':case['allowed']};(out/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False,indent=2),encoding='utf8')
 proc=subprocess.run(['dotnet',str(R/'experiments/round34/scope/bin/Debug/net9.0/Scope.dll'),str(out/'scope_input.json')],capture_output=True,timeout=30)
 if proc.returncode:raise ValueError('scope checker failed')
 scope=json.loads(proc.stdout.decode());(out/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
 if not all(v.get('scope') and v.get('api') for v in scope.values()):raise ValueError('scope or public API violation')
 dest=out/'candidate';dest.mkdir()
 for name,src in candidate.items():(dest/name).write_text(src,encoding='utf8')
 report['candidate_sha256']={name:hashlib.sha256((dest/name).read_bytes()).hexdigest() for name in files};report['status']='pending_review'
except (ValueError,KeyError,json.JSONDecodeError,subprocess.TimeoutExpired) as ex:report.update(status='rejected',reason=str(ex))
(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(a.case,report['status'],report.get('reason',''))
