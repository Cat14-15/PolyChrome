# LAST(12-05 12:45~14:00): 정답 숨긴 앱 E2E -> g3 숨김 시드 9001(잡음 확인)
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Log 'last: e2e hidden'
& powershell -NoProfile -ExecutionPolicy Bypass -File "$base\experiments\round43\run_e2e_qwen4_hidden.ps1" *> "$base\experiments\round43\e2e_qwen4_hidden.out"
Set-Location $fw
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_MODEL_FILE = $keep
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
$env:POLY_HIDE_FILES = '^Assets/Editor/'
Log 'last: g3 hidden s9001'
& node run_scenarios.js --set g3 --tries 1 --seed0 9001 --out run_h_g3_s9001 --ver h_g3_s9001 *> run_h_g3_s9001.out
Log 'LAST DONE'
