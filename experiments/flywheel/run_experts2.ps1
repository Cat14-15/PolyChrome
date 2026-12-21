# EXPERTS2: 원본 속도 다시, e128 더 GPU에(nc 낮추기), 고르는 기준 sum2 비교, e116.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_experts.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $base; $env:Q4_DEV = 'CUDA0'
$src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $eng = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"; $imat = "$q4\prune\imatrix_agent.gguf"
$P = '--device CUDA0 -ngl 99 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --chunks 16 -t 8'
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
function Speed($name, $file, $nc) { $r = & python experiments\flywheel\q4_smoke.py "$cuda\llama-server.exe" $file "-ncmoe $nc $F".Split(' ') 2>&1 | Out-String; Log "SPEED $name nc$nc : $(($r -split "`n" | Select-String 'load_secs|long:|follow:|EXIT|rror') -join ' | ')" }
function Make($k, $M, $kind) {
  $o1 = "$q4\prune\keep-$k-00001-of-00002.gguf"; $o2 = "$q4\prune\keep-$k-00002-of-00002.gguf"
  if (-not (Test-Path $o1)) { & python "$fw\slice_experts.py" $src $imat $o1 $M $kind *> "$q4\prune\slice-$k.log" }
  if (-not (Test-Path $o2)) { cmd /c mklink /H "$o2" "$eng" | Out-Null }
  return $o1
}
function Ppl($k, $o1, $nc) { & "$cuda\llama-perplexity.exe" -m $o1 -f "$fw\ppl_agent.txt" $P.Split(' ') -ncmoe $nc *> "$q4\prune\ppl-$k.txt"; Log "PPL $k : $((Get-Content "$q4\prune\ppl-$k.txt" | Select-String 'Final estimate|error loading|out of memory' | Select-Object -Last 1))" }
Speed 'base' $src 28
Speed 'base' $src 26
$e128 = "$q4\prune\keep-e128-00001-of-00002.gguf"
Speed 'e128' $e128 24
Speed 'e128' $e128 22
Speed 'e128' $e128 20
$o = Make 'e104s' 104 'sum2'; Ppl 'e104s' $o 21
$o = Make 'e116' 116 'count'; Ppl 'e116' $o 23; Speed 'e116' $o 23
Log 'EXPERTS2 DONE'
