import json,pathlib,socket,subprocess,time,urllib.request,urllib.error
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];exe=R/'runtime/llama-server.exe';model=R/'models/Qwen3.5-9B-UD-IQ2_M.gguf'
s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close();base='http://127.0.0.1:'+str(port);flags=getattr(subprocess,'CREATE_NO_WINDOW',0);start=time.perf_counter();log=H/'perf_server.log'
small='<|im_start|>user\nReply OK.\n<|im_end|>\n<|im_start|>assistant\n<think>\n</think>\n';long=(R/'experiments/round32/runs/baseline/attempt0/shift_key/edit/prompt.txt').read_text(encoding='utf8');outputs=[]
with log.open('wb') as f:
 proc=subprocess.Popen([str(exe),'-m',str(model),'--host','127.0.0.1','--port',str(port),'-c','4096','-ngl','all','--fit','off','--device','Vulkan1','--parallel','1'],stdout=f,stderr=subprocess.STDOUT,creationflags=flags)
 try:
  for i in range(120):
   if proc.poll() is not None:raise RuntimeError('server exited')
   try:
    with urllib.request.urlopen(base+'/health',timeout=2) as x:
     if x.status==200:break
   except (urllib.error.URLError,TimeoutError):pass
   time.sleep(.5)
  else:raise TimeoutError('server not ready')
  ready=round(time.perf_counter()-start,3)
  for label,prompt in [('first_short',small),('repeat_short',small),('first_long',long),('repeat_long',long)]:
   body=json.dumps({'prompt':prompt,'n_predict':16,'temperature':0,'seed':42,'stream':False,'cache_prompt':False}).encode('utf8');q=urllib.request.Request(base+'/completion',data=body,headers={'Content-Type':'application/json'},method='POST');t=time.perf_counter()
   with urllib.request.urlopen(q,timeout=180) as res:data=json.load(res)
   outputs.append({'label':label,'wall_seconds':round(time.perf_counter()-t,3),'timings':data.get('timings'),'tokens_evaluated':data.get('tokens_evaluated'),'tokens_predicted':data.get('tokens_predicted'),'cache_prompt_requested':False})
  result={'ready_seconds':ready,'device':'Vulkan1','context':4096,'requests':outputs,'note':'one local-server sequence; cache disabled; raw completion, not chat wrapper; model load timing includes process and initialization'};(H/'perf_probe.json').write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result),flush=True)
 finally:
  proc.terminate()
  try:proc.wait(timeout=15)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
