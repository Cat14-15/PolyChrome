# 12-06 밤: g6(버그 4개) 에서 '씬 설정은 object.set 으로, 코드 우회 금지' 규칙(POLY_SCENERULE) vs 기준(s8001 12/16).
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_NO_KV = '1'
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
$env:POLY_MAX_STEPS = '16'
$env:POLY_SCENERULE = '1'
$name = 'g6_scene_s8001'
$env:POLY_BRIDGE_TIMING = "$fw\bridge_timing_$name.jsonl"
Log "$name start"
& node run_scenarios.js --set g6 --tries 1 --seed0 8001 --out "run_$name" --ver "$name" *> "run_$name.out"
Log "SCENE DONE"
