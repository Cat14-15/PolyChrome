# SPEC: 수정 작업 속도. e128b05(전문가 128 섞어 고름) nc24 기준으로 MTP / n-gram / 둘 다.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_spec.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $base; $env:Q4_DEV = 'CUDA0'
$m = "$q4\prune\keep-e128b05-00001-of-00002.gguf"; $src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024'
$cfg = [ordered]@{
  'e128_mtp2'          = @($m, "-ncmoe 24 $F --spec-type draft-mtp --spec-draft-n-max 2")
  'e128_mtp2_ngs'      = @($m, "-ncmoe 24 $F --spec-type draft-mtp,ngram-simple --spec-draft-n-max 2 --spec-ngram-simple-size-n 8 --spec-ngram-simple-size-m 32")
  'e128_ngs'           = @($m, "-ncmoe 24 $F --spec-type ngram-simple --spec-ngram-simple-size-n 8 --spec-ngram-simple-size-m 32")
  'e128_mtp2_ngmod'    = @($m, "-ncmoe 24 $F --spec-type draft-mtp,ngram-mod --spec-draft-n-max 2 --spec-ngram-mod-n-match 12 --spec-ngram-mod-n-min 8 --spec-ngram-mod-n-max 32")
  'e128_mtp2_ngmapk'   = @($m, "-ncmoe 24 $F --spec-type draft-mtp,ngram-map-k --spec-draft-n-max 2 --spec-ngram-map-k-size-n 8 --spec-ngram-map-k-size-m 32")
  'base_mtp2'          = @($src, "-ncmoe 28 $F --spec-type draft-mtp --spec-draft-n-max 2")
}
foreach ($k in $cfg.Keys) {
  $r = & python experiments\flywheel\q4_speed2.py "$cuda\llama-server.exe" $cfg[$k][0] $cfg[$k][1].Split(' ') 2>&1 | Out-String
  Log "$k : $(($r -split "`n" | Select-String 'load_secs|task|edit:|EXIT|rror') -join ' | ')"
}
Log 'SPEC DONE'
