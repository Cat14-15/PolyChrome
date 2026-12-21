"""Reuse verified prior development cases as training, never as final holdout."""
import hashlib,json,pathlib,re
R=pathlib.Path(__file__).resolve().parents[2];H=pathlib.Path(__file__).resolve().parent
data=[];manifest=[];seen=set()
def add(messages,meta):
 key=hashlib.sha256(json.dumps(messages,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
 if key in seen:return
 seen.add(key);data.append({'messages':messages});manifest.append(dict(meta,sha256=key))
for number in (23,25,27,28,29):
 root=R/'experiments'/f'round{number}'
 cases=json.loads((root/'cases.json').read_text(encoding='utf8'))
 golden=json.loads((root/'runs/golden/attempt0/result.json').read_text(encoding='utf8'))['cases']
 initial=json.loads((root/'runs/initial/attempt0/result.json').read_text(encoding='utf8'))['cases']
 for c in cases:
  g=golden.get(c['id'],{}); b=initial.get(c['id'],{})
  if g.get('status')!='pass' or g.get('files')!=c['reference'] or b.get('files')!=c['initial'] or b.get('status') not in ('compile_fail','test_fail'):continue
  prompt='Fix the supplied C# files for the request. Preserve public APIs and unrelated code. Return only one valid JSON object mapping every supplied filename to its complete corrected source.\nRequest: '+c['request']+'\nFiles: '+json.dumps(c['initial'],ensure_ascii=False)
  answer=json.dumps(c['reference'],ensure_ascii=False)
  meta={'round':number,'case':c['id'],'kind':'repair','golden_result':str(root/'runs/golden/attempt0/result.json'),'source_type':'synthetic'}
  add([{'role':'user','content':prompt},{'role':'assistant','content':answer}],meta)
  diag=b.get('diagnostic','').replace('\\','/')
  diag=re.sub(r'(?:[A-Za-z]:)?[^\s\n]*?/([^/\s]+\.cs\(\d+,\d+\):)',r'\1',diag)
  if diag:
   add([{'role':'user','content':prompt+'\nActual diagnostic from the current code:\n'+diag[:1500]},{'role':'assistant','content':answer}],dict(meta,kind='actual_diagnostic_repair'))
old=[json.loads(x) for x in (R/'training/round15_train.jsonl').read_text(encoding='utf8').splitlines() if x.strip()]
for c in old:
 if 'Justiceiro' in c.get('source','') or 'justiceiro' in c.get('source',''):
  add(c['messages'],{'kind':'repair','source_type':'real_code_artificial_regression','source':c.get('source'),'case':c.get('case'),'validation':c.get('validation')})
out=H/'training.jsonl'; meta=H/'training_manifest.json'
if out.exists() or meta.exists():raise SystemExit('refusing to overwrite training corpus')
out.write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in data),encoding='utf8')
meta.write_text(json.dumps({'records':len(data),'distinct_tasks':len({(x.get('round'),x.get('case')) for x in manifest}),'records_detail':manifest},ensure_ascii=False,indent=2),encoding='utf8')
print('records',len(data),'distinct task ids',len({(x.get('round'),x.get('case')) for x in manifest}),'diagnostics',sum(x['kind']=='actual_diagnostic_repair' for x in manifest),'real-code records',sum(x['source_type']=='real_code_artificial_regression' for x in manifest))
