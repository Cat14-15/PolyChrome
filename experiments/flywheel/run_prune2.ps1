# PRUNE2(12-05 밤): 수술 1 — 4층 묶음 덜어내기. 배열 고침(fix_prune_meta) 포함. 먼저 base/g5 혼란도 -> 나머지 후보 만들고 혼란도.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_prune.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
$src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $eng = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"
$groups = @{ 'g5' = '20,21,22,23'; 'g6' = '24,25,26,27'; 'g7' = '28,29,30,31'; 'g8' = '32,33,34,35'; 'g4' = '16,17,18,19'; 'g3' = '12,13,14,15' }
$P = '--device CUDA0 -ngl 99 -ncmoe 28 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --chunks 16 -t 8'
function Ppl($name, $file) {
  $t0 = Get-Date
  $r = & "$cuda\llama-perplexity.exe" -m $file -f "$fw\ppl_agent.txt" $P.Split(' ') 2>&1 | Out-String
  $r | Out-File "$q4\prune\ppl-$name.txt" -Encoding utf8
  $fin = ($r -split "`n" | Select-String 'Final estimate' | Select-Object -Last 1)
  Log "PPL $name : $fin | secs $([math]::Round(((Get-Date) - $t0).TotalSeconds)) | $(($r -split "`n" | Select-String 'error|failed' | Select-Object -First 2) -join ' / ')"
}
function Make($g) {
  $out = "$q4\prune\keep-$g.gguf"; $o1 = "$q4\prune\keep-$g-00001-of-00002.gguf"; $o2 = "$q4\prune\keep-$g-00002-of-00002.gguf"
  if (Test-Path $o1) { return }
  & "$cuda\llama-quantize.exe" --allow-requantize --keep-split --prune-layers $groups[$g] $src $out COPY *> "$q4\prune\keep-$g.log"
  if (Test-Path $o2) { Remove-Item $o2; cmd /c mklink /H "$o2" "$eng" | Out-Null }
  $fx = & python "$fw\fix_prune_meta.py" $o1 $groups[$g] 2>&1 | Out-String
  Log "$g made exit $LASTEXITCODE size1 $([math]::Round((Get-Item $o1).Length/1GB,2)) fix: $($fx -split "`n" | Select-Object -Last 2)"
}
Ppl 'base' $src
Ppl 'g5' "$q4\prune\keep-g5-00001-of-00002.gguf"
foreach ($g in 'g6', 'g7', 'g8', 'g4') { Make $g; Ppl $g "$q4\prune\keep-$g-00001-of-00002.gguf" }
Log 'PRUNE2 DONE'
