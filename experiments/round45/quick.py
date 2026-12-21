import json,urllib.request,sys,time
t=[x for x in json.load(open('hardset/tasks.json',encoding='utf-8')) if x['id']==sys.argv[1]] if len(sys.argv)>1 else None
b={'messages':[{'role':'user','content':t[0].get('prompt')}],'max_tokens':int(sys.argv[2]),'temperature':0.7,'top_p':.95,'seed':1,'reasoning_effort':'low'}
r=json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/v1/chat/completions',json.dumps(b).encode(),{'Content-Type':'application/json'}),timeout=900)); m=r['choices'][0]['message']; print((m.get('reasoning_content') or '')[-700:]); print('---'); print((m.get('content') or '')[:1500]); print({k:round(v,2) for k,v in r['timings'].items()})
