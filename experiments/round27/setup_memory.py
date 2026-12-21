import hashlib,json,pathlib,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];sys.path.insert(0,str(R/'experiments/round25'));import experience
p=R/'experiments/round23';cases={x['id']:x for x in json.loads((p/'cases.json').read_text(encoding='utf8'))};results=json.loads((p/'runs/full/attempt1/result.json').read_text(encoding='utf8'))['cases']
notes={'inventory':'Check capacity before changing the existing count, reject invalid additions and retain state on failure.','cooldown':'Keep per-instance state and update the last successful use only on success; test the exact time boundary.'}
db=experience.connect(H/'experiences.sqlite')
for id,note in notes.items():
 row=results[id]
 if row['status']!='pass' or not row.get('reviewed_dll_sha256'):raise ValueError('no evidence')
 c=cases[id];h=hashlib.sha256(json.dumps(c['initial'],sort_keys=True).encode()).hexdigest()
 experience.add(db,dict(id='r23-'+id,domain='Unity',engine_version='6000.5.0f1',project_hash=h,task_id='r23-'+id,split='development',problem=c['request'],guidance=note,evidence='round23 full attempt1 '+id+' reviewed SHA '+row['reviewed_dll_sha256']));experience.set_status(db,'r23-'+id,'approved')
db.close();print('added 2 checked summaries')
