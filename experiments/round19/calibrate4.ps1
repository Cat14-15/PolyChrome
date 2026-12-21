$ErrorActionPreference = 'Continue'
foreach ($group in @('base','0-3','4-7','8-11','12-15','16-19','20-23','24-27','28-31')) {
 $model = if ($group -eq 'base') {'models/Qwen3.5-9B-UD-IQ2_M.gguf'} elseif ($group -eq '8-11' -or $group -eq '24-27') {"experiments/round18/iq2-remove-$group.gguf"} else {"experiments/round19/iq2-remove-$group.gguf"}
 & runtime/llama-perplexity.exe -m $model -f experiments/round18/domain_probe/unity.txt -c 512 --chunks 4 -ngl all --device Vulkan1 --fit off *> "experiments/round19/$group-unity-4chunk-ppl.log"
 if ($LASTEXITCODE -ne 0) { throw "Failed $group" }
 Write-Output "completed $group"
}
