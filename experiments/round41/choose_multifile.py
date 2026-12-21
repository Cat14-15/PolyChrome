import json,pathlib
from selection import Candidate,select
H=pathlib.Path(__file__).resolve().parent
def load(name):
 path=H/'evaluation'/name/'result.json';row=json.loads(path.read_text(encoding='utf8'));status=row['status']
 if status=='pass':verification='pass'
 elif status in ('rejected','test_fail','compile_fail'):verification='fail'
 elif status in ('pending_review','unity_not_run'):verification='unknown'
 else:raise ValueError('unexpected status '+status)
 return Candidate('base' if name=='base' else 'expert',verification,str(path.parent/'candidate')),status
base,base_status=load('base');expert,expert_status=load('gated');chosen=select(base,expert)
out={'base_status':base_status,'expert_status':expert_status,'selected':chosen.name,
     'selected_verification':chosen.verification,'candidate':chosen.payload if chosen.verification=='pass' else None,
     'note':'The base is preferred if both pass. No unchecked or failing output is reported as a verified solution.'}
(H/'selection.json').write_text(json.dumps(out,indent=2),encoding='utf8');print(json.dumps(out))
