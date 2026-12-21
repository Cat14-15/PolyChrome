import argparse,hashlib,importlib.util,json,pathlib,re,subprocess,time
import evidence
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];s=importlib.util.spec_from_file_location('r32',R/'experiments/round32/baseline.py');b=importlib.util.module_from_spec(s);s.loader.exec_module(b)
cases=json.loads((H/'cases.json').read_text(encoding='utf8'));selection=json.loads((H/'runs/method_selection/result.json').read_text(encoding='utf8'))
def generate(mode,attempt,c):
 out=H/'runs'/mode/('attempt'+str(attempt));out.mkdir(parents=True,exist_ok=True);result_path=out/'result.json';result=json.loads(result_path.read_text(encoding='utf8')) if result_path.exists() else {'cases':{}};name=c['id'];prior=None
 if attempt:
  prior=json.loads((H/'runs'/mode/'attempt0/result.json').read_text(encoding='utf8'))['cases'][name]
  if prior['status'] in ('pending_review','unity_not_run'):raise RuntimeError('previous Unity check not completed')
  if prior['status']=='pass':result['cases'][name]=dict(prior,carried=True);result_path.write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf8');return
 folder=out/name;folder.mkdir();start=time.perf_counter();row={}
 try:
  orig=(H/'fixtures'/name/c['target']).read_text(encoding='utf8');source=pathlib.Path(prior['candidate']).read_text(encoding='utf8') if prior and prior.get('candidate') else orig
  pick=selection[name]
  if pick['status']!='selected':raise ValueError('method selection unavailable')
  input_path=folder/'inspect_input.json';input_path.write_text(json.dumps({'source':source},ensure_ascii=False),encoding='utf8');p=subprocess.run(['dotnet',str(H/'inspect/bin/Debug/net9.0/Inspect.dll'),str(input_path)],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
  if p.returncode:raise ValueError('source inspection failed')
  methods=[x for x in json.loads(p.stdout)['methods'] if x['name']==pick['method']]
  if len(methods)!=1:raise ValueError('ambiguous method')
  method=methods[0];feedback=None
  if prior:
   if prior.get('unity'):
    path=H/'runs'/mode/'attempt0'/name/'unity.log';lines=[x.strip() for x in path.read_text(encoding='utf8',errors='replace').splitlines() if 'R32_FAIL' in x or 'error CS' in x]
    if not lines:raise ValueError('actual failure unavailable')
    feedback=re.sub(r'experiments[\\/]round34[\\/]project[\\/]','',lines[0])[:1000]
   else:feedback=prior.get('diagnostic','previous candidate rejected')
  context={'using_directives':re.findall(r'^using\s+[^;]+;',source,re.M),'class':method['owner'],'field_property_declarations':method['declarations'],'other_method_signatures':method['signatures'],'selected_method_signature':method['signature'],'selected_method_body':method['body']}
  prompt='Repair the selected file for the request. Make the smallest change. Preserve APIs and all unrelated behavior. Return ONLY JSON with exactly two string keys old and new. old must be an exact contiguous substring from the supplied source, occurring exactly once; new is its complete replacement. No markdown.\nRequest: '+c['request']+'\nSelected file: '+c['selected_file']
  if feedback:prompt+='\nActual previous failure: '+feedback
  prompt+='\nEdit ONLY within the selected method body. Other declarations and signatures are read-only context.\nMethod context:\n'+json.dumps(context,ensure_ascii=False)
  if mode=='evidence':
   state=evidence.task_state(c['request'],c['selected_file'],method['name'],source,method['body'],'first_attempt' if prior is None else prior['status'],feedback)
   if state['source_sha256']!=hashlib.sha256(source.encode('utf8')).hexdigest():raise ValueError('source-state mismatch')
   (folder/'state.json').write_text(json.dumps(state,indent=2,ensure_ascii=False),encoding='utf8');prompt+='\nCurrent state and tool-derived evidence; treat notes as hypotheses and current request as authoritative:\n'+json.dumps(state,ensure_ascii=False)
  patch=b.infer(prompt,folder/'edit',['old','new'])
  if set(patch)!={'old','new'} or not all(isinstance(patch[k],str) for k in patch):raise ValueError('invalid patch format')
  if not patch['old'] or patch['old']==patch['new'] or source.count(patch['old'])!=1:raise ValueError('old text not unique or unchanged')
  if method['body'].count(patch['old'])!=1:raise ValueError('outside selected method')
  candidate=source.replace(patch['old'],patch['new'],1);scope_input={'original':{c['target']:orig},'candidate':{c['target']:candidate},'allowed':c['allowed']};(folder/'scope_input.json').write_text(json.dumps(scope_input,ensure_ascii=False),encoding='utf8');p=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(folder/'scope_input.json')],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
  if p.returncode:raise ValueError('scope validation failed')
  scope=json.loads(p.stdout.decode());(folder/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
  if not all(x.get('scope') and x.get('api') for x in scope.values()):raise ValueError('scope or API violation')
  (folder/'candidate.cs').write_text(candidate,encoding='utf8');row.update(status='pending_review',candidate=str((folder/'candidate.cs').resolve()))
 except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as ex:row.update(status='rejected',diagnostic=str(ex))
 row['seconds']=round(time.perf_counter()-start,3);result['cases'][name]=row;result_path.write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf8');print(mode,attempt,name,row['status'],flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args();schedule=[]
 for i,c in enumerate(cases):
  modes=['control','evidence'];order=modes[i%2:]+modes[:i%2];schedule.append({'id':c['id'],'order':order})
 (H/'runs'/('schedule'+str(a.attempt)+'.json')).write_text(json.dumps(schedule,indent=2),encoding='utf8')
 for item in schedule:
  c=next(c for c in cases if c['id']==item['id'])
  for mode in item['order']:generate(mode,a.attempt,c)
if __name__=='__main__':main()
