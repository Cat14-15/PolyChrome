"""Append only Unity-validated training-project snippets and their diagnostics."""
import hashlib,json,pathlib
H=pathlib.Path(__file__).resolve().parent
base=[json.loads(x) for x in (H/'training.jsonl').read_text(encoding='utf8').splitlines() if x.strip()]
cases=json.loads((H/'real_training/cases.json').read_text(encoding='utf8'))
def results(mode):return json.loads((H/'real_training/validation'/mode/'result.json').read_text(encoding='utf8'))['cases']
golden,mutants=results('reference'),results('injected');added=[];manifest=[]
for c in cases:
 g,m=golden[c['id']],mutants[c['id']]
 if g['status']!='pass' or m['status']!='test_fail' or g['files']!=c['reference'] or m['files']!=c['initial']:
  raise ValueError('case not validated: '+c['id'])
 prompt='Fix the supplied C# files for the request. Preserve public APIs and unrelated code. Return only one valid JSON object mapping every supplied filename to its complete corrected source.\nRequest: '+c['request']+'\nFiles: '+json.dumps(c['initial'],ensure_ascii=False)
 answer=json.dumps(c['reference'],ensure_ascii=False)
 for feedback in (False,True):
  text=prompt
  if feedback:text+='\nActual diagnostic from the current code:\n'+m['diagnostic'][:1500]
  added.append({'messages':[{'role':'user','content':text},{'role':'assistant','content':answer}]})
  manifest.append({'case':c['id'],'family':c['family'],'source_project':c['source_project'],'source_sha256':c['source_sha256'],'diagnostic_included':feedback})
out=H/'training_v2.jsonl';meta=H/'training_v2_manifest.json'
if out.exists() or meta.exists():raise SystemExit('refusing to overwrite training corpus')
out.write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in base+added),encoding='utf8')
meta.write_text(json.dumps({'previous_records':len(base),'new_real_code_variants':len(cases),'new_records':len(added),'real_code_families':len(set(x['family'] for x in cases)),'held_out_projects':['TinyAngler','TinyKitchen'],'sha256':hashlib.sha256(out.read_bytes()).hexdigest(),'new_details':manifest},indent=2,ensure_ascii=False),encoding='utf8')
print('records',len(base)+len(added),'new validated game-code variants',len(cases),'families',len(set(x['family'] for x in cases)))
