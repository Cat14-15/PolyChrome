import hashlib,importlib.util,json,pathlib,shutil
from types import SimpleNamespace
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];P=H/'project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False)
for n in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round30/project'/n,P/n)
shutil.copy(R/'experiments/round30/project/Assets/Editor/Round22Checks.cs',P/'Assets/Editor/Round22Checks.cs')
source=R/'experiments/round30/runs/clm/attempt0';data=json.loads((source/'result.json').read_text(encoding='utf8'));out=H/'runs/recheck/attempt0';out.mkdir(parents=True,exist_ok=False)
for id,row in data['cases'].items():
 sub=out/id;sub.mkdir();orig=source/id/(id+'.dll');dst=sub/(id+'.dll');shutil.copyfile(orig,dst)
 if hashlib.sha256(dst.read_bytes()).hexdigest()!=row['reviewed_dll_sha256']:raise RuntimeError('reviewed DLL mismatch')
 for name,text in row['files'].items():(sub/name).write_text(text,encoding='utf8')
 row['dll']=str(dst);row['status']='pending_review'
(out/'result.json').write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8')
s=importlib.util.spec_from_file_location('e',R/'experiments/round22/run.py');old=importlib.util.module_from_spec(s);s.loader.exec_module(old);old.HERE=H
print('Prepared previously reviewed unchanged DLLs:',len(data['cases']),flush=True)
old.check(SimpleNamespace(folder=str(out),reviewed=True))
