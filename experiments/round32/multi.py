import importlib.util,json,pathlib,subprocess,time
H=pathlib.Path(__file__).resolve().parent;s=importlib.util.spec_from_file_location('base',H/'baseline.py');b=importlib.util.module_from_spec(s);s.loader.exec_module(b);c=json.loads((H/'case_multi.json').read_text(encoding='utf8'));out=H/'runs/multi/attempt0';out.mkdir(parents=True,exist_ok=False);row={};start=time.perf_counter()
try:
 hits=b.search(c);(out/'search.json').write_text(json.dumps(hits,indent=2,ensure_ascii=False),encoding='utf8')
 route=b.infer('Choose the TWO distinct existing C# files most relevant to this repair. Return ONLY JSON with string keys first and second, each exactly matching a candidate path. Do not invent paths.\nRequest: '+c['request']+'\nSearch hits:\n'+json.dumps(hits,ensure_ascii=False),out/'route',['first','second'])
 if set(route)!={'first','second'} or not all(isinstance(v,str) and v in hits for v in route.values()) or route['first']==route['second']:raise ValueError('invalid two-file selection')
 paths=[route['first'],route['second']];row['selected']=paths;row['selected_correct']={pathlib.PurePosixPath(x).name for x in paths}==set(c['targets']);original={};candidate={}
 for i,path in enumerate(paths):
  filename=pathlib.PurePosixPath(path).name
  if filename in original:raise ValueError('filename collision')
  src=(H/'search_index'/c['id']/path).read_text(encoding='utf-8-sig');original[filename]=src
  prompt='Fix only the part of the request relevant to this selected file. Preserve public API and unrelated behavior. Return ONLY JSON with exactly two string keys old and new; old must be an exact contiguous substring occurring exactly once, new its replacement. No markdown.\nRequest: '+c['request']+'\nSelected file: '+path+'\nSource:\n'+src
  patch=b.infer(prompt,out/('edit'+str(i)),['old','new'])
  if set(patch)!={'old','new'} or not all(isinstance(patch[k],str) for k in patch):raise ValueError('invalid patch format')
  if not patch['old'] or patch['old']==patch['new'] or src.count(patch['old'])!=1:raise ValueError('old text not unique or unchanged')
  candidate[filename]=src.replace(patch['old'],patch['new'],1)
 spec={'original':original,'candidate':candidate,'allowed':c['allowed']};(out/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False),encoding='utf8');p=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(out/'scope_input.json')],capture_output=True,timeout=30,creationflags=b.engine.FLAGS)
 if p.returncode:raise ValueError('scope checker failed')
 scope=json.loads(p.stdout.decode());(out/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
 if not all(v.get('scope') and v.get('api') for v in scope.values()):raise ValueError('scope or API violation')
 dest=out/'candidate';dest.mkdir()
 for filename,text in candidate.items():(dest/filename).write_text(text,encoding='utf8')
 row['status']='pending_review'
except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row.update(status='rejected',diagnostic=str(e))
row['seconds']=round(time.perf_counter()-start,3);(out/'result.json').write_text(json.dumps(row,indent=2,ensure_ascii=False),encoding='utf8');print(json.dumps(row),flush=True)
