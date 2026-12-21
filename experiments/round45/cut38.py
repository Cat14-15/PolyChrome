import json,urllib.request,re
src=open('../../app/main.js',encoding='utf-8').read(); G=re.search(r'CLEAN_GRAMMAR = String\.raw`(.*?)`',src,re.S).group(1)
SYS=json.load(open('sys_amber.json',encoding='utf-8')); Q=["세종대왕 업적 세 가지를 짧게 알려 줘","비 오는 날 할 만한 일 세 가지 추천해 줘","안녕! 오늘 좀 피곤하네"]
OFF={'chat_template_kwargs':{'enable_thinking':False,'reasoning_effort':'off'}}; LOW={'chat_template_kwargs':{'enable_thinking':True,'reasoning_effort':'low'}}
def run(name,sysm,ex):
    for q in Q:
        m=([{'role':'system','content':sysm}] if sysm else [])+[{'role':'user','content':q}]
        r=json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/v1/chat/completions',json.dumps({'messages':m,'temperature':0.3,'seed':1,'max_tokens':350,**ex}).encode(),{'Content-Type':'application/json'}),timeout=400)); c=r['choices'][0]
        print(name,'|',r['usage']['completion_tokens'],c['finish_reason'],'|',repr(c['message']['content'][:150]),flush=True)
run('off 문법없음 시스템없음','',OFF); run('off 문법 시스템없음','',{**OFF,'grammar':G}); run('off 문법없음 시스템',SYS,OFF); run('off 문법 시스템',SYS,{**OFF,'grammar':G}); run('low 문법 시스템',SYS,{**LOW,'grammar':G})
for k in (OFF,LOW):
    r=json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/apply-template',json.dumps({'messages':[{'role':'user','content':'hi'}],**k}).encode(),{'Content-Type':'application/json'}))); print(repr(r['prompt'][-200:]))
