# 밤 대기열 2(12-05 03:5x): 생각 low 결과 재현 확인. 35B 하나씩, RTX(CUDA0)만.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_night_q4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024 --reasoning on --reasoning-effort low --reasoning-budget 512'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_EXTRA_TOKENS = '600'
# 1) 에이전트판 + 생각 low, 다른 시드
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F"
Log 'm1 keep think-low seed 9001'
& node run_scenarios.js --set g3 --tries 1 --seed0 9001 --out run_night_keep_think_s9001 --ver night_keep_think_s9001 *> run_night_keep_think_s9001.out
# 2) 원본 + 생각 low (전문가 선택이 생각 켠 상태에서 손해인지)
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf"; $env:POLY_LLAMA_EXTRA = "-ncmoe 32 $F"
Log 'm2 orig think-low seed 8001'
& node run_scenarios.js --set g3 --tries 1 --seed0 8001 --out run_night_orig_think --ver night_orig_think *> run_night_orig_think.out
Log 'NIGHT2 DONE'
