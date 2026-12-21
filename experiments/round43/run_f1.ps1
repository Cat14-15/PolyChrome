# F1 실설치 시험. 사용: .\run_f1.ps1 -Mode closed|open
#  closed: 에디터를 열지 않은 채 앱에서 요청 -> 설치 카드 승인 -> 설치 -> '열어 주세요' 안내 -> 파일 모드로 수정
#  open  : 에디터(브리지 없음)를 먼저 띄운 뒤 앱에서 요청 -> 설치 -> 에디터가 컴파일해 연결 -> 도구 루프로 수정
param([string]$Mode = 'closed', [string]$Scn = 'bug1_enemy_attack_cooldown')
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
$tag = "f1_$Mode"
$out = "$base\experiments\round43\$tag"; New-Item -ItemType Directory -Force $out | Out-Null
Remove-Item "$out\*" -Force -ErrorAction SilentlyContinue
& python "$base\experiments\round43\f1_setup.py" $Scn $Mode | Out-Null
$work = "$base\demo\scenario_work\f1_$Mode"
$sc = Get-Content "$base\demo\scenarios\$Scn\scenario.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$uPid = $null
if ($Mode -eq 'open') { $j = & python "$base\demo\unity_session.py" launch $work | Select-Object -Last 1 | ConvertFrom-Json; $uPid = $j.pid }
Set-Location "$base\app"
$env:POLY_E2E = $out; $env:POLY_E2E_QUIET = '1'; $env:POLY_E2E_TIMEOUT = '900'
$env:POLY_E2E_TAG = $tag; $env:POLY_E2E_FOLDER = $work; $env:POLY_E2E_QUESTION = $sc.request
& "$base\app\node_modules\.bin\electron.cmd" . *> "$out\app.log"
if ($uPid) { & python "$base\demo\unity_session.py" stop $uPid; Start-Sleep 5 }
& python "$base\demo\check_scenario.py" $work "$out\check.json" *> "$out\check.out"
'ALL DONE' | Out-File "$out\done.txt"
