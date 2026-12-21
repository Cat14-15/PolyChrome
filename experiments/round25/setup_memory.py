import hashlib,json,pathlib,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];sys.path.insert(0,str(H));import experience
source=R/'experiments/round23'; cases={x['id']:x for x in json.loads((source/'cases.json').read_text(encoding='utf8'))}; results=json.loads((source/'runs/full/attempt1/result.json').read_text(encoding='utf8'))['cases']
# Abstracted notes, not source code. The earlier exercises are intentionally related, so this is a near-transfer pilot.
notes={
'health':'For health and damage, clamp the initial maximum and reject nonpositive damage before lowering existing current state.',
'wrap':'For wrap index and count, guard nonpositive count and normalize a negative remainder into the valid interval.',
'average':'For arithmetic mean of array values, return zero for null or empty arrays before division.',
'score':'For an existing score property, add nonnegative points to that same property, ignore negative points, and reset it rather than introducing parallel state.',
'pair_state':'For a stored flag and reader, set the existing property and check for null before reading the actual declared property.',
'pair_event':'For event source and counter, invoke the declared event and subscribe exactly once, guarding null sources.',
'pair_scale':'For factor configuration and reader, clamp the stored factor and check for null before accessing its actual declared property.',
'pair_call':'For dealer and target, guard null and use the method that is actually declared by the dealer.'}
db=experience.connect(H/'experiences.sqlite')
for id,note in notes.items():
 row=results[id]
 if row['status']!='pass' or not row.get('reviewed_dll_sha256'):raise RuntimeError('missing verified run: '+id)
 c=cases[id]; digest=hashlib.sha256(json.dumps(c['initial'],sort_keys=True).encode()).hexdigest()
 record=dict(id='r23-'+id,domain='Unity',engine_version='6000.5.0f1',project_hash=digest,task_id='r23-'+id,split='development',problem=c['request'],guidance=note,evidence='round23/runs/full/attempt1/result.json case '+id+'; reviewed DLL sha256 '+row['reviewed_dll_sha256'])
 experience.add(db,record);experience.set_status(db,record['id'],'approved')
db.close();print('experience records',len(notes))
