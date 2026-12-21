param([Parameter(Mandatory=$true)][int]$TrainingProcessId)
$ErrorActionPreference='Stop'
$runner=Get-Process -Id $TrainingProcessId -ErrorAction Stop
$runner.WaitForExit()
$progress=Get-Content -Raw -LiteralPath 'experiments/round42/runs/lora/progress.json' | ConvertFrom-Json
if ($progress.status -ne 'completed' -or !(Test-Path -LiteralPath 'experiments/round42/runs/lora/adapter/adapter_config.json')) { throw 'First training phase incomplete' }
& .\.venv-training\Scripts\python.exe experiments\round42\train_phase2.py --mode lora
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
foreach ($mode in @('base','lora','lora_phase2')) {
  & .\.venv-training\Scripts\python.exe experiments\round42\evaluate_loss.py --mode $mode
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
foreach ($mode in @('base','lora','lora_phase2')) {
  & .\.venv-training\Scripts\python.exe experiments\round42\evaluate_benchmark.py --mode $mode
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
foreach ($mode in @('base','lora','lora_phase2')) {
  & .\.venv-training\Scripts\python.exe experiments\round42\evaluate_feature.py --mode $mode
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
& .\.venv-training\Scripts\python.exe experiments\round42\targeted_probe.py generate --phase2
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& .\.venv-training\Scripts\python.exe experiments\round42\evaluate_multifile.py --mode lora_phase2
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& .\.venv-training\Scripts\python.exe experiments\round42\export_q6_adapter.py
exit $LASTEXITCODE
