# 사용: restart_after.ps1 -Log <현재 run.log> -Count <이 줄 수에 도달하면> -NewOut <새 출력 폴더> -Prev <지나간 run 폴더들(쉼표)>
param([string]$Log, [int]$Count, [string]$NewOut, [string]$Prev)
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome\experiments\flywheel'
while ($true) { Start-Sleep 2; $n = (Select-String -Path "$base\$Log" -Pattern ' attempt \d+ (PASS|FAIL)' -ErrorAction SilentlyContinue | Measure-Object).Count; if ($n -ge $Count) { break } }
$ours = Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'run_scenarios.js') -or ($_.Name -eq 'llama-server.exe' -and $_.CommandLine -match '--port 8810') -or ($_.Name -match '^Unity\.exe$' -and $_.CommandLine -match 'scenario_work') }
foreach ($p in $ours) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 5
$done = @()
foreach ($d in ($Prev -split ',')) { $done += (Select-String -Path "$base\$d\run.log" -Pattern '(\S+) attempt \d+ PASS' | ForEach-Object { $_.Matches[0].Groups[1].Value }) }
$done = ($done | Sort-Object -Unique) -join ','
Set-Location $base
Start-Process -FilePath node -ArgumentList @('run_scenarios.js','--set','all','--tries','2','--perm','delegate','--out',$NewOut,'--skip',$done) -RedirectStandardOutput "$NewOut.out" -RedirectStandardError "$NewOut.err" -WindowStyle Hidden
"restarted -> $NewOut skipping: $done" | Out-File "$NewOut.restart.txt"
