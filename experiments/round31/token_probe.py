import json,pathlib,socket,subprocess,time,urllib.request,urllib.error
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];exe=R/'runtime/llama-server.exe';model=R/'models/Qwen3.5-9B-UD-IQ2_M.gguf'
s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close();base='http://127.0.0.1:'+str(port);log=H/'server_probe.log'
flags=getattr(subprocess,'CREATE_NO_WINDOW',0);start=time.perf_counter()
with log.open('wb') as f:
 proc=subprocess.Popen([str(exe),'-m',str(model),'--host','127.0.0.1','--port',str(port),'-c','4096','-ngl','all','--fit','off','--device','Vulkan1','--parallel','1','--reasoning-budget','0'],stdout=f,stderr=subprocess.STDOUT,creationflags=flags)
 try:
  for i in range(80):
   if proc.poll() is not None:raise RuntimeError('local server exited during initialization')
   try:
    with urllib.request.urlopen(base+'/health',timeout=2) as r:
     if r.status==200:break
   except (urllib.error.URLError,TimeoutError):pass
   time.sleep(.5)
  else:raise TimeoutError('local server not ready')
  ready=round(time.perf_counter()-start,3);messages=[{'role':'user','content':'Return only the word OK.'}];outputs=[]
  for text in (None,'Return only the word YES.'):
   if text:messages.append({'role':'user','content':text})
   body=json.dumps({'model':'local','messages':messages,'max_tokens':16,'temperature':0,'stream':False}).encode('utf8');req=urllib.request.Request(base+'/v1/chat/completions',data=body,headers={'Content-Type':'application/json'},method='POST');t=time.perf_counter()
   with urllib.request.urlopen(req,timeout=60) as resp:data=json.load(resp)
   usage=data.get('usage');content=data['choices'][0]['message'].get('content','')
   if not isinstance(usage,dict) or not all(isinstance(usage.get(k),int) for k in ('prompt_tokens','completion_tokens','total_tokens')):raise ValueError('runtime usage missing')
   outputs.append({'messages_count':len(messages),'usage':usage,'seconds':round(time.perf_counter()-t,3),'response':content});messages.append({'role':'assistant','content':content})
  result={'local_only':True,'context_limit_configured':4096,'ready_seconds':ready,'requests':outputs,'scope':'runtime-reported usage after each request; no runtime overflow or actual continuous session demonstrated'}
  (H/'token_probe.json').write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result),flush=True)
 finally:
  proc.terminate()
  try:proc.wait(timeout=10)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
