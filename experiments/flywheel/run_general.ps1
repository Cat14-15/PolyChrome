# GENERAL: 한국어 문서 + JS 코드로 혼란도(전문가를 Unity 데이터로 골라서 다른 실력이 떨어졌는지).
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_experts.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
while (Get-Process -Id 23836 -ErrorAction SilentlyContinue) { Start-Sleep 15 }
$P = '--device CUDA0 -ngl 99 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --chunks 16 -t 8'
foreach ($m in @(@('base', "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf", 28), @('e128', "$q4\prune\keep-e128-00001-of-00002.gguf", 24), @('e116', "$q4\prune\keep-e116-00001-of-00002.gguf", 23), @('e104', "$q4\prune\keep-e104-00001-of-00002.gguf", 21))) {
  & "$cuda\llama-perplexity.exe" -m $m[1] -f "$fw\ppl_general.txt" $P.Split(' ') -ncmoe $m[2] *> "$q4\prune\pplgen-$($m[0]).txt"
  Log "PPLGEN $($m[0]) : $((Get-Content "$q4\prune\pplgen-$($m[0]).txt" | Select-String 'Final estimate|error loading' | Select-Object -Last 1))"
}
Log 'GENERAL DONE'
