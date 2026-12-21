# F3 test: feature requests through the app UI (plan card -> create -> compile -> play check). One Unity GUI at a time.
# usage: .\run_f3.ps1 -Names double,pause,item   (requests are read from f3_requests.json as UTF-8)
param([string]$Names = 'double,pause,item')
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
$req = Get-Content "$base\experiments\round43\f3_requests.json" -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($n in $Names.Split(',')) {
  $tag = "f3_$n"
  $out = "$base\experiments\round43\$tag"; New-Item -ItemType Directory -Force $out | Out-Null
  Remove-Item "$out\*" -Force -ErrorAction SilentlyContinue
  & python "$base\demo\make_scenario.py" $tag --lib | Out-Null
  $work = "$base\demo\scenario_work\$tag"
  $j = & python "$base\demo\unity_session.py" start $work | Select-Object -Last 1 | ConvertFrom-Json
  $uPid = $j.pid
  Set-Location "$base\app"
  $env:POLY_E2E = $out; $env:POLY_E2E_QUIET = '1'; $env:POLY_E2E_TIMEOUT = '1200'
  $env:POLY_E2E_TAG = $tag; $env:POLY_E2E_FOLDER = $work; $env:POLY_E2E_QUESTION = $req.$n
  & "$base\app\node_modules\.bin\electron.cmd" . *> "$out\app.log"
  & python "$base\demo\unity_session.py" stop $uPid; Start-Sleep 5
  & python "$base\demo\check_scenario.py" $work "$out\check.json" *> "$out\check.out"
  & python "$base\experiments\round43\f3_eval.py" $n $work "$out\eval.json" *> "$out\eval.out"
  'DONE' | Out-File "$out\done.txt"
}
'ALL DONE' | Out-File "$base\experiments\round43\f3_alldone.txt"
