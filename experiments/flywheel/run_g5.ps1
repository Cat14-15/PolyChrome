# G5(12-05 10시~): g4 가 15/16 으로 쉬워서 계획 변경. h3(g4 v5d) 끝나면 h4(g4 시드9001)/h5(g4 조각)/h6 대기열을 멈추고(PID 로만),
# g5(버그 3개, 힌트 없음) 검증 -> 기준 -> v5d 되묻기+14단계 -> 런타임 조각 -> g3 요청 고친 4문제.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
$pids = "$base\experiments\round43\pids.txt"
while (-not ((Get-Content $log -Tail 2) -match 'h4 g4 hidden keep think s9001')) { Start-Sleep 10 }
Stop-Process -Id 32148, 9000, 32588 -Force -ErrorAction SilentlyContinue
Start-Sleep 3
$n = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'run_hc_g4_think_s9001' }
foreach ($x in $n) {
  Get-CimInstance Win32_Process -Filter "ParentProcessId=$($x.ProcessId)" | ForEach-Object { "killed child $($_.ProcessId) $($_.Name)" | Add-Content $pids; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  "killed node $($x.ProcessId)" | Add-Content $pids; Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue
}
Start-Sleep 5
Log 'g5: old queue stopped (h4/h5/h6 skipped); validate g5'
Set-Location "$base\demo"
& python validate_scenarios5.py *>> $log
Log 'g5: validation done'
Set-Location $fw
$keep = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'; $env:POLY_MODEL_FILE = $keep
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
$env:POLY_HIDE_FILES = '^Assets/Editor/'
Log 'g5a baseline s8001'
& node run_scenarios.js --set g5 --tries 1 --seed0 8001 --out run_g5_base --ver g5_base *> run_g5_base.out
$env:POLY_MAX_STEPS = '14'; $env:POLY_MULTI_NAG = '1'
Log 'g5b multinag steps14'
& node run_scenarios.js --set g5 --tries 1 --seed0 8001 --out run_g5_multi --ver g5_multi *> run_g5_multi.out
Remove-Item Env:POLY_MULTI_NAG, Env:POLY_MAX_STEPS -ErrorAction SilentlyContinue
$env:POLY_SLICE = '1'
Log 'g5c slice'
& node run_scenarios.js --set g5 --tries 1 --seed0 8001 --out run_g5_slice --ver g5_slice *> run_g5_slice.out
Remove-Item Env:POLY_SLICE -ErrorAction SilentlyContinue
Log 'g3 fix4'
& node run_scenarios.js --set g3 --names asset_coin_value_zero,asset_potion_heal_zero,scene_spikes_dmg_zero,scene_gravity_zero --tries 1 --seed0 8001 --out run_h_g3_fix4 --ver h_g3_fix4 *> run_h_g3_fix4.out
Log 'G5 DONE'
