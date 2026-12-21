# 그림 문제(직접 그린 화면, 정답을 앎). python imgtest.py <base> <out.json>
import sys,json,base64,io,urllib.request
from PIL import Image,ImageDraw,ImageFont
im=Image.new('RGB',(800,500),'#f4f4f4'); d=ImageDraw.Draw(im); f=lambda s:ImageFont.truetype('C:/Windows/Fonts/malgun.ttf',s)
d.rectangle((0,0,800,60),fill='#22334d'); d.text((20,14),'주문 관리',font=f(24),fill='white'); d.text((40,100),'이름: 김하늘',font=f(22),fill='black'); d.text((40,150),'수량: 37개',font=f(22),fill='black'); d.text((40,200),'합계: 148,000원',font=f(22),fill='black')
d.ellipse((560,110,680,230),fill='#d33'); d.rectangle((40,400,200,450),fill='#2a7'); d.text((90,409),'저장',font=f(22),fill='white'); d.rectangle((600,400,760,450),fill='#888'); d.text((650,409),'취소',font=f(22),fill='white')
im.save('imgtest.png'); b=base64.b64encode(open('imgtest.png','rb').read()).decode()
Q=[('화면에 적힌 이름, 수량, 합계를 그대로 읽어 줘.',['김하늘','37','148,000']),('저장 버튼은 화면의 왼쪽 아래와 오른쪽 아래 중 어디에 있고 무슨 색이야?',['왼쪽','초록|녹색|청록']),('버튼과 글자 말고 보이는 도형의 모양과 색은?',['원|동그라미','빨간|빨강|붉은'])]; R=[]
for q,a in Q:
    r=json.load(urllib.request.urlopen(urllib.request.Request(sys.argv[1]+'/v1/chat/completions',json.dumps({'messages':[{'role':'user','content':[{'type':'image_url','image_url':{'url':'data:image/png;base64,'+b}},{'type':'text','text':q}]}],'max_tokens':800,'temperature':0}).encode(),{'Content-Type':'application/json'}),timeout=1800)); t=r['choices'][0]['message']['content']; ok=all(any(x in t for x in y.split('|')) for y in a); R.append({'q':q,'a':t,'ok':ok}); print(ok,q,'->',t[:250].replace('\n',' '),flush=True)
json.dump(R,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False,indent=1)
