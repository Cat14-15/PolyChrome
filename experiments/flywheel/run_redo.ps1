# REDO: effort 전달 버그(service.js runWithTools)로 0점 난 실험 다시. 끝나면 EFFORT DONE 을 남겨 NIGHT 가 이어진다.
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
  Log "$name g5 s8001"
  & node run_scenarios.js --set g5 --tries 1 --seed0 8001 --out "run_g5_$name" --ver "g5_$name" *> "run_g5_$name.out"
}
$env:POLY_VISION = '1'; $env:POLY_MMPROJ = "$q4\mmproj-F16.gguf"; Run 'vision' $keep; Remove-Item Env:POLY_VISION, Env:POLY_MMPROJ
$env:POLY_PREFETCH = '1'; Run 'prefetch' $keep; Remove-Item Env:POLY_PREFETCH
$env:POLY_DOCS = '1'; Run 'docs' $keep; Remove-Item Env:POLY_DOCS
Run 'e146g' "$q4\prune\keep-e146g-00001-of-00002.gguf"
$env:POLY_EFFORT = 'high'; Run 'effort_high' $keep
$env:POLY_EFFORT = 'medium'; Run 'effort_med' $keep
Remove-Item Env:POLY_EFFORT
Log 'EFFORT DONE'
