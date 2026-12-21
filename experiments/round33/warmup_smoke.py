import json,pathlib,time
from resident_client import ResidentModel
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];s=ResidentModel(R,H/('warmup_'+str(time.time_ns())+'.log'));out={}
try:
 out['startup_seconds']=s.start();out['warmup']=s.warmup();out['first_user_request']=s.chat([{'role':'user','content':'Return only the word YES.'}],max_tokens=16);out['same_process']=s.proc is not None and s.proc.poll() is None
finally:s.stop()
out['shutdown_confirmed']=s.proc is None;out['note']='Optional warmup measured separately and counts toward total waiting; no model swap.';(H/'warmup_smoke.json').write_text(json.dumps(out,indent=2),encoding='utf8');print(json.dumps(out),flush=True)
