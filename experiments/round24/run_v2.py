import argparse, ctypes, ctypes.wintypes as w, importlib.util, json, pathlib, subprocess, threading, time, re
H=pathlib.Path(__file__).resolve().parent; R=H.parents[1]
s=importlib.util.spec_from_file_location('r23',R/'experiments/round23/run.py'); m=importlib.util.module_from_spec(s); s.loader.exec_module(m)
m.old.HERE=H; old=m.old
# No hidden answer or tests are used in target selection.
def targets(data, req):
 bodies=[t for t in data['targets'] if t['kind']=='body']
 selected=[]
 for t in bodies:
  owner=t['owner'].split('(')[0]; cls, name=owner.rsplit('.',1)
  # Name mention, including constructors named as the class.
  if re.search(r'\b'+re.escape(name)+r'\b',req): selected.append(t)
 for d in data['diagnostics']:
  t=next((t for t in bodies if t['id']==d.get('target')),None)
  if t and t not in selected:selected.append(t)
 if not selected and len(bodies)==1:selected=bodies
 return selected

def monitor(pid, stop, stats):
 # Working set of the inference process; GPU total includes other processes.
 class PMC(ctypes.Structure):
  _fields_=[('cb',w.DWORD),('PageFaultCount',w.DWORD),('PeakWorkingSetSize',ctypes.c_size_t),('WorkingSetSize',ctypes.c_size_t),('QuotaPeakPagedPoolUsage',ctypes.c_size_t),('QuotaPagedPoolUsage',ctypes.c_size_t),('QuotaPeakNonPagedPoolUsage',ctypes.c_size_t),('QuotaNonPagedPoolUsage',ctypes.c_size_t),('PagefileUsage',ctypes.c_size_t),('PeakPagefileUsage',ctypes.c_size_t)]
 kernel=ctypes.WinDLL('kernel32',use_last_error=True); kernel.OpenProcess.restype=w.HANDLE
 handle=kernel.OpenProcess(0x1000|0x0010,False,pid); ps=ctypes.WinDLL('psapi'); p=PMC();p.cb=ctypes.sizeof(p)
 while not stop.is_set():
  if handle and ps.GetProcessMemoryInfo(handle,ctypes.byref(p),p.cb):stats['peak_process_working_set_mb']=max(stats.get('peak_process_working_set_mb',0),round(p.PeakWorkingSetSize/1048576,1))
  stop.wait(.2)
 if handle:kernel.CloseHandle(handle)

def infer(prompt, folder):
 folder.mkdir(parents=True,exist_ok=True); prompt+='\nR22_OUTPUT_JSON:'; (folder/'prompt.txt').write_text(prompt,encoding='utf8')
 (folder/'output.gbnf').write_text(m.json_grammar(['body']),encoding='utf8')
 cmd=[str(R/'runtime/llama-cli.exe'),'-m',str(old.MODEL),'-p',prompt,'-n','2048','-c','4096','--temp','0','--seed','42','-ngl','all','--fit','off','--device','Vulkan1','--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--perf','--grammar-file',str(folder/'output.gbnf'),'--skip-chat-parsing']
 start=time.perf_counter(); proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=old.FLAGS); stop=threading.Event(); stats={}; t=threading.Thread(target=monitor,args=(proc.pid,stop,stats));t.start()
 try: out,err=proc.communicate(timeout=180)
 finally:stop.set();t.join()
 raw=out.decode('utf8',errors='replace'); (folder/'raw.txt').write_text(raw,encoding='utf8');(folder/'runtime.log').write_bytes(err)
 if proc.returncode:raise ValueError('model process failure '+str(proc.returncode))
 answer=old.extract(raw,prompt);(folder/'answer.txt').write_text(answer,encoding='utf8'); stats['seconds']=round(time.perf_counter()-start,3)
 # Runtime --perf logs may supply token counts; keep the log even when absent.
 (folder/'metrics.json').write_text(json.dumps(stats),encoding='utf8')
 data=m.strict_json(answer)
 if set(data)!={'body'} or not isinstance(data['body'],str):raise ValueError('expected one body string')
 return data['body'],stats

def prepare(mode, attempt):
 run=H/'runs'/mode; out=run/('attempt'+str(attempt));out.mkdir(parents=True,exist_ok=False)
 previous=old.read(run/'attempt0/result.json') if attempt else None
 if previous and any(x['status'] in ('pending_review','unity_not_run') for x in previous['cases'].values()):raise ValueError('previous Unity check incomplete')
 cases=old.cases(); report={'mode':mode,'attempt':attempt,'cases':{}}
 for c in cases:
  name=c['id']
  if mode in ('ko','translated','routed','router') and name not in m.LANGUAGE_CASES:continue
  prev=previous['cases'][name] if previous else None
  if prev and prev['status']=='pass':
   report['cases'][name]=dict(prev,carried=True);old.write(out/'result.json',report);continue
  sub=out/name;sub.mkdir(); initial=c['initial'];files=dict(prev.get('files',initial) if prev else initial);req=c.get('request_ko',c['request']) if mode in ('ko','translated','routed','router') else c['request']; metrics=[]; translation=None; chosen=[]; route=None; routing_seconds=0
  start=time.perf_counter()
  try:
   if mode in ('translated','routed'):
    # Fixed rule routes software tasks to pivot; this is an explicit, measured rule baseline, not a trained classifier.
    trans,tm=m.infer('Translate the following Korean software requirement into English. Preserve ALL constraints, numbers, API identifiers and negations. Do not solve it or generate code. Return ONLY JSON with one string key "english".\nKorean requirement:\n'+req,sub,'translation_',dict(type='object',properties={'english':{'type':'string'}},required=['english'],additionalProperties=False));translation=m.strict_json(trans)['english'];req=req+'\nEnglish translation (original above is authoritative): '+translation
   if mode=='router':
    raw,routing_seconds=m.infer('Classify this Korean request. Choose direct or pivot. Use pivot only when English translation would materially help solving it. Return JSON with string keys route (direct or pivot) and english (translation for pivot, empty for direct). Preserve every numerical and logical condition, code and identifiers. Do not solve the task.\nRequest:\n'+req,sub,'routing_',dict(type='object',properties={'route':{'type':'string'},'english':{'type':'string'}},additionalProperties=False))
    choice=m.strict_json(raw)
    if set(choice)!={'route','english'} or choice['route'] not in ('direct','pivot') or not isinstance(choice['english'],str):raise ValueError('invalid route object')
    route=choice['route'];translation=choice['english'] if route=='pivot' else None
    if route=='pivot':
     if not translation:raise ValueError('empty pivot translation')
     req+='\nEnglish translation (original above is authoritative): '+translation
   analysis=m.analyze(files,sub/'initial_analysis'); selected=targets(analysis,c['request']); chosen=[(t['file'],t['owner']) for t in selected];old.write(sub/'selection.json',{'selected':chosen,'reason':'exact method/class name in requirement or diagnostic target; sole body fallback','diagnostics':analysis['diagnostics']})
   if not selected:raise ValueError('no unambiguous target selected')
   for i,(filename,owner) in enumerate(chosen):
    a=m.analyze(files,sub/('step'+str(i)));t=next((x for x in a['targets'] if x['kind']=='body' and x['file']==filename and x['owner']==owner),None)
    if not t:raise ValueError('selected body disappeared')
    prompt='Fix ONLY the specified method body. Return only JSON {"body":"C# statements"}. Do not include outer braces or method signature. Do not add fields or helpers. Preserve existing API and all requirements. Other methods and declarations are read-only. Use existing state; preserve negative, zero and null conditions.\nRequirement:\n'+req+'\nTarget: '+owner+' in '+filename+'\nOriginal files (read-only reference):\n'+json.dumps(initial,ensure_ascii=False)+'\nCurrent files (read-only context):\n'+json.dumps(files,ensure_ascii=False)
    if prev:prompt+='\nPrevious actual failure: '+prev.get('diagnostic','')[:1800]
    body,stat=infer(prompt,sub/('step'+str(i)));metrics.append(stat)
    try: files=m.apply_edits(files,a,json.dumps({t['id']:body}),sub/('step'+str(i)))
    except ValueError as e:
     if str(e)!='No source change; repeated candidate rejected': raise
     (sub/('step'+str(i))/'unchanged.txt').write_text('Valid unchanged method: skipped',encoding='utf8')
   row=old.compile_files(c,files,sub)
  except (ValueError,subprocess.TimeoutExpired) as e:row={'status':'format_fail','diagnostic':str(e),'files':files}
  row.update(selected=locals().get('chosen',[]),metrics=metrics,translation=translation,route=route,routing_seconds=routing_seconds,wall_seconds=round(time.perf_counter()-start,3));report['cases'][name]=row;old.write(out/'result.json',report);print(mode,attempt,name,row['status'],flush=True)

def main():
 p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','check']);p.add_argument('--mode',default='fixed');p.add_argument('--attempt',type=int,default=0);a=p.parse_args()
 if a.action=='prepare':prepare(a.mode,a.attempt)
 else:
  from types import SimpleNamespace
  old.check(SimpleNamespace(folder=str(H/'runs'/a.mode/('attempt'+str(a.attempt))),reviewed=True))
if __name__=='__main__':main()

