# bash srv.sh <model> [추가 옵션] : 시험용 서버(18995)
R=/c/Users/user/Desktop/Data/Project/PolyChrome; M=$1; shift; export SLIM_PROF=${PROF:-} ; [ -z "$PROF" ] && unset SLIM_PROF
$R/runtime_glm/llama-server.exe -m $M --host 127.0.0.1 --port 18995 -c 4096 -np 1 -ngl 99 --fit off -t ${TH:-8} -b 512 -ub 512 --no-warmup --jinja --chat-template-file $R/app/templates/glm53.jinja --reasoning on --reasoning-budget 700 --device Vulkan1 "$@" > srv.out 2> srv.err
