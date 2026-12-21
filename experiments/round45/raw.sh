python - <<P
import json,urllib.request
for p in ["The quick brown fox","대한민국의 수도는","Water boils at a temperature of","def fibonacci(n):\n","The capital of France is Paris. The capital of Japan is","옛날 옛적 어느 마을에"]:
    r=json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:18995/completion',json.dumps({'prompt':p,'n_predict':${NP:-20},'temperature':0}).encode(),{'Content-Type':'application/json'}),timeout=900)); print(repr(p),'->',repr(r['content']), round(r['timings']['predicted_per_second'],2))
P
