import json,urllib.request,sys
sys.stdout.reconfigure(encoding='utf-8')
q="Unity에서 Rigidbody를 움직일 때 Update 대신 FixedUpdate를 쓰는 이유를 초보자에게 한국어로 설명해 줘."
for seed,temp in ((1,.6),(2,.6),(3,0)):
    r=json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/v1/chat/completions',json.dumps({'messages':[{'role':'user','content':q}],'max_tokens':900,'temperature':temp,'seed':seed}).encode(),{'Content-Type':'application/json'}),timeout=900))
    c=r['choices'][0]; m=c['message']; print('SEED',seed,temp,c['finish_reason'],r['usage']['completion_tokens'],'| THINK',repr((m.get('reasoning_content') or '')[-500:]),'| ANS',repr(m['content'][:500]),flush=True)
