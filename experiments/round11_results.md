# Round 11: partial CPU offload for lower GPU usage

This is inference-layer placement, not further model compression or training. The same Qwen3.5-9B-UD-IQ2_M GGUF and 0.8B GGUF, llama.cpp b12428, Vulkan1, context 2048, `--models-max 1`, and the same three sequential prompts (9B -> 0.8B -> 9B) were used. The configured GPU-layer limit applies to both models. `auto` and `16` were tested in order auto/16/16/auto; `8` was an additional single exploratory trial. The 9B model has 32 transformer layers, but runtime placement also involves other tensors and buffer types, so the setting is not an exact percentage of all memory.

| GPU layer setting | Trials | Sampled peak total GPU MiB | 9B return request seconds |
|---|---:|---:|---:|
| auto | 2 | 3462, 3462 | 7.158, 6.786 |
| 16 | 2 | 2083, 2083 | 11.372, 9.817 |
| 8 | 1 | 1417 | 12.375 |

In these samples, 16 saved 1379 MiB (39.8%) and 8 saved 2045 MiB (59.1%) compared with auto. The average 9B return request for 16 was about 52% slower than auto. The 8-layer single run was about 78% slower than the auto average; one run is not a reliable estimate. Each request time includes model load, prompt processing and complete generation; this is not isolated swap latency. 1-second `nvidia-smi` samples are total GPU use and can miss transient peaks or include other processes. The figures say nothing definitive about memory on an integrated-GPU target machine.

The logged sum of worker RSS is a Windows working-set observation, not total system RAM or private memory; shared/file-backed pages and GPU driver behavior prevent inferring the actual RAM increase from it. Compare worker sums only as rough context: auto 3389–3391 MiB, 16 3508–3542 MiB, 8 3560 MiB. Dedicated/shared GPU memory and total system peak were not separately measured. The same `-ngl` setting also affects the 0.8B model, so its performance and output are a confound.

Both 9B smoke-question responses were text-identical between auto, 16 and 8 in these trials, including the incorrect answer for Unity Update. The 0.8B research answer changed with placement. Two questions do not demonstrate that quality is generally unchanged; no fresh Unity task suite or actual agent evaluation was run.

Logs: `logs/round11-1-gpuauto-20261116T110702Z/`, `logs/round11-2-gpu16-20261116T110725Z/`, `logs/round11-3-gpu16-20261116T110755Z/`, `logs/round11-4-gpuauto-20261116T110824Z/`, `logs/round11-extra-gpu8-20261116T110926Z/`. No OOM was observed. Results do not establish that all models or tasks can be compressed repeatedly without cost.
