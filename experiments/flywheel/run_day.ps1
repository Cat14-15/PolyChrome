# DAY(12-06 ~14시): 높음(단계 12) / 중간(점검표만) 을 시작값 3개로, 기준 s10001, 마지막에 높음+미리보기.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_NO_KV = '1'
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
function Run($name, $model) {
  $env:POLY_MODEL_FILE = $model
  $env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
  $env:POLY_BRIDGE_TIMING = "$fw\bridge_timing_$name.jsonl"
  Log "$name g5 s$seed"
  & node run_scenarios.js --set g5 --tries 1 --seed0 $seed --out "run_g5_$name" --ver "g5_$name" *> "run_g5_$name.out"
}
$seed = 8001; $env:POLY_EFFORT = 'high'; Run 'high12_s8001' $keep
$seed = 9001; Run 'high12_s9001' $keep
$seed = 8001; $env:POLY_EFFORT = 'medium'; Run 'medchk_s8001' $keep
$seed = 9001; Run 'medchk_s9001' $keep
Remove-Item Env:POLY_EFFORT
$seed = 10001; Run 'base_s10001' $keep
$env:POLY_EFFORT = 'high'; Run 'high12_s10001' $keep
$env:POLY_EFFORT = 'medium'; Run 'medchk_s10001' $keep
$seed = 9001; $env:POLY_EFFORT = 'high'; $env:POLY_PREFETCH = '1'; Run 'high12pf_s9001' $keep
Remove-Item Env:POLY_EFFORT, Env:POLY_PREFETCH
Log 'DAY DONE'
