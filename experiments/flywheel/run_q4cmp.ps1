# Q4CMP (12-04): Qwen4-35B-A3B 원본 UD-Q3_K_XL, held-out g3 전체(18개), v5 루프, 시드 8001.
# 35B 는 한 번에 하나만. Qwen4 = llama.cpp b12977 CUDA + MTP(초안 0.8B 없음), RTX 5060(CUDA0) 만 사용.
# 속도 확인(q4_smoke): ncmoe32 ub1024 CUDA = 읽기 194 tok/s, 쓰기 29~37 tok/s (keep35agent Vulkan: 375 / 19~25).
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\experiments\flywheel"
$seed = 8001
$env:POLY_GPU_DEVICE = 'CUDA0'
$env:POLY_MODEL_FILE = "$base\models\qwen4\Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf"
$env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"
$env:POLY_NO_DRAFT = '1'
$env:POLY_LLAMA_EXTRA = '-ncmoe 32 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2'
& node run_scenarios.js --set g3 --tries 1 --seed0 $seed --out run_q4cmp_qwen4 --ver q4cmp_qwen4 *> run_q4cmp_qwen4.out
