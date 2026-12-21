"""Build multi-file repair examples from previously Unity-validated mutations."""
import difflib,itertools,json,pathlib,re,shutil
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
source=json.loads((R/'experiments/round39/real_training/cases.json').read_text(encoding='utf8'))
verification=R/'experiments/round39/real_training/validation'
reference=json.loads((verification/'reference/result.json').read_text(encoding='utf8'))['cases']
mutants=json.loads((verification/'injected/result.json').read_text(encoding='utf8'))['cases']
families={}
for case in source:
 if reference[case['id']]['status']!='pass' or mutants[case['id']]['status']!='test_fail':raise ValueError('unverified source case '+case['id'])
 families.setdefault((case['source_project'],case['family']),[]).append(case)
def rename(src,suffix):
 for old in ('Defs','SaveData'):src=re.sub(r'\b'+old+r'\b',old+suffix,src)
 return src
def patch(broken,fixed,filename):
 a=0
 while a<min(len(broken),len(fixed)) and broken[a]==fixed[a]:a+=1
 b=0
 while b<min(len(broken)-a,len(fixed)-a) and broken[-1-b]==fixed[-1-b]:b+=1
 for context in range(12,100,4):
  start=max(0,a-context);end=len(broken)-b+context;end=min(len(broken),end)
  suffix=len(broken)-end; old=broken[start:end];new=fixed[start:len(fixed)-suffix if suffix else len(fixed)]
  if broken.count(old)==1 and broken.replace(old,new,1)==fixed:return {'filename':filename,'old':old,'new':new}
 raise ValueError('no unique patch')
cases=[]
for project in ('harvest','digger'):
 groups=[v for (p,_),v in sorted(families.items()) if p==project]
 for pair in itertools.combinations(groups,2):
  for j in range(2):
   first=pair[0][j%len(pair[0])];second=pair[1][j%len(pair[1])]
   initial={};gold={};tests=[]
   for item,suffix in ((first,'A'),(second,'B')):
    filename='File'+suffix+'.cs';initial[filename]=rename(item['initial']['GameSnippet.cs'],suffix);gold[filename]=rename(item['reference']['GameSnippet.cs'],suffix)
    tests.append('{'+rename(item['test'],suffix)+'}')
   cases.append({'id':f'{project}_pair_{len(cases)+1:02d}','project':project,'families':[first['family'],second['family']],
    'request':first['request']+' Also: '+second['request'],'initial':initial,'reference':gold,
    'test':' '.join(tests),'source_ids':[first['id'],second['id']]})
if len(cases)!=12:raise ValueError('expected twelve pair variants')
H.mkdir(parents=True,exist_ok=True);(H/'pairs.json').write_text(json.dumps(cases,indent=2,ensure_ascii=False),encoding='utf8')
P=H/'project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False)
for part in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round35/project'/part,P/part)
old=(R/'experiments/round35/project/Assets/Editor/Round22Checks.cs').read_text(encoding='utf8')
pre=old.split('switch(id){',1)[0]+'switch(id){';post='}Debug.Log("R22_PASS '+old.split('}Debug.Log("R22_PASS ',1)[1]
(P/'Assets/Editor/Round22Checks.cs').write_text(pre+'\n'.join('case '+json.dumps(c['id'])+': {'+c['test']+'break;}' for c in cases)+post,encoding='utf8')
print('prepared',len(cases),'two-file combinations of six pre-existing method families')
