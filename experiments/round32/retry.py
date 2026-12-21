import importlib.util,json,pathlib,subprocess,time
H=pathlib.Path(__file__).resolve().parent;s=importlib.util.spec_from_file_location('base',H/'baseline.py');b=importlib.util.module_from_spec(s);s.loader.exec_module(b)
cases={x['id']:x for x in json.loads((H/'cases.json').read_text(encoding='utf8'))};cases.update({x['id']:x for x in json.loads((H/'cases_clean.json').read_text(encoding='utf8'))});items=[('shift_key',H/'runs/baseline/attempt0/shift_key',H/'runs/baseline/attempt0/shift_key/unity.log'),('profile_length_clean',H/'runs/baseline_clean/attempt0/profile_length_clean',H/'runs/baseline_clean/attempt0/candidate.log')];out=H/'runs/retry/attempt1';out.mkdir(parents=True,exist_ok=False);report={'cases':{}}
for name,prev,log in items:
 c=cases[name];sub=out/name;sub.mkdir();row={};start=time.perf_counter()
 try:
  previous=(prev/'candidate.cs').read_text(encoding='utf8');original=(H/'fixtures'/name/c['target']).read_text(encoding='utf8');lines=[x.strip() for x in log.read_text(encoding='utf8',errors='replace').splitlines() if 'R32_FAIL' in x or 'error CS' in x];
  if not lines:raise ValueError('actual error unavailable')
  prompt='Repair the selected file for the request using the actual failed check. Make the smallest change. Preserve APIs and unrelated behavior. Return ONLY JSON with exactly two string keys old and new. old must be an exact contiguous substring occurring exactly once; new is its complete replacement. No markdown.\nRequest: '+c['request']+'\nActual test failure: '+lines[0][:1000]+'\nCurrent source:\n'+previous
  patch=b.infer(prompt,sub/'edit',['old','new'])
  if set(patch)!={'old','new'} or not all(isinstance(patch[k],str) for k in patch):raise ValueError('invalid old/new format')
  if not patch['old'] or patch['old']==patch['new'] or previous.count(patch['old'])!=1:raise ValueError('old text not unique or unchanged')
  candidate=previous.replace(patch['old'],patch['new'],1);spec={'original':{c['target']:original},'candidate':{c['target']:candidate},'allowed':c['allowed']};(sub/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False),encoding='utf8');p=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
  if p.returncode:raise ValueError('scope check failed')
  scope=json.loads(p.stdout.decode());(sub/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
  if not all(x.get('scope') and x.get('api') for x in scope.values()):raise ValueError('scope/API violation')
  (sub/'candidate.cs').write_text(candidate,encoding='utf8');row.update(status='pending_review',candidate=str((sub/'candidate.cs').resolve()))
 except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row.update(status='rejected',diagnostic=str(e))
 row['seconds']=round(time.perf_counter()-start,3);report['cases'][name]=row;(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(name,row['status'],flush=True)
