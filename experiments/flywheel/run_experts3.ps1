# EXPERTS3: 분야 균형 전문가 고르기. 한국어 문서+JS 로 imatrix -> Unity imatrix 와 섞어서 128명. 두 가지 글로 혼란도.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_experts.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
$src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $eng = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"
$ia = "$q4\prune\imatrix_agent.gguf"; $ig = "$q4\prune\imatrix_general.gguf"
$G = '--device CUDA0 -ngl 99 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU -t 8'
if (-not (Test-Path $ig)) { & "$cuda\llama-imatrix.exe" -m $src -f "$fw\calib_general.txt" -o $ig $G.Split(' ') -ncmoe 28 *> "$q4\prune\imatrix_general.log"; Log "imatrix general exit $LASTEXITCODE" }
function Ppl($k, $o1, $nc) {
  foreach ($t in 'agent', 'general') {
    & "$cuda\llama-perplexity.exe" -m $o1 -f "$fw\ppl_$t.txt" $G.Split(' ') --chunks 16 -ncmoe $nc *> "$q4\prune\ppl$t-$k.txt"
    Log "PPL[$t] $k : $((Get-Content "$q4\prune\ppl$t-$k.txt" | Select-String 'Final estimate|error loading' | Select-Object -Last 1) -replace '.*Final estimate: ','')"
  }
}
Ppl 'base' $src 28
foreach ($c in @(@('e128b05', "${ia}:1,${ig}:0.5"), @('e128b10', "${ia}:1,${ig}:1"), @('e104b10', "${ia}:1,${ig}:1"))) {
  $k = $c[0]; $M = [int]($k.Substring(1, 3)); $o1 = "$q4\prune\keep-$k-00001-of-00002.gguf"; $o2 = "$q4\prune\keep-$k-00002-of-00002.gguf"
  if (-not (Test-Path $o1)) { & python "$fw\slice_experts.py" $src $c[1] $o1 $M sum2 *> "$q4\prune\slice-$k.log" }
  if (-not (Test-Path $o2)) { cmd /c mklink /H "$o2" "$eng" | Out-Null }
  Log "$k made $([math]::Round((Get-Item $o1).Length/1GB,2)) $((Get-Content "$q4\prune\slice-$k.log" | Select-Object -Last 1))"
  Ppl $k $o1 ($(if ($M -eq 128) { 24 } else { 21 }))
}
Log 'EXPERTS3 DONE'
