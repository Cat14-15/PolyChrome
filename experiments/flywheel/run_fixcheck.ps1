# 12-07 05:40 fix(문법+LayerMask+disabled 표시) 확인: g6 다른 시드 + g5
# 12-07 01:55 높음만 다시(앞 실행은 빈 --skip 때문에 바로 죽음). 원래 설명: 12-07 이어서: 중간은 끝난 7개를 건너뛰고 나머지, 그다음 높음 전체. (12-06 밤: 생각 3단계 재설계 확인.) g6 s8001, 씬 규칙 켬. 낮음(단계16)=14/16 179s 는 run_g6_scene_s8001.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_NO_KV = '1'
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
$env:POLY_SCENERULE = '1'
foreach ($e in @(@{set='g6';seed='9001'}, @{set='g5';seed='8001'})) {
  $env:POLY_EFFORT = 'low'; $env:POLY_MAX_STEPS = '16'
  $name = "$($e.set)_fix_low_s$($e.seed)"
  $env:POLY_BRIDGE_TIMING = "$fw/bridge_timing_$name.jsonl"
  Log "$name start"
  & node run_scenarios.js --set $e.set --tries 1 --seed0 $e.seed --out "run_$name" --ver "$name" *> "run_$name.out"
  Log "$name done"
}
Log "FIX CHECK DONE"
