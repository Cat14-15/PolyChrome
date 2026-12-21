# SPEC2: ngram-mod 설정 다듬기 + 원본 모델에도.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_spec.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $base; $env:Q4_DEV = 'CUDA0'
$m = "$q4\prune\keep-e128b05-00001-of-00002.gguf"; $src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp,ngram-mod --spec-draft-n-max 2'
$cfg = [ordered]@{
  'mod_m12_4_32'   = @($m, "-ncmoe 24 $F --spec-ngram-mod-n-match 12 --spec-ngram-mod-n-min 4 --spec-ngram-mod-n-max 32")
  'mod_m8_8_32'    = @($m, "-ncmoe 24 $F --spec-ngram-mod-n-match 8 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 32")
  'mod_m16_8_48'   = @($m, "-ncmoe 24 $F --spec-ngram-mod-n-match 16 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 48")
  'mod_m12_8_64'   = @($m, "-ncmoe 24 $F --spec-ngram-mod-n-match 12 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 64")
  'mod_default'    = @($m, "-ncmoe 24 $F")
  'mod_m12_8_32_r' = @($m, "-ncmoe 24 $F --spec-ngram-mod-n-match 12 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 32")
  'base_mod'       = @($src, "-ncmoe 28 $F --spec-ngram-mod-n-match 12 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 32")
}
foreach ($k in $cfg.Keys) {
  $r = & python experiments\flywheel\q4_speed2.py "$cuda\llama-server.exe" $cfg[$k][0] $cfg[$k][1].Split(' ') 2>&1 | Out-String
  Log "$k : $(($r -split "`n" | Select-String 'load_secs|task|edit:|EXIT|rror') -join ' | ')"
}
Log 'SPEC2 DONE'
