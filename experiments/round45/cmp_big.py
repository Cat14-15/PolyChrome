import json,re,ast
old=json.load(open('onelayer_11_32k.json',encoding='utf-8')); t=open('onelayer_11_big.out',encoding='utf-8').read(); S={}
for m in re.finditer(r"^\d+ (\d+) (\{.*?\}) (\d+)s",t,re.M):
    o=old['experts'][m[1]]; n=ast.literal_eval(m[2]); g='10~30%' if o['rank']<86 else '30~100%'
    print(m[1],'rank',o['rank'],'train',o['train'],'->',n['train'],*(f"{h}: {o[h+' 학습+섞기']}->{n[h+' 학습+섞기']}" for h in ('129','345','690')),m[3]+'s')
    for h in ('129','345','690'): S.setdefault((g,h),[]).append((o[h+' 학습+섞기'],n[h+' 학습+섞기']))
for k,v in S.items(): print(k,len(v),'before %.3f after %.3f'%tuple(sum(x)/len(v) for x in zip(*v)))
