# NB(12-05 저녁): run_ta(PID 23580) 뒤. Unity 없는 앱 경로 비교(g3, 정답 숨김): 예전 한 번 고치기 vs 도구 루프 vs 도구 루프 + 수정 검토.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
while (Get-Process -Id 23580 -ErrorAction SilentlyContinue) { Start-Sleep 20 }
Set-Location $fw
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_MODEL_FILE = $keep
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
$env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_NO_BRIDGE = '1'
$env:POLY_REVIEW = '1'
Log 'nb1 no-unity loop + review'
& node run_scenarios.js --set g3 --tries 1 --seed0 8001 --out run_nb_review --ver nb_review *> run_nb_review.out
$env:POLY_REVIEW = '0'
Log 'nb2 no-unity loop, no review'
& node run_scenarios.js --set g3 --tries 1 --seed0 8001 --out run_nb_loop --ver nb_loop *> run_nb_loop.out
$env:POLY_OLD_NOBRIDGE = '1'
Log 'nb3 no-unity old single-shot'
& node run_scenarios.js --set g3 --tries 1 --seed0 8001 --out run_nb_old --ver nb_old *> run_nb_old.out
Log 'NB DONE'
