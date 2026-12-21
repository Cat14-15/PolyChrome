import importlib.util,json,pathlib,time
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];s=importlib.util.spec_from_file_location('r32',R/'experiments/round32/baseline.py');b=importlib.util.module_from_spec(s);s.loader.exec_module(b);cs=json.loads((H/'cases.json').read_text(encoding='utf8'));out=H/'runs/method_selection';out.mkdir(parents=True,exist_ok=False);result={}
for c in cs:
 sub=out/c['id'];sub.mkdir();d=json.loads((H/'fixtures'/c['id']/'inspect.json').read_text(encoding='utf8'));methods=d['methods'];names=[x['name'] for x in methods];start=time.perf_counter()
 try:
  table=[{'method':x['name'],'signature':x['signature']} for x in methods]
  decision=b.infer('Choose the single existing method most relevant to the requested repair. Return ONLY JSON with the string key method, exactly matching one method name in the supplied table. Do not guess or invent methods.\nRequest: '+c['request']+'\nMethod signatures: '+json.dumps(table,ensure_ascii=False),sub/'select',['method'])
  if set(decision)!={'method'} or not isinstance(decision['method'],str) or names.count(decision['method'])!=1:raise ValueError('invalid or ambiguous method')
  expected=c['allowed'][0].rsplit('.',1)[-1];result[c['id']]={'status':'selected','method':decision['method'],'selection_correct':decision['method']==expected,'seconds':round(time.perf_counter()-start,3)}
 except (ValueError,TypeError) as e:result[c['id']]={'status':'rejected','error':str(e),'seconds':round(time.perf_counter()-start,3)}
 (out/'result.json').write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf8');print(c['id'],result[c['id']],flush=True)
