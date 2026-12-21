"""Local versioned, fail-closed state snapshots. No live IDE integration."""
import hashlib,json,pathlib,re

class StateError(ValueError): pass

def sha(data):return hashlib.sha256(data).hexdigest()

def read_under(root,relative):
 root=pathlib.Path(root).resolve(strict=True)
 if not isinstance(relative,str) or not relative or pathlib.PureWindowsPath(relative).is_absolute():raise StateError('invalid relative path')
 path=(root/relative).resolve(strict=True)
 try:path.relative_to(root)
 except ValueError:raise StateError('reference escapes root')
 if not path.is_file():raise StateError('reference is not a file')
 return path.read_bytes()

def validate_evidence(root, spec):
 required={'task_id','status','source_paths','result_path','log_path','dll_path'}
 if set(spec)!=required or spec['status'] not in ('pass','test_fail') or not spec['source_paths']:
  raise StateError('invalid evidence schema')
 try:
  result=json.loads(read_under(root,spec['result_path']));row=result['cases'][spec['task_id']]
  log=read_under(root,spec['log_path']).decode('utf8',errors='replace')
  dll=read_under(root,spec['dll_path']);prefix='R22_PASS ' if spec['status']=='pass' else 'R22_FAIL '
  if row['status']!=spec['status'] or row.get('reviewed_dll_sha256')!=sha(dll):raise StateError('result or reviewed DLL mismatch')
  pattern=r'^'+re.escape(prefix+spec['task_id'])+(r'\s*$' if spec['status']=='pass' else r':')
  if not re.search(pattern,log,re.M):raise StateError('Unity outcome marker missing')
  for relative in spec['source_paths']:
   name=pathlib.PurePath(relative).name
   if name not in row['files'] or read_under(root,relative).decode('utf-8-sig')!=row['files'][name]:raise StateError('source differs from checked result')
  if {pathlib.PurePath(x).name for x in spec['source_paths']}!=set(row['files']):raise StateError('source inventory differs from checked result')
 except (OSError,KeyError,TypeError,json.JSONDecodeError,UnicodeError) as e:raise StateError('evidence unreadable or incomplete') from e
 return True

def capture(root, manifest_path, *, task_path, evidence, parent=None):
 root=pathlib.Path(root).resolve(strict=True);out=root/manifest_path
 try:out.resolve().relative_to(root)
 except ValueError:raise StateError('manifest escapes root')
 if out.exists():raise StateError('refusing overwrite')
 try:
  task=json.loads(read_under(root,task_path))
  if not all(task.get(k) for k in ('task_id','engine_version','request','allowed')):raise StateError('task missing required fields')
  if task['task_id']!=evidence['task_id']:raise StateError('task/evidence mismatch')
  validate_evidence(root,evidence)
  paths=[task_path,evidence['result_path'],evidence['log_path'],evidence['dll_path'],*evidence['source_paths']]
  if len(paths)!=len(set(paths)):raise StateError('duplicate references')
  files={p:sha(read_under(root,p)) for p in paths}
  parent_ref=None
  if parent:
   parent_data=read_under(root,parent);parent_obj=json.loads(parent_data)
   if parent_obj['task_id']!=task['task_id']:raise StateError('parent belongs to another task')
   parent_ref={'path':parent,'sha256':sha(parent_data)}
  manifest={'schema':1,'task_id':task['task_id'],'task_path':task_path,'evidence':evidence,'files':files,'parent':parent_ref}
  out.parent.mkdir(parents=True,exist_ok=True)
  with out.open('x',encoding='utf8') as f:json.dump(manifest,f,indent=2,ensure_ascii=False)
  return manifest
 except (OSError,KeyError,TypeError,json.JSONDecodeError) as e:raise StateError('snapshot capture failed') from e

def restore(root,manifest_path):
 root=pathlib.Path(root).resolve(strict=True)
 try:
  m=json.loads(read_under(root,manifest_path))
  if set(m)!={'schema','task_id','task_path','evidence','files','parent'} or m['schema']!=1:raise StateError('invalid manifest')
  expected={m['task_path'],m['evidence']['result_path'],m['evidence']['log_path'],m['evidence']['dll_path'],*m['evidence']['source_paths']}
  if set(m['files'])!=expected:raise StateError('manifest reference inventory mismatch')
  for p,h in m['files'].items():
   if sha(read_under(root,p))!=h:raise StateError('stale or modified reference: '+p)
  if m['parent'] and sha(read_under(root,m['parent']['path']))!=m['parent']['sha256']:raise StateError('parent manifest changed')
  validate_evidence(root,m['evidence'])
  task=json.loads(read_under(root,m['task_path']))
  if task['task_id']!=m['task_id'] or m['evidence']['task_id']!=m['task_id']:raise StateError('task identity mismatch')
  return {'task':{k:task[k] for k in ('task_id','engine_version','request','allowed')},'status':m['evidence']['status'],'sources':{p:read_under(root,p).decode('utf-8-sig') for p in m['evidence']['source_paths']},'original_record':m['task_path'],'manifest':manifest_path}
 except StateError:raise
 except (OSError,KeyError,TypeError,json.JSONDecodeError,UnicodeError) as e:raise StateError('restore unavailable; do not use stale snapshot') from e

