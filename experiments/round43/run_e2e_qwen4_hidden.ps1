# 앱 E2E(Qwen4 에이전트판 + 생각 low, 12-05): bug1·bug2(코드), bug3(씬, Unity GUI+브리지). 순차, Unity 1개씩, 창 최소화.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\app"
$out = "$base\experiments\round43\e2e_qwen4_hidden"; New-Item -ItemType Directory -Force $out | Out-Null
$env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_E2E = $out; $env:POLY_E2E_QUIET = '1'; $env:POLY_E2E_TIMEOUT = '900'
foreach ($b in 'bug1_enemy_attack_cooldown', 'bug2_attack_hurts_self', 'bug3_player_untagged') {
  $work = "$base\demo\scenario_work\$b"
  $sc = Get-Content "$base\demo\scenarios\$b\scenario.json" -Raw -Encoding UTF8 | ConvertFrom-Json
  $env:POLY_E2E_TAG = $b; $env:POLY_E2E_FOLDER = $work; $env:POLY_E2E_QUESTION = $sc.request
  $uPid = $null
  if ($b -like 'bug3*') {
    $j = & python "$base\demo\unity_session.py" start $work | Select-Object -Last 1 | ConvertFrom-Json
    $uPid = $j.pid
  }
  & "$base\app\node_modules\.bin\electron.cmd" . *> "$out\$b.log"
  if ($uPid) { & python "$base\demo\unity_session.py" stop $uPid; Start-Sleep 5 }
  & python "$base\demo\check_scenario.py" $work "$out\$b.check.json" *> "$out\$b.check.out"
}
'ALL DONE' | Out-File "$out\done.txt"
