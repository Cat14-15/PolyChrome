import importlib.util,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];s=importlib.util.spec_from_file_location('r32',R/'experiments/round32/baseline.py');b=importlib.util.module_from_spec(s);s.loader.exec_module(b);cases=json.loads((H/'cases.json').read_text(encoding='utf8'));selection=json.loads((H/'runs/method_selection/result.json').read_text(encoding='utf8'));schedule=json.loads((H/'runs/schedule0.json').read_text(encoding='utf8'));(H/'runs/schedule1.json').write_text(json.dumps(schedule,indent=2),encoding='utf8')
for item in schedule:
 c=next(x for x in cases if x['id']==item['id']);original=(H/'fixtures'/c['id']/c['target']).read_text(encoding='utf8');pick=selection[c['id']]
 for mode in item['order']:
  prior_path=H/'runs'/mode/'attempt0';prev=json.loads((prior_path/'result.json').read_text(encoding='utf8'))['cases'][c['id']]
  if prev['status'] in ('pending_review','unity_not_run'):raise RuntimeError('first attempt not checked')
  out=H/'runs'/mode/'attempt1';out.mkdir(parents=True,exist_ok=True);f=out/'result.json';report=json.loads(f.read_text(encoding='utf8')) if f.exists() else {'cases':{}}
  if prev['status']=='pass':report['cases'][c['id']]=dict(prev,carried=True);f.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');continue
  sub=out/c['id'];sub.mkdir();start=time.perf_counter();row={}
  try:
   source=pathlib.Path(prev['candidate']).read_text(encoding='utf8') if prev.get('candidate') else original
   if prev.get('unity'):
    log=(prior_path/c['id']/'unity.log').read_text(encoding='utf8',errors='replace');matches=[line.strip() for line in log.splitlines() if 'R32_FAIL' in line or 'error CS' in line]
    if not matches:raise ValueError('previous check did not produce an error')
    feedback=re.sub(r'experiments[\\/]round33[\\/]project[\\/]','',matches[0])[:1000]
   else:feedback=prev.get('diagnostic','previous candidate rejected')
   common='Repair the selected file for the request, using the actual previous failure. Make the smallest change. Preserve APIs and all unrelated behavior. Return ONLY JSON with exactly two string keys old and new. old must be an exact contiguous substring occurring exactly once; new is its complete replacement. No markdown.\nRequest: '+c['request']+'\nSelected file: '+c['selected_file']+'\nActual previous failure: '+feedback
   method=None
   if mode=='full':prompt=common+'\nCurrent source:\n'+source
   else:
    if pick['status']!='selected':raise ValueError('method selection unavailable')
    inp=sub/'inspect_input.json';inp.write_text(json.dumps({'source':source},ensure_ascii=False),encoding='utf8');q=subprocess.run(['dotnet',str(H/'inspect/bin/Debug/net9.0/Inspect.dll'),str(inp)],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
    if q.returncode:raise ValueError('current source cannot be parsed')
    xs=[x for x in json.loads(q.stdout)['methods'] if x['name']==pick['method']]
    if len(xs)!=1:raise ValueError('ambiguous selected method')
    method=xs[0];context={'using_directives':re.findall(r'^using\s+[^;]+;',source,re.M),'class':method['owner'],'field_property_declarations':method['declarations'],'other_method_signatures':method['signatures'],'selected_method_signature':method['signature'],'selected_method_body':method['body']}
    prompt=common+'\nEdit ONLY within the selected method body. Other declarations and signatures are read-only context.\nCurrent method context:\n'+json.dumps(context,ensure_ascii=False)
    if mode=='state':
     old=json.loads((prior_path/c['id']/'state.json').read_text(encoding='utf8'))
     if old['goal']!=c['request'] or old['selected_file']!=c['selected_file'] or old['selected_method']!=method['name']:raise ValueError('state mismatch')
     old.update(status=prev['status'],latest_actual_test=feedback);(sub/'state.json').write_text(json.dumps(old,indent=2,ensure_ascii=False),encoding='utf8');prompt+='\nCurrent task state (not additional requirements):\n'+json.dumps(old,ensure_ascii=False)
   patch=b.infer(prompt,sub/'edit',['old','new'])
   if set(patch)!={'old','new'} or not all(isinstance(patch[k],str) for k in patch):raise ValueError('invalid patch format')
   if not patch['old'] or patch['old']==patch['new'] or source.count(patch['old'])!=1:raise ValueError('old text not unique or unchanged')
   if method and method['body'].count(patch['old'])!=1:raise ValueError('edit outside selected method')
   candidate=source.replace(patch['old'],patch['new'],1);spec={'original':{c['target']:original},'candidate':{c['target']:candidate},'allowed':c['allowed']};(sub/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False),encoding='utf8');q=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
   if q.returncode:raise ValueError('scope checker failed')
   scope=json.loads(q.stdout.decode());(sub/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
   if not all(v.get('scope') and v.get('api') for v in scope.values()):raise ValueError('scope or API violation')
   (sub/'candidate.cs').write_text(candidate,encoding='utf8');row.update(status='pending_review',candidate=str((sub/'candidate.cs').resolve()))
  except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row.update(status='rejected',diagnostic=str(e))
  row['seconds']=round(time.perf_counter()-start,3);report['cases'][c['id']]=row;f.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(mode,c['id'],row['status'],flush=True)
