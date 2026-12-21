# EXPERTS(12-05 밤): 수술 2 — 전문가 덜어내기(imatrix 호출 횟수 기준, 층마다 다르게 고름). 혼란도 + 속도(줄어든 만큼 GPU 에 더 올림).
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_experts.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $base; $env:Q4_DEV = 'CUDA0'
$src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $eng = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"; $imat = "$q4\prune\imatrix_agent.gguf"
$P = '--device CUDA0 -ngl 99 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --chunks 16 -t 8'
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$cand = [ordered]@{ 'e128' = @(128, 24); 'e104' = @(104, 21); 'e88' = @(88, 18) }
foreach ($k in $cand.Keys) {
  $M = $cand[$k][0]; $nc = $cand[$k][1]
  $o1 = "$q4\prune\keep-$k-00001-of-00002.gguf"; $o2 = "$q4\prune\keep-$k-00002-of-00002.gguf"
  if (-not (Test-Path $o1)) { & python "$fw\slice_experts.py" $src $imat $o1 $M *> "$q4\prune\slice-$k.log" }
  if (-not (Test-Path $o2)) { cmd /c mklink /H "$o2" "$eng" | Out-Null }
  $share = (Get-Content "$q4\prune\slice-$k.log" | Select-String 'kept share' | ForEach-Object { [double]($_ -replace '.*kept share ([0-9.]+).*', '$1') } | Measure-Object -Average -Minimum)
  Log "$k made size1 $([math]::Round((Get-Item $o1).Length/1GB,2)) kept-share avg $([math]::Round($share.Average,4)) min $([math]::Round($share.Minimum,4))"
  $t0 = Get-Date
  & "$cuda\llama-perplexity.exe" -m $o1 -f "$fw\ppl_agent.txt" $P.Split(' ') -ncmoe $nc *> "$q4\prune\ppl-$k.txt"
  Log "PPL $k : $((Get-Content "$q4\prune\ppl-$k.txt" | Select-String 'Final estimate|error loading|out of memory' | Select-Object -Last 1)) | secs $([math]::Round(((Get-Date) - $t0).TotalSeconds))"
  $r = & python experiments\flywheel\q4_smoke.py "$cuda\llama-server.exe" $o1 "-ncmoe $nc $F".Split(' ') 2>&1 | Out-String
  Log "SPEED $k nc$nc : $(($r -split "`n" | Select-String 'load_secs|long:|follow:|EXIT') -join ' | ')"
}
$r = & python experiments\flywheel\q4_smoke.py "$cuda\llama-server.exe" $src "-ncmoe 28 $F".Split(' ') 2>&1 | Out-String
Log "SPEED base nc28 : $(($r -split "`n" | Select-String 'load_secs|long:|follow:|EXIT') -join ' | ')"
Log 'EXPERTS DONE'
