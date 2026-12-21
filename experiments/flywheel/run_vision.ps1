# VISION: 화면 보기(play.run 끝 화면 캡처 + mmproj, CPU). THINK 끝나면. 원본 keep + MTP.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
while (-not ((Get-Content "$fw\run_g4.log" -ErrorAction SilentlyContinue -Tail 1) -match 'THINK1 DONE')) { Start-Sleep 20 }
$env:POLY_VISION = '1'; $env:POLY_MMPROJ = "$q4\mmproj-F16.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
$env:POLY_NO_KV = '1'
$env:POLY_BRIDGE_TIMING = "$fw\bridge_timing_vision.jsonl"
Log 'vision1 g5 keep mtp + screenshot s8001'
& node run_scenarios.js --set g5 --tries 1 --seed0 8001 --out run_g5_vision --ver g5_vision *> run_g5_vision.out
Log 'VISION1 DONE'
