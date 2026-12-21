import importlib.util,json,pathlib,re,subprocess,time
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];s=importlib.util.spec_from_file_location('r32',R/'experiments/round32/baseline.py');b=importlib.util.module_from_spec(s);s.loader.exec_module(b);cases=json.loads((H/'cases.json').read_text(encoding='utf8'));selection=json.loads((H/'runs/method_selection/result.json').read_text(encoding='utf8'));modes=['full','method','state'];schedule=[]
for i,c in enumerate(cases):schedule.append({'id':c['id'],'order':modes[i%3:]+modes[:i%3]})
(H/'runs'/'schedule0.json').write_text(json.dumps(schedule,indent=2),encoding='utf8')
for item in schedule:
 c=next(x for x in cases if x['id']==item['id']);original=(H/'fixtures'/c['id']/c['target']).read_text(encoding='utf8');inspect=json.loads((H/'fixtures'/c['id']/'inspect.json').read_text(encoding='utf8'));pick=selection[c['id']]
 for mode in item['order']:
  out=H/'runs'/mode/'attempt0';out.mkdir(parents=True,exist_ok=True);f=out/'result.json';report=json.loads(f.read_text(encoding='utf8')) if f.exists() else {'cases':{}};sub=out/c['id'];sub.mkdir();start=time.perf_counter();row={}
  try:
   common='Repair the selected file for the request. Make the smallest change. Preserve APIs and all unrelated behavior. Return ONLY JSON with exactly two string keys old and new. old must be an exact contiguous substring from the supplied source, occurring exactly once; new is its complete replacement. No markdown.\nRequest: '+c['request']+'\nSelected file: '+c['selected_file']
   method=None
   if mode=='full':prompt=common+'\nSource:\n'+original
   else:
    if pick['status']!='selected':raise ValueError('method selection unavailable')
    xs=[x for x in inspect['methods'] if x['name']==pick['method']]
    if len(xs)!=1:raise ValueError('ambiguous selected method')
    method=xs[0];context={'using_directives':re.findall(r'^using\s+[^;]+;',original,re.M),'class':method['owner'],'field_property_declarations':method['declarations'],'other_method_signatures':method['signatures'],'selected_method_signature':method['signature'],'selected_method_body':method['body']}
    prompt=common+'\nEdit ONLY within the selected method body. Other declarations and signatures are read-only context.\nMethod context:\n'+json.dumps(context,ensure_ascii=False)
    if mode=='state':
     state={'goal':c['request'],'selected_file':c['selected_file'],'selected_method':method['name'],'status':'not_yet_tested','latest_actual_test':None};(sub/'state.json').write_text(json.dumps(state,indent=2,ensure_ascii=False),encoding='utf8');prompt+='\nCurrent task state (not additional requirements):\n'+json.dumps(state,ensure_ascii=False)
   patch=b.infer(prompt,sub/'edit',['old','new'])
   if set(patch)!={'old','new'} or not all(isinstance(patch[k],str) for k in patch):raise ValueError('invalid patch format')
   if not patch['old'] or patch['old']==patch['new'] or original.count(patch['old'])!=1:raise ValueError('old text not unique or unchanged')
   if method and method['body'].count(patch['old'])!=1:raise ValueError('edit outside selected method')
   candidate=original.replace(patch['old'],patch['new'],1);spec={'original':{c['target']:original},'candidate':{c['target']:candidate},'allowed':c['allowed']};(sub/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False),encoding='utf8');p=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
   if p.returncode:raise ValueError('scope checker failed')
   scope=json.loads(p.stdout.decode());(sub/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
   if not all(v.get('scope') and v.get('api') for v in scope.values()):raise ValueError('scope or API violation')
   (sub/'candidate.cs').write_text(candidate,encoding='utf8');row.update(status='pending_review',candidate=str((sub/'candidate.cs').resolve()))
  except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row.update(status='rejected',diagnostic=str(e))
  row['seconds']=round(time.perf_counter()-start,3);report['cases'][c['id']]=row;f.write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(mode,c['id'],row['status'],flush=True)
