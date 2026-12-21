# bash eval_all.sh <이름>: 지식 40문제 -> 한 문제 답 -> 원본 비교
export PYTHONIOENCODING=utf-8; M=../../models/glm53_slim/glm53-28gb.gguf; R=/c/Users/user/Desktop/Data/Project/PolyChrome
(bash srv.sh $M &); for i in $(seq 100); do curl -s http://127.0.0.1:18995/health | grep -q ok && break; sleep 2; done
python facts.py http://127.0.0.1:18995 facts_$1.json
python quick.py cs01 900 > quick_$1.txt 2>&1; tail -c 2500 quick_$1.txt; bash stop.sh
export CAP_RT="$(cygpath -w $R/runtime_glm)" PATH="$R/runtime_glm:$PATH"; ./capture/kl.exe $M calib_broad.txt 640 6 66000 2500 384 cmp klb_orig.bin 2> klb_$1.err | tee klb_$1.out
