# TA(12-05 저녁): top6(PID 34372) 뒤. TinyAngler 큰 프로젝트(C# 10파일, 약 5만 토큰) 검증 -> 기존 방식 vs 큰 프로젝트 모드(목차+조각+code.search/read).
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
while (Get-Process -Id 34372 -ErrorAction SilentlyContinue) { Start-Sleep 20 }
Log 'ta: validate'
Set-Location "$base\demo"
& python validate_scenarios_ta.py *>> $log
Log 'ta: validation done'
Set-Location $fw
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_MODEL_FILE = $keep
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
$env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_CTX = '32768'; $env:POLY_MAX_STEPS = '16'
$env:POLY_BIG = '1'
Log 'ta1 big mode'
& node run_scenarios.js --set ta --tries 1 --seed0 8001 --out run_ta_big --ver ta_big *> run_ta_big.out
$env:POLY_BIG = '0'
Log 'ta2 old mode (whole files)'
& node run_scenarios.js --set ta --tries 1 --seed0 8001 --out run_ta_old --ver ta_old *> run_ta_old.out
Log 'TA DONE'
