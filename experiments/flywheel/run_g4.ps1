# G4(12-05 오전, 다시 짬): 정답 점검 스크립트(Assets/Editor/)를 모델에게 숨긴 정직한 측정.
# 검증(PID 12996) 끝난 뒤: 1) g3 다시 재기(숨김) 2) g4 기준 3) g4 + v5d 여러 문제 되묻기 + 14단계 4) g4 기준 시드 9001(best-of-2 계산용)
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
while (Get-Process -Id 12996 -ErrorAction SilentlyContinue) { Start-Sleep 20 }
Log 'validation done; queue restarted with hidden checks'
Set-Location $fw
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_MODEL_FILE = $keep
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
$env:POLY_HIDE_FILES = '^Assets/Editor/'
Log 'h1 g3 hidden keep think s8001'
& node run_scenarios.js --set g3 --tries 1 --seed0 8001 --out run_h_g3_think --ver h_g3_think *> run_h_g3_think.out
Log 'h2 g4 hidden keep think s8001'
& node run_scenarios.js --set g4 --tries 1 --seed0 8001 --out run_h_g4_think --ver h_g4_think *> run_h_g4_think.out
$env:POLY_MAX_STEPS = '14'; $env:POLY_MULTI_NAG = '1'
Log 'h3 g4 hidden multinag steps14'
& node run_scenarios.js --set g4 --tries 1 --seed0 8001 --out run_h_g4_multi --ver h_g4_multi *> run_h_g4_multi.out
Remove-Item Env:POLY_MULTI_NAG, Env:POLY_MAX_STEPS -ErrorAction SilentlyContinue
Log 'h4 g4 hidden keep think s9001'
& node run_scenarios.js --set g4 --tries 1 --seed0 9001 --out run_h_g4_think_s9001 --ver h_g4_think_s9001 *> run_h_g4_think_s9001.out
Log 'H DONE'
