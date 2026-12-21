"""Build an old/new patch training set from previously Unity-validated synthetic cases."""
import hashlib,json,pathlib
R=pathlib.Path(__file__).resolve().parent.parent
data=[]; provenance=[]
for round in (23,25,27,28,29):
 root=R/'experiments'/f'round{round}'
 cases=json.loads((root/'cases.json').read_text(encoding='utf8'))
 report=json.loads((root/'runs/golden/attempt0/result.json').read_text(encoding='utf8'))['cases']
 for c in cases:
  if len(c['initial'])!=1 or len(c['reference'])!=1 or report.get(c['id'],{}).get('status')!='pass':continue
  name,src=next(iter(c['initial'].items())); ref=c['reference'].get(name)
  if ref is None or src==ref or report[c['id']].get('files')!={name:ref}:continue
  a=0
  while a<min(len(src),len(ref)) and src[a]==ref[a]:a+=1
  b=0
  while b<len(src)-a and b<len(ref)-a and src[len(src)-1-b]==ref[len(ref)-1-b]:b+=1
  end=len(src)-b;rend=len(ref)-b
  while (a==end or src.count(src[a:end])!=1) and (a>0 or end<len(src)):
   if a>0:a-=1
   elif end<len(src):end+=1;rend+=1
  old,new=src[a:end],ref[a:rend]
  if not old or src.count(old)!=1 or src.replace(old,new,1)!=ref:continue
  prompt='Repair the C# source for the request with the smallest change. Preserve API and unrelated code. Return only JSON with exactly two string keys old and new. old must be an exact unique contiguous substring of the source. new is its complete replacement.\nRequest: '+c['request']+'\nSource:\n'+src
  answer=json.dumps({'old':old,'new':new},ensure_ascii=False)
  data.append({'messages':[{'role':'user','content':prompt},{'role':'assistant','content':answer}]})
  provenance.append({'round':round,'case':c['id'],'file':name,'reference_sha256':hashlib.sha256(ref.encode()).hexdigest(),'unity_result':str(root/'runs/golden/attempt0/result.json')})
out=R/'training/round36_train.jsonl';meta=R/'training/round36_sources.json'
if out.exists() or meta.exists():raise SystemExit('Refusing to overwrite prepared dataset')
out.write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in data),encoding='utf8')
meta.write_text(json.dumps({'examples':len(data),'source':'Previously Unity-validated synthetic tasks; round35 excluded','examples_detail':provenance},indent=2,ensure_ascii=False),encoding='utf8')
print('training examples:',len(data),'rounds:',sorted({x['round'] for x in provenance}))
