import json,pathlib,shutil,time
from lifecycle import StateError,capture,restore
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];out=H/'runs/recheck/attempt0';results=json.loads((out/'result.json').read_text(encoding='utf8'));metrics={}
for id,row in results['cases'].items():
 root=H/'state'/id;(root/'work').mkdir(parents=True,exist_ok=False);(root/'evidence').mkdir()
 shutil.copyfile(R/'experiments/round30/memory'/id/'source.json',root/'task.json')
 for name in row['files']:shutil.copyfile(out/id/name,root/'work'/name)
 shutil.copyfile(out/id/(id+'.dll'),root/'evidence'/ (id+'.dll'));shutil.copyfile(out/'result.json',root/'evidence/result.json');shutil.copyfile(out/'unity.log',root/'evidence/unity.log')
 spec=dict(task_id=id,status=row['status'],source_paths=['work/'+n for n in row['files']],result_path='evidence/result.json',log_path='evidence/unity.log',dll_path='evidence/'+id+'.dll')
 start=time.perf_counter();capture(root,'snapshots/rev1.json',task_path='task.json',evidence=spec);capture_seconds=time.perf_counter()-start
 start=time.perf_counter();state=restore(root,'snapshots/rev1.json');restore_seconds=time.perf_counter()-start
 assert state['status']==row['status'] and state['task']['request'] and set(state['sources'])==set(spec['source_paths'])
 capture(root,'snapshots/rev2.json',task_path='task.json',evidence=spec,parent='snapshots/rev1.json');assert restore(root,'snapshots/rev2.json')['status']==row['status']
 # Mutations are confined to temporary copied test roots, never the saved original.
 probe=H/'probes'/id;shutil.copytree(root,probe)
 path=probe/spec['source_paths'][0];path.write_text(path.read_text(encoding='utf8')+'\n// simulated drift',encoding='utf8')
 try:restore(probe,'snapshots/rev1.json');raise AssertionError('drift not detected')
 except StateError:pass
 try:capture(probe,'snapshots/rev3.json',task_path='task.json',evidence=spec,parent='snapshots/rev2.json');raise AssertionError('stale evidence accepted')
 except StateError:pass
 metrics[id]=dict(status=row['status'],capture_seconds=round(capture_seconds,4),restore_seconds=round(restore_seconds,4),drift_rejected=True,stale_test_rejected=True)
(H/'validation.json').write_text(json.dumps(metrics,indent=2),encoding='utf8');print(json.dumps(metrics),flush=True)
