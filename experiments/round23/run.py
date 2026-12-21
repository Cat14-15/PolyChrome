"""Roslyn-localized repair with constrained body edits, plus language controls."""
import argparse,hashlib,importlib.util,json,pathlib,subprocess,time
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
spec=importlib.util.spec_from_file_location('round22_engine',R/'experiments/round22/run.py')
old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old);old.HERE=H
ANALYZER=H/'analyzer/bin/Debug/net9.0/Analyzer.dll'
LANGUAGE_CASES={'health','approach','pair_state','event'}
POLICY='''Repair only the listed editable targets. Return ONLY a flat JSON object mapping target IDs to C# code strings.
Shape: {"TARGET_ID": "CSHARP_STATEMENTS_OR_PRIVATE_MEMBERS"}. Use real target IDs and real C# code.
Do NOT use an edits array. Do NOT return objects with id/code fields.
For kind body, code MUST be C# statements ONLY. The tool adds the outer { and }.
Do NOT include the method signature or the outer body braces. Include all required statements.
For kind private_members, code may contain only explicitly private fields or helper methods.
Do not reproduce entire files or public declarations. Do not add fields if an existing field can be used.
Use only IDs in the target table. Omit targets that do not need changing. Each ID at most once.
Resolve cross-file calls using the actual declarations and edges shown. Correct all requirements,
including negative, zero and null cases. Use System.Math or UnityEngine.Mathf, never unqualified Math/Mathf
unless an appropriate using exists. Preserve existing APIs, data and correct behavior.'''

def analyze(files,folder):
 folder.mkdir(parents=True,exist_ok=True);inp=folder/'analysis_input.json'
 old.write(inp,dict(files=files,unity=str(old.UNITY)))
 r=subprocess.run(['dotnet',str(ANALYZER),'inspect',str(inp)],capture_output=True,timeout=30,creationflags=old.FLAGS)
 if r.returncode:raise RuntimeError(r.stderr.decode('utf8',errors='replace')[:1000])
 data=json.loads(r.stdout.decode('utf8'));old.write(folder/'analysis.json',data);return data

def strict_json(answer):
 def pairs(items):
  d={}
  for k,v in items:
   if k in d:raise ValueError('Duplicate key: '+k)
   d[k]=v
  return d
 return json.loads(answer,object_pairs_hook=pairs)

def apply_edits(files,analysis,answer,folder):
 data=strict_json(answer)
 if not isinstance(data,dict) or not all(isinstance(v,str) for v in data.values()):raise ValueError('Expected flat target-ID to code-string map')
 edits=[dict(id=k,code=v) for k,v in data.items()];targets={t['id']:t for t in analysis['targets']};seen=set();validated=[]
 if not 1<=len(edits)<=12:raise ValueError('Expected 1 to 12 edits')
 for e in edits:
  if not isinstance(e,dict) or set(e)!={'id','code'} or not isinstance(e['code'],str):raise ValueError('Expected id/code edit')
  if e['id'] not in targets or e['id'] in seen:raise ValueError('Unknown or duplicate target')
  seen.add(e['id']);t=targets[e['id']]
  if t['kind']=='body':e['code']='{\n'+e['code']+'\n}'
  validated.append(dict(kind=t['kind'],code=e['code']))
 if sum(len(e['code']) for e in edits)>4000:raise ValueError('Edit budget exceeded: 4000 characters')
 validation=folder/'edit_validation.json';old.write(validation,dict(edits=validated))
 result=subprocess.run(['dotnet',str(ANALYZER),'validate',str(validation)],capture_output=True,timeout=30,creationflags=old.FLAGS)
 if result.returncode:raise ValueError('Edit scope/syntax rejected: '+result.stderr.decode('utf8',errors='replace').splitlines()[0][:500])
 out=dict(files)
 for name in files:
  changes=[(targets[e['id']],e['code']) for e in edits if targets[e['id']]['file']==name]
  # Roslyn spans count UTF-16 code units, not Python Unicode code points.
  buf=files[name].encode('utf-16-le')
  for t,code in sorted(changes,key=lambda x:x[0]['start'],reverse=True):
   start=t['start']*2;end=start+t['length']*2
   if t['kind']=='private_members':code='\n'+code+'\n'
   buf=buf[:start]+code.encode('utf-16-le')+buf[end:]
  out[name]=buf.decode('utf-16-le')
 if out==files:raise ValueError('No source change; repeated candidate rejected')
 return out

def json_grammar(keys):
 # This runtime feeds the forced Qwen assistant prefix through its grammar.
 keyrule=' | '.join(json.dumps(json.dumps(k)) for k in keys)
 return r'''root ::= prefix? object
prefix ::= "<|im_start|>assistant" ws "<think>" ws "</think>" ws
object ::= "{" ws pair (ws "," ws pair)* ws "}"
pair ::= key ws ":" ws string
key ::= '''+keyrule+r'''
string ::= "\"" char* "\""
char ::= [^"\\\x7F\x00-\x1F] | "\\" (["\\/bfnrt] | "u" [0-9a-fA-F]{4})
ws ::= [ \t\n\r]*
'''

def infer(prompt,folder,prefix='',schema=None):
 prompt+='\nR22_OUTPUT_JSON:'
 (folder/(prefix+'prompt.txt')).write_text(prompt,encoding='utf8')
 command=[str(R/'runtime/llama-cli.exe'),'-m',str(old.MODEL),'-p',prompt,'-n','2048','-c','4096',
          '--temp','0','--seed','42','-ngl','all','--fit','off','--device','Vulkan1',
          '--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--perf']
 if schema is not None:
  schema_path=folder/(prefix+'schema.json');old.write(schema_path,schema)
  grammar_path=folder/(prefix+'output.gbnf');grammar_path.write_text(json_grammar(schema['properties']),encoding='utf8')
  command+=['--grammar-file',str(grammar_path),'--skip-chat-parsing']
 start=time.perf_counter()
 result=subprocess.run(command,capture_output=True,timeout=180,creationflags=old.FLAGS)
 raw=result.stdout.decode('utf8',errors='replace')
 (folder/(prefix+'raw.txt')).write_text(raw,encoding='utf8')
 (folder/(prefix+'runtime.log')).write_bytes(result.stderr)
 if 'Failed to initialize samplers' in raw+result.stderr.decode('utf8',errors='replace'):
  raise RuntimeError('Inference backend sampler initialization failed; stopping batch, not a model repair failure')
 if result.returncode:raise ValueError('Model process failed: '+str(result.returncode))
 answer=old.extract(raw,prompt);(folder/(prefix+'answer.txt')).write_text(answer,encoding='utf8')
 return answer,round(time.perf_counter()-start,3)

def prepare(a):
 run=old.local(pathlib.Path(a.run));run.mkdir(parents=True,exist_ok=True)
 previous=old.read(run/('attempt'+str(a.attempt-1))/'result.json') if a.attempt else None
 if a.attempt not in (0,1):raise ValueError('At most one feedback retry in round23')
 if previous and any(r['status'] in ('pending_review','unity_not_run') for r in previous['cases'].values()):raise ValueError('Previous attempt not checked')
 out=run/('attempt'+str(a.attempt))
 if out.exists():raise ValueError('Refusing to overwrite attempt')
 out.mkdir()
 config=run/'config.json'
 if not config.exists():
  with old.MODEL.open('rb') as f:digest=hashlib.file_digest(f,'sha256').hexdigest()
  if digest!=old.MODEL_SHA:raise ValueError('Model checksum changed')
  old.write(config,dict(mode=a.mode,model_sha256=digest,policy=old.POLICY if a.mode=='full' else POLICY,max_retries=1,seed=42,temp=0,context=4096,max_tokens=2048))
 elif old.read(config)['mode']!=a.mode:raise ValueError('Mode changed')
 report=dict(mode=a.mode,attempt=a.attempt,cases={})
 for c in old.cases():
  name=c['id']
  if a.mode in ('ko','translated') and name not in LANGUAGE_CASES:continue
  prev=previous['cases'][name] if previous else None
  if prev and prev['status']=='pass':report['cases'][name]=dict(prev,carried=True);continue
  sub=out/name;sub.mkdir();initial=old.task_files(c);files=prev.get('files',initial) if prev else initial
  start=time.perf_counter();calls=0;translation_seconds=0;inference_seconds=0;answer='';analysis=None
  if a.mode in ('golden','initial'):
   row=old.compile_files(c,c['reference'] if a.mode=='golden' else initial,sub)
  else:
   try:
    analysis=analyze(files,sub)
    req=c['request_ko'] if a.mode in ('ko','translated') else c['request']
    if a.mode=='translated':
     calls+=1
     translation,translation_seconds=infer('Translate the following Korean software requirement into English. Preserve ALL constraints, numbers, API identifiers and negations. Do not solve it or generate code. Return ONLY JSON with one string key "english".\nKorean requirement:\n'+req,sub,'translation_',dict(type='object',properties={'english':{'type':'string'}},required=['english'],additionalProperties=False))
     parsed=strict_json(translation)
     if not isinstance(parsed,dict) or set(parsed)!={'english'} or not isinstance(parsed['english'],str):raise ValueError('Invalid translation object')
     req=parsed['english']
    diagnostic=prev['diagnostic'] if prev else ''
    if a.mode=='full':
     prompt=old.POLICY+'\nRequirements: '+req+'\nCurrent compiler diagnostics:\n'+json.dumps(analysis['diagnostics'])+'\nFiles:\n'+json.dumps(files,ensure_ascii=False)
    else:
     visible=[{k:t[k] for k in ['id','file','kind','owner','line','original']} for t in analysis['targets']]
     prompt=POLICY+'\nRequirements: '+req+'\nDeclarations and cross-file relationships:\n'+json.dumps({k:analysis[k] for k in ['declarations','edges','diagnostics']},ensure_ascii=False)+'\nEditable targets (original body shown):\n'+json.dumps(visible,ensure_ascii=False)
    if prev:prompt+='\nActual failed check from the previous candidate:\n'+diagnostic[:2500]+'\nFix the current candidate, preserving correct behavior.'
    schema=None if a.mode=='full' else dict(type='object',properties={t['id']:{'type':'string'} for t in analysis['targets']},additionalProperties=False)
    calls+=1
    answer,inference_seconds=infer(prompt,sub,schema=schema)
    if a.mode=='full':candidate=old.parse_answer(answer,files)
    else:candidate=apply_edits(files,analysis,answer,sub)
    row=old.compile_files(c,candidate,sub)
    row['changed_files']=[n for n in files if files[n]!=candidate[n]]
    row['source_changed']=candidate!=files
   except ValueError as e:
    row=dict(status='format_fail',diagnostic=str(e),files=files,answer=answer)
   except subprocess.TimeoutExpired:
    row=dict(status='timeout',diagnostic='Tool/model timeout; inspect logs',files=files,answer=answer)
   row.update(answer=answer,calls=calls,inference_seconds=inference_seconds,translation_seconds=translation_seconds,
              response_chars=len(answer),same_source=row.get('files')==files)
  row['wall_seconds']=round(time.perf_counter()-start,3);report['cases'][name]=row
  old.write(out/'result.json',report)
  print(name,row['status'],row['wall_seconds'],flush=True)
 old.write(out/'result.json',report);print('REVIEW_REQUIRED',out,flush=True)

def main():
 p=argparse.ArgumentParser();s=p.add_subparsers(dest='action',required=True)
 q=s.add_parser('prepare');q.add_argument('--run',required=True);q.add_argument('--attempt',type=int,default=0);q.add_argument('--mode',choices=['full','patch','ko','translated','golden','initial'],required=True)
 q=s.add_parser('check');q.add_argument('--folder',required=True);q.add_argument('--reviewed',action='store_true')
 a=p.parse_args();(prepare if a.action=='prepare' else old.check)(a)

if __name__=='__main__':main()
