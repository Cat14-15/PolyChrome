import json,pathlib,shutil,clm
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];P=H/'project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False)
for n in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round29/project'/n,P/n)
shutil.copy(R/'experiments/round29/project/Assets/Editor/Round22Checks.cs',P/'Assets/Editor/Round22Checks.cs')
cases=[x for x in json.loads((R/'experiments/round29/cases.json').read_text(encoding='utf8')) if x['id'] in ('odd_mean','permit','queue_capacity','cooldown')]
(H/'cases.json').write_text(json.dumps(cases,indent=2),encoding='utf8')
for c in cases:
 history=[{'role':'user','text':c['request']},{'role':'assistant','text':'I will preserve the specified constraints.'}]
 for i in range(95):history.append({'role':'user','text':f'Progress note {i}: keep project history for future reference and continue the existing work without changing unrelated files.'})
 history.append({'role':'user','text':'Continue the earlier repair, preserving the original requirements.'})
 source=dict(task_id=c['id'],engine_version='6000.5.0f1',request=c['request'],allowed=c['allowed'],files=c['initial'],recent=history[-1]['text'],history=history)
 directory=H/'memory'/c['id'];ref=clm.write_source(directory,source);clm.create_snapshot(directory,ref)
print('prepared',len(cases),'snapshots; original records preserved')
