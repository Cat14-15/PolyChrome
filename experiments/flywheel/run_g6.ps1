# G6(12-06): 어려운 세트(버그 4개) 검증 -> 기준 vs 문제 장부, 시작값 2개. 단계 상한 16(둘 다 같게).
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
while (-not ((Get-Content "$fw\run_g4.log" -ErrorAction SilentlyContinue -Tail 1) -match 'DAY DONE')) { Start-Sleep 20 }
Log 'g6 validate'
& python "$base\demo\gen_scenarios6.py" *> "$fw\g6_gen.log"
& python "$base\demo\validate_scenarios6.py" *> "$fw\g6_validate.log"
Log "g6 validated: $((Select-String -Path "$fw\g6_validate.log" -Pattern ' VALID ').Count)"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_NO_KV = '1'
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
function Run($name, $model) {
  $env:POLY_MODEL_FILE = $model
  $env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
  $env:POLY_BRIDGE_TIMING = "$fw\bridge_timing_$name.jsonl"
  Log "$name s$seed"
  & node run_scenarios.js --set g6 --tries 1 --seed0 $seed --out "run_$name" --ver "$name" *> "run_$name.out"
}
$env:POLY_MAX_STEPS = '16'
$seed = 8001; Run 'g6_base_s8001' $keep
$env:POLY_LEDGER = '1'; Run 'g6_ledger_s8001' $keep; Remove-Item Env:POLY_LEDGER
$seed = 9001; Run 'g6_base_s9001' $keep
$env:POLY_LEDGER = '1'; Run 'g6_ledger_s9001' $keep; Remove-Item Env:POLY_LEDGER
Log 'G6 DONE'
