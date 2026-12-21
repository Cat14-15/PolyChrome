"""Explicit source-backed session snapshot. This is a local prototype, not a live session manager."""
import hashlib,json,pathlib,re,subprocess

class ContextError(ValueError): pass


def digest(data): return hashlib.sha256(data).hexdigest()


def token_count(text, tokenizer, model):
    p=subprocess.run([str(tokenizer),'-m',str(model),'--stdin','--ids','--show-count'],
                     input=text,text=True,encoding='utf8',capture_output=True,timeout=45)
    m=re.search(r'Total number of tokens:\s*(\d+)',p.stdout+'\n'+p.stderr)
    if p.returncode or not m: raise ContextError('token count unavailable')
    return int(m.group(1))


def budget(used, reserve, limit, overhead=0):
    if any(type(x) is not int or x<0 for x in (used,reserve,limit,overhead)) or not limit:
        raise ContextError('invalid budget')
    return {'used':used,'reserve':reserve,'overhead':overhead,'limit':limit,
            'rollover_required':used+reserve+overhead>=limit}


def write_source(directory, record):
    root=pathlib.Path(directory);root.mkdir(parents=True,exist_ok=True)
    # Explicit local task data only; no chat export or implicit project collection.
    required={'task_id','engine_version','request','allowed','files','recent','history'}
    if set(record)!=required or not all(record[k] for k in required): raise ContextError('missing source field')
    if not isinstance(record['allowed'],list) or not isinstance(record['files'],dict) or not isinstance(record['history'],list): raise ContextError('invalid source shape')
    path=root/'source.json'
    raw=json.dumps(record,ensure_ascii=False,indent=2).encode('utf8')
    try:
        with path.open('xb') as f:f.write(raw)
    except FileExistsError:raise ContextError('source already exists')
    return {'path':'source.json','sha256':digest(raw)}


def create_snapshot(directory, ref):
    root=pathlib.Path(directory);src=(root/ref['path']).resolve()
    if src.parent!=root.resolve() or src.name!='source.json': raise ContextError('invalid reference')
    data=src.read_bytes()
    if digest(data)!=ref['sha256']: raise ContextError('source hash mismatch')
    original=json.loads(data)
    for k in ('task_id','engine_version','request','allowed','files','recent'):
        if not original.get(k):raise ContextError('incomplete source')
    snapshot={'schema':1,'task_id':original['task_id'],'source_ref':ref,
              'request':original['request'],'engine_version':original['engine_version'],
              'allowed':original['allowed'],'files':original['files'],'recent':original['recent']}
    out=root/'snapshot.json';raw=json.dumps(snapshot,ensure_ascii=False,indent=2).encode('utf8')
    try:
        with out.open('xb') as f:f.write(raw)
    except FileExistsError:raise ContextError('snapshot already exists')
    return snapshot


def restore(directory):
    root=pathlib.Path(directory);snap=json.loads((root/'snapshot.json').read_text(encoding='utf8'))
    if set(snap)!={'schema','task_id','source_ref','request','engine_version','allowed','files','recent'} or snap['schema']!=1:
        raise ContextError('snapshot schema or required fields invalid')
    ref=snap['source_ref'];src=(root/ref['path']).resolve()
    if src.parent!=root.resolve() or src.name!='source.json': raise ContextError('invalid reference')
    data=src.read_bytes()
    if digest(data)!=ref['sha256']: raise ContextError('source hash mismatch')
    source=json.loads(data)
    for k in ('task_id','engine_version','request','allowed','files','recent'):
        if k not in snap or snap[k]!=source.get(k):raise ContextError('snapshot differs from source: '+k)
    return {k:snap[k] for k in ('task_id','engine_version','request','allowed','files','recent')}
