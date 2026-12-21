# F4 test: project-settings tool through the app UI (risky approval card). g2 scenarios, one Unity GUI at a time.
# usage: .\run_f4.ps1 -Names layer_matrix_row,layer_matrix_pair
param([string]$Names = 'layer_matrix_row,layer_matrix_pair')
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
foreach ($n in $Names.Split(',')) {
  $tag = "f4_$n"
  $out = "$base\experiments\round43\$tag"; New-Item -ItemType Directory -Force $out | Out-Null
  Remove-Item "$out\*" -Force -ErrorAction SilentlyContinue
  & python "$base\demo\make_scenario.py" $n --g2 --lib | Out-Null
  $work = "$base\demo\scenario_work\$n"
  $sc = Get-Content "$base\demo\scenarios2_auto\$n\scenario.json" -Raw -Encoding UTF8 | ConvertFrom-Json
  $j = & python "$base\demo\unity_session.py" start $work | Select-Object -Last 1 | ConvertFrom-Json
  $uPid = $j.pid
  Set-Location "$base\app"
  $env:POLY_E2E = $out; $env:POLY_E2E_QUIET = '1'; $env:POLY_E2E_TIMEOUT = '900'
  $env:POLY_E2E_TAG = $tag; $env:POLY_E2E_FOLDER = $work; $env:POLY_E2E_QUESTION = $sc.request
  & "$base\app\node_modules\.bin\electron.cmd" . *> "$out\app.log"
  & python "$base\demo\unity_session.py" stop $uPid; Start-Sleep 5
  & python "$base\demo\check_scenario.py" $work "$out\check.json" *> "$out\check.out"
  'DONE' | Out-File "$out\done.txt"
}
'ALL DONE' | Out-File "$base\experiments\round43\f4_alldone.txt"
