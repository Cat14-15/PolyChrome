# STREAM: g5(FAST1) 끝나면. (1) 재배치판 혼란도 = 원본과 같아야 함 (2) no-repack(mmap) 으로 RAM 실사용과 속도 (3) e146g 혼란도.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_stream.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
while (-not ((Get-Content "$fw\run_g4.log" -Tail 1) -match 'FAST1 DONE')) { Start-Sleep 20 }
Set-Location $base; $env:Q4_DEV = 'CUDA0'
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $hot = "$q4\prune\keep-hot-00001-of-00002.gguf"; $e146 = "$q4\prune\keep-e146g-00001-of-00002.gguf"
$G = '--device CUDA0 -ngl 99 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU -t 8 --chunks 16'
function Ppl($k, $f, $nc) { foreach ($t in 'agent', 'general') { & "$cuda\llama-perplexity.exe" -m $f -f "$fw\ppl_$t.txt" $G.Split(' ') -ncmoe $nc *> "$q4\prune\ppl$t-$k.txt"; Log "PPL[$t] $k : $((Get-Content "$q4\prune\ppl$t-$k.txt" | Select-String 'Final estimate|error loading' | Select-Object -Last 1) -replace '.*Final estimate: ','')" } }
Ppl 'hot' $hot 28
Ppl 'e146g' $e146 26
# RAM: 서버를 띄워 수정 작업 3개를 시키는 동안 llama-server 의 작업 집합/전용 메모리를 잰다
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
foreach ($c in @(@('keep_repack', $keep, ''), @('keep_norepack', $keep, '-nr'), @('hot_norepack', $hot, '-nr'))) {
  $job = Start-Job -ScriptBlock { param($srv, $m, $a) & python "C:\Users\user\Desktop\Data\Project\PolyChrome\experiments\flywheel\q4_speed2.py" $srv $m $a.Split(' ') 2>&1 | Out-String } -ArgumentList "$cuda\llama-server.exe", $c[1], ("-ncmoe 28 $F " + $c[2]).Trim()
  $peakWS = 0; $peakPriv = 0
  while ($job.State -eq 'Running') { Start-Sleep 2; $p = Get-Process llama-server -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { $peakWS = [math]::Max($peakWS, $p.WorkingSet64); $peakPriv = [math]::Max($peakPriv, $p.PrivateMemorySize64) } }
  $r = Receive-Job $job
  Log "RAM $($c[0]) : peakWS $([math]::Round($peakWS/1GB,2))GB peakPriv $([math]::Round($peakPriv/1GB,2))GB | $(($r -split "`n" | Select-String 'edit:|EXIT|rror') -join ' | ')"
}
Log 'STREAM DONE'
