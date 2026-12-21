import json,pathlib,time,urllib.request,urllib.error
from resident_client import ResidentModel
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];server=ResidentModel(R,H/('resident_smoke_'+str(time.time_ns())+'.log'));result={}
try:
 result['startup_seconds']=server.start();result['requests']=[]
 try:
  urllib.request.urlopen(server.base+'/v1/models',timeout=5);result['unauthenticated_rejected']=False
 except urllib.error.HTTPError as e:result['unauthenticated_rejected']=e.code==401
 for q in ('Return only the word OK.','Return only the word YES.'):
  x=server.chat([{'role':'user','content':q}],max_tokens=16);result['requests'].append(x)
 result['same_process']=server.proc is not None and server.proc.poll() is None
finally:server.stop()
result['shutdown_confirmed']=server.proc is None;(H/'resident_smoke.json').write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result),flush=True)
