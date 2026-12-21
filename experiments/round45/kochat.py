# 한국어·지시 따르기 문답 6개. python kochat.py <base> <out.json>
import json,sys,urllib.request,time
Q=["조선 시대 세종대왕의 업적 세 가지를 각각 한 문장으로 설명해 줘.","'눈치가 빠르다'는 말의 뜻을 설명하고 자연스러운 예문 두 개를 써 줘.","친구에게 약속 시간을 30분 늦추자고 부탁하는 카톡 메시지를 반말로 짧게 써 줘.","Unity에서 Rigidbody를 움직일 때 Update 대신 FixedUpdate를 쓰는 이유를 초보자에게 한국어로 설명해 줘.","사과 3개와 배 2개가 8,100원이고, 사과 1개와 배 2개가 5,100원이다. 사과와 배의 가격은 각각 얼마야?","다음 문장을 높임말로 바꿔 줘: 할머니가 밥을 먹고 방에서 잔다."]
R=[]
for q in Q:
    t=time.time(); r=json.load(urllib.request.urlopen(urllib.request.Request(sys.argv[1]+'/v1/chat/completions',json.dumps({'messages':[{'role':'user','content':q}],'max_tokens':1100,'temperature':0.6,'seed':1}).encode(),{'Content-Type':'application/json'}),timeout=1800)); m=r['choices'][0]; R.append({'q':q,'a':m['message']['content'],'fin':m['finish_reason'],'tps':r['timings']['predicted_per_second'],'s':time.time()-t}); print('##',q,'|',m['finish_reason'],round(R[-1]['tps'],1),'tok/s\n',m['message']['content'],'\n',flush=True)
    json.dump(R,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False,indent=1)
