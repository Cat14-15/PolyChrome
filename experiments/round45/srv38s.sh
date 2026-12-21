# bash srv38s.sh <모델 첫 조각> <ncmoe> [추가 옵션] : 줄인 Qwen3.8 시험 서버(18995)
R=/c/Users/user/Desktop/Data/Project/PolyChrome; M=$1; N=$2; shift 2
$R/runtime_b12977_cuda/llama-server.exe -m $M --mmproj $R/models/qwen38_22g/mmproj-F16.gguf --no-mmproj-offload --host 127.0.0.1 --port 18995 -c 12288 -np 1 -ngl 99 -ncmoe $N --fit off -t 8 -b 512 -ub 512 --no-warmup --lazy-mode on -ot per_layer_token_embd=CPU --jinja --reasoning on --reasoning-effort low --reasoning-budget 512 --device CUDA0 "$@" > srv.out 2> srv.err
