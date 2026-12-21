# PRUNE(12-05 밤): 모델 수술 1 — 4층 묶음(선형3+어텐션1) 덜어내기. 후보 4개 파일 만들기(디스크/CPU) -> run_nb(PID 808) 끝나면 혼란도(GPU) 비교.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"; $cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_prune.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
$src = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"; $eng = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"
$groups = @{ 'g5' = '20,21,22,23'; 'g6' = '24,25,26,27'; 'g7' = '28,29,30,31'; 'g8' = '32,33,34,35' }
foreach ($g in 'g5', 'g6', 'g7', 'g8') {
  $out = "$q4\prune\keep-$g.gguf"; $o1 = "$q4\prune\keep-$g-00001-of-00002.gguf"; $o2 = "$q4\prune\keep-$g-00002-of-00002.gguf"
  if (-not (Test-Path $o1)) {
    & "$cuda\llama-quantize.exe" --allow-requantize --keep-split --prune-layers $groups[$g] $src $out COPY *> "$q4\prune\keep-$g.log"
    Log "$g made exit $LASTEXITCODE size1 $([math]::Round((Get-Item $o1).Length/1GB,2))"
    if (Test-Path $o2) { Remove-Item $o2; cmd /c mklink /H "$o2" "$eng" | Out-Null; Log "$g engram hardlinked" }
  }
}
while (Get-Process -Id 808 -ErrorAction SilentlyContinue) { Start-Sleep 20 }
Log 'perplexity start'
$P = '--device CUDA0 -ngl 99 -ncmoe 28 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --chunks 16 -t 8'
foreach ($m in @(@('base', $src), @('g5', "$q4\prune\keep-g5-00001-of-00002.gguf"), @('g6', "$q4\prune\keep-g6-00001-of-00002.gguf"), @('g7', "$q4\prune\keep-g7-00001-of-00002.gguf"), @('g8', "$q4\prune\keep-g8-00001-of-00002.gguf"))) {
  $t0 = Get-Date
  $r = & "$cuda\llama-perplexity.exe" -m $m[1] -f "$fw\ppl_agent.txt" $P.Split(' ') 2>&1 | Out-String
  $fin = ($r -split "`n" | Select-String 'Final estimate' | Select-Object -Last 1)
  Log "$($m[0]) : $fin | secs $([math]::Round(((Get-Date) - $t0).TotalSeconds)) | $(($r -split "`n" | Select-String 'prompt eval time|error|failed' | Select-Object -First 2) -join ' / ')"
}
Log 'PRUNE DONE'
