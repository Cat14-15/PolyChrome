import json,pathlib,shutil,importlib.util
from types import SimpleNamespace
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];D=H/'audit'
if D.exists():raise SystemExit('audit already exists')
(D/'project/Assets/Editor').mkdir(parents=True)
for x in ('Packages','ProjectSettings'):shutil.copytree(H/'project'/x,D/'project'/x)
cases={c['id']:c for c in json.loads((H/'cases.json').read_text(encoding='utf8'))}
tests={'storage':'var t=Find("Container");var x=Activator.CreateInstance(t,new object[]{5});var m=Find("Conveyor").GetMethod("Send");Check((bool)m.Invoke(null,new object[]{x,3}),"first deposit");Check(!(bool)m.Invoke(null,new object[]{x,3}),"remaining capacity");Check((int)t.GetProperty("Used").GetValue(x)==3,"state after refusal");', 'cooldown':'var t=Find("TimerGate");var x=Activator.CreateInstance(t);var m=Find("GateClient").GetMethod("Try");Check((bool)m.Invoke(null,new object[]{x,1f}),"first");Check((bool)m.Invoke(null,new object[]{x,4f}),"boundary");Check(!(bool)m.Invoke(null,new object[]{x,4.5f}),"after success cooldown");Check((bool)m.Invoke(null,new object[]{x,7f}),"next boundary");'}
work=[]
for id in tests:
 work.append((id+'_gold',cases[id]['reference'],tests[id]))
 for arm in ('baseline','relevant','irrelevant'):
  for a in (0,1):
   row=json.loads((H/'runs'/arm/('attempt'+str(a))/'result.json').read_text(encoding='utf8'))['cases'][id]
   if row['status']=='pass':work.append((id+'_'+arm+'_'+str(a),row['files'],tests[id]))
old=(H/'project/Assets/Editor/Round22Checks.cs').read_text(encoding='utf8');pre=old.split('switch(id){',1)[0]+'switch(id){';post='}Debug.Log("R22_PASS '+old.split('}Debug.Log("R22_PASS ',1)[1]
(D/'project/Assets/Editor/Round22Checks.cs').write_text(pre+'\n'.join('case '+json.dumps(id)+': {'+test+'break;}' for id,files,test in work)+post,encoding='utf8')
s=importlib.util.spec_from_file_location('engine',R/'experiments/round22/run.py');old=importlib.util.module_from_spec(s);s.loader.exec_module(old);old.HERE=D
out=D/'runs'/'attempt0';out.mkdir(parents=True);rows={}
for id,files,test in work:
 folder=out/id;folder.mkdir();rows[id]=old.compile_files({'id':id},files,folder)
old.write(out/'result.json',{'cases':rows});print('audit cases',len(rows),flush=True)
old.check(SimpleNamespace(folder=str(out),reviewed=True))
