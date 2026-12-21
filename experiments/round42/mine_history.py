"""Read real project commits; retain small, localized C# edits with provenance."""
import difflib,hashlib,json,pathlib,re,subprocess
H=pathlib.Path(__file__).resolve().parent;ROOT=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project')
def git(project,*args):return subprocess.run(['git','-C',str(ROOT/project),*args],check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE).stdout
def words(s):return {x.lower() for x in re.findall(r'[A-Z]?[a-z]+|[A-Z]+(?=[A-Z][a-z]|$)',s) if len(x)>3}
stop={'with','from','code','script','game','world','system','update','changes','asset','stage','scene','logic','using'}
records=[];seen=set()
for project in ('AirCore','Emberwrought'):
 for commit in git(project,'rev-list','--max-count=100','HEAD').decode().splitlines():
  parent=git(project,'rev-list','--parents','-n','1',commit).decode().split()
  if len(parent)!=2:continue
  subject=git(project,'show','-s','--format=%s',commit).decode('utf8','replace').strip()
  paths=git(project,'diff-tree','--no-commit-id','--name-only','-r','--diff-filter=M',commit,'--','Assets').decode('utf8','replace').splitlines()
  for path in paths:
   if not path.endswith('.cs') or any('/'+s+'/' in '/'+path+'/' for s in ('Editor','Plugins','ThirdParty','Samples','Photon','TextMesh Pro')):continue
   if not (words(pathlib.PurePosixPath(path).stem)&(words(subject)-stop)):continue
   try:
    before=git(project,'show',parent[1]+':'+path).decode('utf-8-sig')
    after=git(project,'show',commit+':'+path).decode('utf-8-sig')
   except (subprocess.CalledProcessError,UnicodeDecodeError):continue
   if not 100<=len(before)<=5000 or not 100<=len(after)<=5000 or before==after:continue
   edits=[op for op in difflib.SequenceMatcher(a=before,b=after,autojunk=False).get_opcodes() if op[0]!='equal']
   if not edits:continue
   a0=edits[0][1];a1=edits[-1][2];b0=edits[0][3];b1=edits[-1][4]
   if a1-a0>1000 or b1-b0>1000:continue
   for context in (24,48,96,160):
    start=max(0,a0-context);end=min(len(before),a1+context);suffix=len(before)-end
    old=before[start:end];new=after[start:len(after)-suffix if suffix else len(after)]
    if before.count(old)==1 and before.replace(old,new,1)==after:break
   else:continue
   sha=hashlib.sha256((before+'\0'+after).encode()).hexdigest()
   if sha in seen:continue
   seen.add(sha);filename=pathlib.PurePosixPath(path).name
   prompt=('Update the supplied Unity C# file for the requested change. Preserve unrelated code. '
           'Return only a JSON object with old and new strings; old must occur exactly once in the supplied file.\nRequest: '
           +subject+'\nFile: '+filename+'\nSource:\n'+before)
   records.append({'project':project,'commit':commit,'path':path,'subject':subject,'before':before,'after':after,'source_sha256':sha,
    'messages':[{'role':'user','content':prompt},{'role':'assistant','content':json.dumps({'old':old,'new':new},ensure_ascii=False)}]})
out=H/'history_candidates.jsonl';out.write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in records),encoding='utf8')
print('candidate actual historical edits',len(records),{p:sum(x['project']==p for x in records) for p in ('AirCore','Emberwrought')})
