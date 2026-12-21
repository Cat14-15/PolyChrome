import argparse,hashlib,importlib.util,json,pathlib,subprocess,time,threading,re
from types import SimpleNamespace
import sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent.parent/'round25'))
import experience
import clm
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
s=importlib.util.spec_from_file_location('r23',R/'experiments/round23/run.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);old=m.old;old.HERE=H
s2=importlib.util.spec_from_file_location('r24',R/'experiments/round24/run_v2.py');r24=importlib.util.module_from_spec(s2);s2.loader.exec_module(r24);old.HERE=H

def gpu_monitor(stop,stats):
 samples=[]
 while not stop.is_set():
  try:
   r=subprocess.run(['nvidia-smi','--query-gpu=memory.used','--format=csv,noheader,nounits'],capture_output=True,text=True,timeout=4,creationflags=old.FLAGS)
   if r.returncode==0:samples.append(int(r.stdout.splitlines()[0].strip()))
  except (ValueError,IndexError,subprocess.SubprocessError,OSError):pass
  stop.wait(.5)
 if samples:stats['gpu_total_sampled_peak_mib']=max(samples);stats['gpu_samples']=len(samples)

def infer(prompt,folder,keys):
 prompt += "\nR22_OUTPUT_JSON:"
 (folder/'prompt.txt').write_text(prompt,encoding='utf8')
 grammar=folder/'output.gbnf';grammar.write_text(m.json_grammar(keys),encoding='utf8')
 cmd=[str(R/'runtime/llama-cli.exe'),'-m',str(old.MODEL),'-p',prompt,'-n','2048','-c','4096','--temp','0','--seed','42','-ngl','all','--fit','off','--device','Vulkan1','--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--perf','--grammar-file',str(grammar),'--skip-chat-parsing']
 start=time.perf_counter();proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=old.FLAGS);stop=threading.Event();stats={};thread=threading.Thread(target=r24.monitor,args=(proc.pid,stop,stats));thread.start();gpu=threading.Thread(target=gpu_monitor,args=(stop,stats));gpu.start()
 try:
  try:out,err=proc.communicate(timeout=180)
  except subprocess.TimeoutExpired:
   proc.kill();proc.communicate();raise
 finally:stop.set();thread.join();gpu.join()
 raw=out.decode('utf8',errors='replace');(folder/'raw.txt').write_text(raw,encoding='utf8');(folder/'runtime.log').write_bytes(err)
 if proc.returncode:raise ValueError('model process failed: '+str(proc.returncode))
 answer=old.extract(raw,prompt);(folder/'answer.txt').write_text(answer,encoding='utf8');stats['inference_seconds']=round(time.perf_counter()-start,3)
 return answer,stats

def prepare(mode,attempt,only=None):
 out=H/'runs'/mode/('attempt'+str(attempt));out.mkdir(parents=True,exist_ok=True)
 prev=old.read(out.parent/'attempt0/result.json') if attempt else None
 if prev and any(v['status'] in ('pending_review','unity_not_run') for v in prev['cases'].values()):raise ValueError('check first attempt before retry')
 report=old.read(out/'result.json') if (out/'result.json').exists() else {'mode':mode,'attempt':attempt,'cases':{}}
 for c in old.cases():
  name=c['id']
  if only and name!=only:continue
  if name in report['cases']:continue
  prior=prev['cases'][name] if prev else None
  if prior and prior['status']=='pass' and prior.get('scope_ok',False):
   report['cases'][name]=dict(prior,carried=True);old.write(out/'result.json',report);continue
  sub=out/name;sub.mkdir();files=dict(prior.get('files',c['initial']) if prior else c['initial']);start=time.perf_counter();stats={};retrieved=[]
  try:
   if mode in ('golden','initial'):
    row=old.compile_files(c,c['reference'] if mode=='golden' else files,sub)
   else:
    analysis=m.analyze(files,sub/'analysis');diagnostic=prior['diagnostic'] if prior else ''
    diagnostic=re.sub(r'experiments[\\/]round30[\\/]runs[\\/](?:intact|sliding|clm)[\\/]attempt[01][\\/][^\\/]+[\\/]','',diagnostic)
    if prior and prior['status']=='pass' and not prior.get('scope_ok',False):diagnostic='Candidate modified code outside the allowed function bodies or changed public API. Restore the original source outside the requested methods.'
    restore_start=time.perf_counter();source=clm.restore(H/'memory'/name) if mode=='clm' else None;restore_seconds=time.perf_counter()-restore_start
    if source and (source['request']!=c['request'] or source['allowed']!=c['allowed'] or source['files']!=c['initial'] or source['engine_version']!='6000.5.0f1'):raise ValueError('restored state differs from task fixture')
    req=source['request'] if source else ('Continue the earlier repair, preserving the original requirements.' if mode=='sliding' else c['request'])
    prompt=old.POLICY+'\nRequirements: '+req+'\nCurrent compiler diagnostics:\n'+json.dumps(analysis['diagnostics'])+'\nFiles:\n'+json.dumps(files,ensure_ascii=False)
    prompt+='\nEdit ONLY bodies of these explicitly allowed methods or constructors: '+json.dumps(c['allowed'])+'. Preserve all other source syntax, including existing public APIs, accessors, fields, and using directives.\nOriginal files for scope preservation:\n'+json.dumps(c['initial'],ensure_ascii=False)
    if prior:prompt+='\nActual previous failure:\n'+diagnostic[:2500]+'\nFix this candidate while preserving correct behavior.'
    preflight_start=time.perf_counter();input_tokens=clm.token_count(prompt+'\nR22_OUTPUT_JSON:',R/'runtime/llama-tokenize.exe',old.MODEL);decision=clm.budget(input_tokens,2048,4096,256);decision.update(token_count_seconds=round(time.perf_counter()-preflight_start,3),restore_seconds=round(restore_seconds,5),source_ref='memory/'+name+'/source.json' if source else None,actual_chat_overhead_unverified=True)
    old.write(sub/'preflight.json',decision)
    if decision['rollover_required']:raise ValueError('prompt exceeds reserved text budget; no inference')
    # Exactly the same grammar/output budget for both arms.
    schema=dict(type='object',properties={n:{'type':'string'} for n in files},additionalProperties=False)
    # The existing infer function uses fixed full-file JSON grammar and Qwen template.
    answer,stats=infer(prompt,sub,list(files));stats['restore_seconds']=restore_seconds;stats['input_text_tokens']=input_tokens;candidate=old.parse_answer(answer,files)
    row=old.compile_files(c,candidate,sub);row['response_chars']=len(answer)
    scope_input=sub/'scope_input.json';old.write(scope_input,{'original':c['initial'],'candidate':candidate,'allowed':c['allowed']})
    result=subprocess.run(['dotnet',str(H/'scope/bin/Debug/net9.0/Scope.dll'),str(scope_input)],capture_output=True,timeout=30,creationflags=old.FLAGS)
    if result.returncode:raise ValueError('scope validation failed: '+result.stderr.decode('utf8',errors='replace')[:400])
    scope=json.loads(result.stdout.decode('utf8'));old.write(sub/'scope_result.json',scope);row['scope_ok']=all(x['scope'] for x in scope.values());row['api_ok']=all(x['api'] for x in scope.values())
  except (ValueError,subprocess.TimeoutExpired) as e:row={'status':'format_fail','diagnostic':str(e),'files':files}
  row.update(metrics=stats,retrieved_ids=[x['id'] for x in retrieved],wall_seconds=round(time.perf_counter()-start,3));report['cases'][name]=row;old.write(out/'result.json',report);print(mode,attempt,name,row['status'],flush=True)

def main():
 p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','check']);p.add_argument('--mode',required=True,choices=['golden','initial','intact','sliding','clm']);p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args()
 if a.action=='prepare':prepare(a.mode,a.attempt)
 else:old.check(SimpleNamespace(folder=str(H/'runs'/a.mode/('attempt'+str(a.attempt))),reviewed=True))
if __name__=='__main__':main()
