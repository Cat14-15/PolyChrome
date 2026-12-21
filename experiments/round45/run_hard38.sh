# bash run_hard38.sh <run이름> : 이미 떠 있는 18995 서버로 35B와 같은 19문제(temperature 0, seed 1, low). 앱 모델(18990)이 뜨면 멈춤
RUN=$1; export PYTHONIOENCODING=utf-8; cd hardset
for t in alg01 cs01 cs02 alg02 cs03 cs04 alg03 cs05 cs06 alg04 cs07 cs08 alg05 cs09 cs10 alg06 cs11 cs12 alg07; do
  netstat -ano | grep -q "127.0.0.1:18990 .*LISTENING" && { echo "APP RUNNING, stop"; exit 3; }
  python -u run.py --base http://127.0.0.1:18995 --run $RUN --only $t --max-tokens 8000 --seed 1 --temperature 0 --enable-thinking true --reasoning-effort low > ../h38_$t.log 2>&1
  python - "results/$RUN/$t.json" "results/q4_35b/$t.json" $t <<'P'
import json,sys
try:
    a=json.load(open(sys.argv[1],encoding='utf-8')); b=json.load(open(sys.argv[2],encoding='utf-8'))
    print(sys.argv[3],'new',a['result']['passed'],'35B',b['result']['passed'],a['finish_reason'],a['usage']['completion_tokens'],'tok',round(a['timings']['predicted_per_second'],1),'tok/s',flush=True)
except Exception as e: print(sys.argv[3],'no result',e,flush=True)
P
done
