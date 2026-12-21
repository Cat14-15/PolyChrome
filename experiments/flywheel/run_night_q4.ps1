# 밤 대기열(12-05): q4keep(비교 3종) 끝난 뒤 순서대로. 35B 는 한 번에 하나만. RTX(CUDA0)만.
# 12-05 02:3x 재시작: keep 판 ncmoe 24 는 Unity 와 함께 돌면 VRAM 이 넘쳐 쓰기 9.6 tok/s 로 떨어짐 -> 28
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_night_q4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
# (q4keep 이미 끝남)
Log 'q4keep finished; night queue start'
Set-Location $fw
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_MODEL_FILE = $keep
# 1) 생각 조금 켜기(low, 생각 예산 512토큰)
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
Log 'n1 keep think-low seed 8001'
& node run_scenarios.js --set g3 --tries 1 --seed0 8001 --out run_night_keep_think --ver night_keep_think *> run_night_keep_think.out
Remove-Item Env:POLY_EXTRA_TOKENS -ErrorAction SilentlyContinue
# 2) 잡음 확인: 생각 끔, 다른 시드
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F"
Log 'n2 keep seed 9001'
& node run_scenarios.js --set g3 --tries 1 --seed0 9001 --out run_night_keep_s9001 --ver night_keep_s9001 *> run_night_keep_s9001.out
# 3) 새 아이디어 측정: 과제 안 전문가 국소성(원본 Qwen4, 12개 대화)
Log 'n3 locality'
& python q4_locality.py "$q4\Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf" 12 *>> $log
Log 'NIGHT DONE'
