import json,sys,urllib.request
o=[]
for p in ("Write a C# Unity script for a third-person camera that follows a target with smoothing.","한국의 사계절을 각각 두 문장으로 설명해 줘.","Write a C# Unity script for an inventory system with stacking."):
    r=json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/v1/chat/completions',json.dumps({'messages':[{'role':'user','content':p}],'max_tokens':250,'temperature':0,'ignore_eos':True}).encode(),{'Content-Type':'application/json'}),timeout=400)); o.append(round(r['timings']['predicted_per_second'],1))
print(sys.argv[1],'tok/s',o,flush=True)
