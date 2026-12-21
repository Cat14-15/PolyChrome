"""빈 답 비율: 답이 20자 나오면 바로 끊어서 빠르게 잼. python blank38.py <이름> '<추가 JSON>'"""
import json,sys,time,urllib.request
X=json.loads(sys.argv[2]) if len(sys.argv)>2 else {}
Q=["Unity에서 Rigidbody를 움직일 때 Update 대신 FixedUpdate를 쓰는 이유를 초보자에게 한국어로 설명해 줘.","파이썬 리스트와 튜플의 차이를 초보자에게 설명해 줘.","Unity에서 점프가 두 번 되는 버그를 고치는 방법을 알려 줘.","비 오는 날 실내에서 할 만한 일 세 가지만 추천해 줘."]
bad=[];t0=time.time();n=0
for s in (1,2,3):
    for q in Q:
        b={'messages':[{'role':'user','content':q}],'max_tokens':700,'temperature':.6,'seed':s,'stream':True,**X}; c='';th='';n+=1
        r=urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/v1/chat/completions',json.dumps(b).encode(),{'Content-Type':'application/json'}),timeout=300)
        for line in r:
            if not line.startswith(b'data: {'): continue
            ch=json.loads(line[6:])['choices']
            if not ch: continue
            d=ch[0]['delta']; c+=d.get('content') or ''; th+=d.get('reasoning_content') or ''
            if len(c.strip())>=20: break
        r.close()
        if len(c.strip())<20: bad.append((s,q[:12],c,th[-120:]))
print(sys.argv[1],'blank',len(bad),'/',n,round(time.time()-t0),'s',bad,flush=True)
