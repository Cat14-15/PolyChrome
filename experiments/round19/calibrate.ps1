$ErrorActionPreference = 'Continue'
foreach ($start in @(0,4,8,12,16,20,24,28)) {
 $group = "$start-$($start+3)"
 $model = if ($start -eq 8 -or $start -eq 24) { "experiments/round18/iq2-remove-$group.gguf" } else { "experiments/round19/iq2-remove-$group.gguf" }
 if (-not (Test-Path -LiteralPath $model)) {
  $layers = "$start,$($start+1),$($start+2),$($start+3)"
  & runtime/llama-quantize.exe --prune-layers $layers models/Qwen3.5-9B-UD-IQ2_M.gguf $model COPY *> "experiments/round19/prune-$group.log"
  if ($LASTEXITCODE -ne 0) { throw "Pruning failed $group" }
 }
 foreach ($domain in @('unity','other')) {
  & runtime/llama-perplexity.exe -m $model -f "experiments/round18/domain_probe/$domain.txt" -c 512 --chunks 2 -ngl all --device Vulkan1 --fit off *> "experiments/round19/$group-$domain-ppl.log"
  if ($LASTEXITCODE -ne 0) { throw "PPL failed $group $domain" }
 }
 Write-Output "completed $group"
}

