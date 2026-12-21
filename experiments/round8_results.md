# Round 8: one-model versus two-model residency

This experiment compares llama.cpp b12428 router `--models-max 1` and `--models-max 2` with the same local Qwen3.5 9B and 0.8B Q4_K_M files, Vulkan1, context 2048, and three sequential prompts: 9B, 0.8B, 9B. Four trials were run in the order 1, 2, 2, 1. These are two untrained general models, not specialized heads. Each trial starts a new router; model files may already be in the OS disk cache. These are sequential requests, not simultaneous inference.

| Trial | Residency limit | Sampled peak global GPU memory (MiB) | First 9B request (s) | 0.8B request (s) | Return to 9B request (s) | Maximum sampled workers |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 5268 | 7.463 | 5.420 | 10.224 | 1 |
| 2 | 2 | 5938 | 8.261 | 27.736 | 0.773 | 2 |
| 3 | 2 | 5938 | 10.241 | 3.334 | 0.788 | 2 |
| 4 | 1 | 5268 | 8.679 | 4.487 | 7.908 | 1 |

In this small run, the sampled peaks differ by 670 MiB, about 11.3% of the two-model peak. The final 9B request took 7.908–10.224 seconds when 9B had to be reloaded and 0.773–0.788 seconds while it remained loaded. Times are whole response times including any load, prompt processing and generation, not isolated swap time. One two-model 0.8B request took 27.736 seconds; its cause is not established. All requests finished and reported expected loaded-model statuses. The 1-second global `nvidia-smi` samples may miss brief peaks and include other GPU users; they do not identify per-process dedicated/shared memory. Worker RSS sums are recorded in JSON but can double-count shared pages and are not total system RAM. No OOM occurred in these four trials, which does not establish reliability on the target desktop or with larger models.

Logs: `logs/round8-1-max1-20261116T100653Z/`, `logs/round8-2-max2-20261116T100721Z/`, `logs/round8-3-max2-20261116T100803Z/`, and `logs/round8-4-max1-20261116T100823Z/`. Each contains raw request outputs, model status snapshots, sampled memory and server logs. The process-level comparison does not assess model quality, RAG, task routing, agent behavior, parallel throughput, or scaling to two larger models.
