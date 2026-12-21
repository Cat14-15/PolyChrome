"""Single local llama-server lifecycle. No automatic swapping, tools, or remote calls."""
import json,pathlib,socket,subprocess,time,urllib.error,urllib.request,secrets

class LocalModelError(RuntimeError): pass

class ResidentModel:
 def __init__(self,workspace,log_path,context=4096):
  self.root=pathlib.Path(workspace).resolve();self.exe=self.root/'runtime/llama-server.exe';self.model=self.root/'models/Qwen3.5-9B-UD-IQ2_M.gguf';self.log_path=pathlib.Path(log_path).resolve();self.context=context;self.proc=None;self.log=None;self.base=None;self._api_key=None
  if not self.exe.is_file() or not self.model.is_file():raise LocalModelError('local runtime or model missing')
  if type(context) is not int or context<512:raise LocalModelError('invalid context')
  if not self.log_path.is_relative_to(self.root):raise LocalModelError('log must stay within workspace')
 def start(self):
  if self.proc is not None:raise LocalModelError('server already started')
  sock=socket.socket();sock.bind(('127.0.0.1',0));port=sock.getsockname()[1];sock.close();self.base='http://127.0.0.1:'+str(port);self._api_key=secrets.token_urlsafe(32);self.log_path.parent.mkdir(parents=True,exist_ok=True);self.log=self.log_path.open('xb');start=time.perf_counter()
  try:
   self.proc=subprocess.Popen([str(self.exe),'-m',str(self.model),'--host','127.0.0.1','--port',str(port),'-c',str(self.context),'-ngl','all','--fit','off','--device','Vulkan1','--parallel','1','--reasoning-budget','0','--api-key',self._api_key,'--cors-origins','http://127.0.0.1'],stdout=self.log,stderr=subprocess.STDOUT,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
   for i in range(120):
    if self.proc.poll() is not None:raise LocalModelError('local server exited during startup')
    try:
     with urllib.request.urlopen(urllib.request.Request(self.base+'/health',headers={'Authorization':'Bearer '+self._api_key}),timeout=2) as res:
      if res.status==200:return round(time.perf_counter()-start,3)
    except (urllib.error.URLError,TimeoutError):pass
    time.sleep(.5)
   raise LocalModelError('local server did not become ready')
  except BaseException:
   self.stop();raise
 def chat(self,messages,max_tokens=32):
  if self.proc is None or self.proc.poll() is not None:raise LocalModelError('server is not running')
  if not isinstance(messages,list) or not messages or any(not isinstance(m,dict) or m.get('role') not in ('system','user','assistant') or not isinstance(m.get('content'),str) for m in messages):raise LocalModelError('invalid messages')
  if type(max_tokens) is not int or not 1<=max_tokens<=512:raise LocalModelError('invalid output limit')
  data=json.dumps({'model':'local','messages':messages,'max_tokens':max_tokens,'temperature':0,'stream':False}).encode('utf8');req=urllib.request.Request(self.base+'/v1/chat/completions',data=data,headers={'Content-Type':'application/json','Authorization':'Bearer '+self._api_key},method='POST');start=time.perf_counter()
  try:
   with urllib.request.urlopen(req,timeout=120) as res:response=json.load(res)
   usage=response['usage'];text=response['choices'][0]['message']['content']
   if not all(type(usage.get(k)) is int for k in ('prompt_tokens','completion_tokens','total_tokens')):raise LocalModelError('usage unavailable')
   return {'content':text,'usage':usage,'seconds':round(time.perf_counter()-start,3)}
  except (urllib.error.URLError,TimeoutError,KeyError,IndexError,ValueError) as e:raise LocalModelError('local inference failed') from e
 def warmup(self):
  # Optional isolated request; its time is still part of startup latency.
  return self.chat([{'role':'user','content':'Return only the word OK.'}],max_tokens=4)
 def stop(self):
  if self.proc is not None:
   self.proc.terminate()
   try:self.proc.wait(timeout=15)
   except subprocess.TimeoutExpired:self.proc.kill();self.proc.wait()
   self.proc=None
  if self.log:self.log.close();self.log=None
  self._api_key=None
 def __enter__(self):self.start();return self
 def __exit__(self,*args):self.stop()
