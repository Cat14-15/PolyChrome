# FAST(12-05 밤): 결과를 안 바꾸는 속도 향상만. 원본 keep + MTP + ngram-mod + 프로젝트 KV. 기준 run_g5_base 15/16 ~138s.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp,ngram-mod --spec-draft-n-max 2 --spec-ngram-mod-n-match 12 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 32'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
$env:POLY_KV_DIR = "$base\cache\kv_bench"; New-Item -ItemType Directory -Force $env:POLY_KV_DIR | Out-Null
$env:POLY_BRIDGE_TIMING = "$fw\bridge_timing_fast.jsonl"
Log 'fast1 g5 keep mtp+ngmod+kv s8001'
& node run_scenarios.js --set g5 --tries 1 --seed0 8001 --out run_g5_fast --ver g5_fast *> run_g5_fast.out
Log 'FAST1 DONE'
