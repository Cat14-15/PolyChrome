# PRUNE3(12-05 밤): 층 덜어내기 후보 비교. 메타 다시 쓰기(rewrite_prune_meta) 포함. base 1.8593, g5(20-23) 2.1017.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_prune.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
$src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $eng = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"
$groups = [ordered]@{ 'g6' = '24,25,26,27'; 's3' = '29,33,37'; 'g8' = '32,33,34,35'; 'g7' = '28,29,30,31'; 'g4' = '16,17,18,19'; 's1' = '37' }
$P = '--device CUDA0 -ngl 99 -ncmoe 28 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --chunks 16 -t 8'
foreach ($g in $groups.Keys) {
  $raw = "$q4\prune\keep-$g.gguf"; $o1 = "$q4\prune\keep-$g-00001-of-00002.gguf"; $o2 = "$q4\prune\keep-$g-00002-of-00002.gguf"
  if (-not (Test-Path $o1)) {
    & "$cuda\llama-quantize.exe" --allow-requantize --keep-split --prune-layers $groups[$g] $src $raw COPY *> "$q4\prune\keep-$g.log"
  }
  if (Test-Path $o2) { Remove-Item $o2 }
  cmd /c mklink /H "$o2" "$eng" | Out-Null
  $fx = & python "$fw\rewrite_prune_meta.py" $o1 "$q4\prune\tmp.gguf" $groups[$g] 2>&1 | Out-String
  if ($LASTEXITCODE -eq 0) { Move-Item -Force "$q4\prune\tmp.gguf" $o1 }
  Log "$g made size1 $([math]::Round((Get-Item $o1).Length/1GB,2)) rewrite exit $LASTEXITCODE $(($fx -split "`n" | Select-Object -Last 2) -join ' ')"
  $t0 = Get-Date
  & "$cuda\llama-perplexity.exe" -m $o1 -f "$fw\ppl_agent.txt" $P.Split(' ') *> "$q4\prune\ppl-$g.txt"
  $fin = (Get-Content "$q4\prune\ppl-$g.txt" | Select-String 'Final estimate|error loading' | Select-Object -Last 1)
  Log "PPL $g ($($groups[$g])) : $fin | secs $([math]::Round(((Get-Date) - $t0).TotalSeconds))"
}
Log 'PRUNE3 DONE'
