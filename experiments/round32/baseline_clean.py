import pathlib,importlib.util,json,subprocess,time,threading,re,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];sys.path.insert(0,str(R/'experiments/round30'));import clm
s=importlib.util.spec_from_file_location('r29',R/'experiments/round29/run.py');r=importlib.util.module_from_spec(s);s.loader.exec_module(r);engine=r.old;parser=r.m

def infer(prompt,folder,keys):
 folder.mkdir(parents=True,exist_ok=False);prompt+='\nR22_OUTPUT_JSON:';(folder/'prompt.txt').write_text(prompt,encoding='utf8');grammar=folder/'output.gbnf';grammar.write_text(parser.json_grammar(keys),encoding='utf8')
 t=time.perf_counter();tokens=clm.token_count(prompt,R/'runtime/llama-tokenize.exe',engine.MODEL);decision=clm.budget(tokens,512,4096,256);(folder/'budget.json').write_text(json.dumps(decision,indent=2),encoding='utf8')
 if decision['rollover_required']:raise ValueError('context budget exceeded before inference')
 cmd=[str(R/'runtime/llama-cli.exe'),'-m',str(engine.MODEL),'-p',prompt,'-n','512','-c','4096','--temp','0','--seed','42','-ngl','all','--fit','off','--device','Vulkan1','--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--perf','--grammar-file',str(grammar),'--skip-chat-parsing']
 p=subprocess.run(cmd,capture_output=True,timeout=180,creationflags=engine.FLAGS);raw=p.stdout.decode('utf8',errors='replace');(folder/'raw.txt').write_text(raw,encoding='utf8');(folder/'runtime.log').write_bytes(p.stderr)
 if p.returncode:raise ValueError('inference failed '+str(p.returncode))
 answer=engine.extract(raw,prompt);(folder/'answer.txt').write_text(answer,encoding='utf8');value=parser.strict_json(answer)
 (folder/'metrics.json').write_text(json.dumps({'input_text_tokens':tokens,'elapsed_seconds':round(time.perf_counter()-t,3)}),encoding='utf8');return value

def search(case):
 root=H/'search_index'/case['id'];cmd=['rg','-n','-i','--glob','*.cs','--max-count','3']
 for term in case['search_terms']:cmd+=['-e',re.escape(term)]
 cmd+=['.'];p=subprocess.run(cmd,cwd=root,capture_output=True,text=True,encoding='utf8',errors='replace');
 if p.returncode not in (0,1):raise RuntimeError('rg search failed')
 groups={}
 for line in p.stdout.splitlines():
  match=re.match(r'^(.+?):(\d+):(.*)$',line)
  if not match:continue
  path=match.group(1).replace('\\','/').removeprefix('./');groups.setdefault(path,[]).append(match.group(2)+': '+match.group(3).strip()[:180])
 return {k:v[:3] for k,v in sorted(groups.items())}

def main():
 cases=json.loads((H/'cases_clean.json').read_text(encoding='utf8'));out=H/'runs/baseline_clean/attempt0';out.mkdir(parents=True,exist_ok=False);report={'cases':{}}
 for c in cases:
  sub=out/c['id'];sub.mkdir();row={};start=time.perf_counter()
  try:
   hits=search(c);(sub/'search.json').write_text(json.dumps(hits,indent=2,ensure_ascii=False),encoding='utf8')
   if not hits:raise ValueError('no search candidates')
   route=infer('Choose the single existing C# file most relevant to the requested repair. Return only JSON with one string key file, exactly matching a candidate path. Do not invent paths.\nRequest: '+c['request']+'\nSearch hits (path: lines):\n'+json.dumps(hits,ensure_ascii=False),sub/'route',['file'])
   if set(route)!={'file'} or not isinstance(route['file'],str) or route['file'] not in hits:raise ValueError('invalid file selection')
   selected=route['file'];source=(H/'search_index'/c['id']/selected).read_text(encoding='utf-8-sig');row.update(selected=selected,selected_correct=pathlib.PurePosixPath(selected).name==c['target'])
   prompt='Repair the selected file for the request. Make the smallest change. Preserve APIs and all unrelated behavior. Return ONLY JSON with exactly two string keys old and new. old must be an exact contiguous substring from the supplied source, occurring exactly once; new is its complete replacement. No markdown, no whole file if a smaller replacement suffices.\nRequest: '+c['request']+'\nSelected source file: '+selected+'\nSource:\n'+source
   patch=infer(prompt,sub/'edit',['old','new'])
   if set(patch)!={'old','new'} or not all(isinstance(patch[k],str) for k in patch):raise ValueError('invalid old/new format')
   if not patch['old'] or patch['old']==patch['new'] or source.count(patch['old'])!=1:raise ValueError('old text not unique or patch unchanged')
   if len(patch['old'])+len(patch['new'])>6000:raise ValueError('patch exceeds bound')
   candidate=source.replace(patch['old'],patch['new'],1);filename=pathlib.PurePosixPath(selected).name
   spec={'original':{filename:source},'candidate':{filename:candidate},'allowed':c['allowed']};(sub/'scope_input.json').write_text(json.dumps(spec,ensure_ascii=False),encoding='utf8')
   p=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(sub/'scope_input.json')],capture_output=True,timeout=30,creationflags=engine.FLAGS)
   if p.returncode:raise ValueError('scope checker failure')
   scope=json.loads(p.stdout.decode());(sub/'scope.json').write_text(json.dumps(scope,indent=2),encoding='utf8')
   if not all(x.get('scope') and x.get('api') for x in scope.values()):raise ValueError('change outside requested method or API changed')
   (sub/'candidate.cs').write_text(candidate,encoding='utf8');row.update(status='pending_review',candidate=str((sub/'candidate.cs').resolve()))
  except (ValueError,subprocess.TimeoutExpired,json.JSONDecodeError) as e:row.update(status='rejected',diagnostic=str(e))
  row['seconds']=round(time.perf_counter()-start,3);report['cases'][c['id']]=row;(out/'result.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8');print(c['id'],row['status'],row.get('selected',''),flush=True)
if __name__=='__main__':main()
