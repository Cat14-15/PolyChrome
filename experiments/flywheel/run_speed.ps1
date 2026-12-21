# SPEED(12-05 14시~): keep 판 속도 비교. 같은 프롬프트(q4_smoke). 35B 한 번에 하나, CUDA0.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"
$log = "$fw\run_speed.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $base; $env:Q4_DEV = 'CUDA0'
$m = "$base\models\qwen4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $srv = "$base\runtime_b12977_cuda\llama-server.exe"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024'
$cfg = [ordered]@{
  'base_nc28_mtp2'   = "-ncmoe 28 $F --spec-type draft-mtp --spec-draft-n-max 2"
  'mtp3'             = "-ncmoe 28 $F --spec-type draft-mtp --spec-draft-n-max 3"
  'nomtp'            = "-ncmoe 28 $F"
  'top6'             = "-ncmoe 28 $F --spec-type draft-mtp --spec-draft-n-max 2 --override-kv qwen4exp.expert_used_count=int:6"
  'top4'             = "-ncmoe 28 $F --spec-type draft-mtp --spec-draft-n-max 2 --override-kv qwen4exp.expert_used_count=int:4"
  'kvq8_nc26'        = "-ncmoe 26 $F --spec-type draft-mtp --spec-draft-n-max 2 -ctk q8_0 -ctv q8_0"
  'nc26'             = "-ncmoe 26 $F --spec-type draft-mtp --spec-draft-n-max 2"
}
foreach ($k in $cfg.Keys) {
  $r = & python experiments\flywheel\q4_smoke.py $srv $m $cfg[$k].Split(' ') 2>&1 | Out-String
  Log "$k : $(($r -split "`n" | Select-String 'load_secs|long:|follow:|EXIT') -join ' | ')"
}
Log 'SPEED DONE'
