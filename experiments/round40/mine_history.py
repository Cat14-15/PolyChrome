"""Collect small, single-C#-file commits from local project history, read-only."""
import hashlib,json,pathlib,subprocess
H=pathlib.Path(__file__).resolve().parent
root=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project')
projects=['AirCore','Emberwrought']
def git(project,*args):
 return subprocess.run(['git','-C',str(root/project),*args],check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE).stdout
rows=[];seen=set()
for project in projects:
 commits=git(project,'rev-list','--max-count=180','HEAD').decode().splitlines()
 for commit in commits:
  parents=git(project,'rev-list','--parents','-n','1',commit).decode().split()
  if len(parents)!=2:continue
  subject=git(project,'show','-s','--format=%s',commit).decode('utf8','replace').strip()
  if not 8<=len(subject)<=150:continue
  paths=git(project,'diff-tree','--no-commit-id','--name-only','-r','--diff-filter=M',commit,'--','Assets').decode('utf8','replace').splitlines()
  # A short, focused commit with one modified source file has a less ambiguous description.
  sources=[p for p in paths if p.endswith('.cs') and not any('/'+x+'/' in '/'+p+'/' for x in ('Editor','Plugins','ThirdParty','Samples'))]
  if len(sources)!=1:continue
  path=sources[0]
  try:
   before=git(project,'show',parents[1]+':'+path).decode('utf-8-sig')
   after=git(project,'show',commit+':'+path).decode('utf-8-sig')
  except (subprocess.CalledProcessError,UnicodeDecodeError):continue
  if not 100<=len(before)<=2000 or not 100<=len(after)<=2000 or before==after:continue
  sha=hashlib.sha256(after.encode()).hexdigest()
  if sha in seen:continue
  seen.add(sha);filename=pathlib.PurePosixPath(path).name
  prompt='Update the supplied C# file according to the requested change. Preserve unrelated code. Return only one JSON object mapping the supplied filename to its complete updated source.\nRequest: '+subject+'\nFiles: '+json.dumps({filename:before},ensure_ascii=False)
  rows.append({'project':project,'commit':commit,'path':path,'subject':subject,'before_sha256':hashlib.sha256(before.encode()).hexdigest(),'after_sha256':sha,'messages':[{'role':'user','content':prompt},{'role':'assistant','content':json.dumps({filename:after},ensure_ascii=False)}]})
  if sum(r['project']==project for r in rows)>=30:break
out=H/'history.jsonl';out.write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows),encoding='utf8')
print('historical examples:',len(rows),{p:sum(r['project']==p for r in rows) for p in projects})
