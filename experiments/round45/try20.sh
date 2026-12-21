export PYTHONIOENCODING=utf-8; bash stop.sh; sleep 3
python slim38.py imatrix_q38.gguf.at_15 242 ../../models/qwen38_20g || exit 1
bash srv38s.sh ../../models/qwen38_20g/Qwen3.8-keep242-00001-of-00003.gguf 39 > /dev/null 2>&1 &
for i in $(seq 120); do curl -s http://127.0.0.1:18995/health | grep -q ok && break; sleep 2; done
echo "ready; vram $(nvidia-smi --query-gpu=memory.used --format=csv,noheader)"; grep -iE " E |out of memory" srv.err | head -3
python facts.py http://127.0.0.1:18995 facts_20g.json
bash run_hard38p.sh q38_20g "alg01 alg02 alg03 alg04 alg05"
powershell -c "\$p=Get-Process llama-server; 'RAM GB ' + [math]::Round(\$p.WorkingSet64/1GB,1)"; date
