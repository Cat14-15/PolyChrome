"""Mix checked multi-file fixes with replay; reserve Dalmaru for evaluation."""
import hashlib,json,pathlib,random
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
def make_patch(broken,fixed,filename):
 a=0
 while a<min(len(broken),len(fixed)) and broken[a]==fixed[a]:a+=1
 b=0
 while b<min(len(broken)-a,len(fixed)-a) and broken[-1-b]==fixed[-1-b]:b+=1
 for context in range(12,100,4):
  start=max(0,a-context);end=min(len(broken),len(broken)-b+context);suffix=len(broken)-end
  old=broken[start:end];new=fixed[start:len(fixed)-suffix if suffix else len(fixed)]
  if broken.count(old)==1 and broken.replace(old,new,1)==fixed:return {'filename':filename,'old':old,'new':new}
 raise ValueError('no unique patch')

def prompt(files,request):
 return ('Fix both supplied C# files according to the request. Preserve unrelated code and public APIs. '
         'Return only JSON mapping each filename to an object with old and new strings; each old must occur exactly once.\nRequest: '
         +request+'\nFiles: '+json.dumps(files,ensure_ascii=False))

cases=json.loads((H/'pairs.json').read_text(encoding='utf8'))
for mode,expected in [('reference','pass'),('injected','test_fail')]:
 results=json.loads((H/'validation'/mode/'result.json').read_text(encoding='utf8'))['cases']
 if any(results[c['id']]['status']!=expected for c in cases):raise ValueError('case validation failed: '+mode)
records=[]
for c in cases:
 patches={filename:{k:v for k,v in make_patch(c['initial'][filename],c['reference'][filename],filename).items() if k!='filename'} for filename in c['initial']}
 records.append({'messages':[{'role':'user','content':prompt(c['initial'],c['request'])},{'role':'assistant','content':json.dumps(patches,ensure_ascii=False)}]})
replay=[json.loads(x) for x in (R/'experiments/round39/training_v2.jsonl').read_text(encoding='utf8').splitlines()]
random.Random(41).shuffle(replay)
# Revisit each two-file pair once, but keep one explicit replay stream.
records=records+records+replay[:48];random.Random(41).shuffle(records)
path=H/'training.jsonl';path.write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in records),encoding='utf8')
manifest={'multi_file_distinct_variants':len(cases),'multi_file_records':len(cases)*2,'replay_records':48,'total_records':len(records),
 'source_projects':['TinyHarvest','TinyDigger'],'method_families':len({f for c in cases for f in c['families']}),
 'two_file_context':'renamed, combined minimal wrappers derived from real game methods, not original full projects',
 'holdout':'previously used Dalmaru whole-project two-file task, excluded from these training examples',
 'train_sha256':hashlib.sha256(path.read_bytes()).hexdigest()}
(H/'manifest.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False),encoding='utf8');print(json.dumps(manifest,ensure_ascii=False))
