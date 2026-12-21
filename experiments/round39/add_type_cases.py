"""Add compile-error variants before any candidate evaluation begins."""
import json,pathlib
H=pathlib.Path(__file__).resolve().parent
if (H/'evaluation').exists():raise SystemExit('evaluation already started')
p=H/'holdout_cases.json';rows=json.loads(p.read_text(encoding='utf8'))
if len(rows)!=40:raise SystemExit('expected original 40 cases')
specs=[('angler_Level_01','return s.line;','return s.line.ToString();'),
 ('angler_Level_02','return s.hook;','return s.hook.ToString();'),
 ('angler_AddLevel_01','s.line++;','s.line = "bad";'),
 ('angler_AddLevel_02','s.hook++;','s.hook = "bad";'),
 ('kitchen_HatBit_01','i < 11 ? i :','i < 11 ? "bad" :'),
 ('kitchen_ApronBit_01','i < 10 ? 11 + i :','i < 10 ? "bad" :'),
 ('kitchen_StationFor_01','return Kind.Board;','return "Board";'),
 ('kitchen_CrateChar_01',"return 'b';",'return "b";')]
new=[]
for n,(source_id,before,after) in enumerate(specs):
 source=next(c for c in rows if c['id']==source_id)
 c=dict(source);original=next(iter(c['reference'].values()))
 if original.count(before)!=1:raise ValueError('mutation not unique '+source_id)
 c['id']='type_error_'+str(n+1).zfill(2);c['initial']={'GameSnippet.cs':original.replace(before,after,1)}
 c['mutation']={'from':before,'to':after};c['compiler_diagnostic']=True;new.append(c)
backup=H/'holdout_cases_before_type.json'
if backup.exists():raise SystemExit('type cases already added')
backup.write_text(json.dumps(rows,indent=2,ensure_ascii=False),encoding='utf8')
p.write_text(json.dumps(rows+new,indent=2,ensure_ascii=False),encoding='utf8')
checker=H/'project/Assets/Editor/Round22Checks.cs';old=checker.read_text(encoding='utf8')
extra='\n'.join('case '+json.dumps(x['id'])+': {'+x['test']+'break;}' for x in new)
marker='}Debug.Log("R22_PASS '
if old.count(marker)!=1:raise ValueError('checker marker mismatch')
checker.write_text(old.replace(marker,extra+'\n'+marker),encoding='utf8')
print('holdout cases',len(rows)+len(new),'new compiler error variants',len(new))
