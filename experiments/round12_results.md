# Round 12: all-layer GPU request and further quantization

Compared existing 9B `UD-IQ2_M` (3,649,365,216 bytes, SHA-256 `a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7`) against separate `UD-IQ2_XXS` (3,190,613,216 bytes, SHA-256 `570ce2bbc92545cffbcb01df43cba59d86093dadc34c25da9f554d256bc70b91`) from unsloth/Qwen3.5-9B-GGUF at revision `3885219b6810b007914f3a7950a8d1b469d598a5`. XXS saves 458,752,000 bytes, 12.57%. No original model was overwritten, no domain knowledge was removed, and no training was performed.

Four router trials used same prompts 9B -> 0.8B -> 9B and order M/XXS/XXS/M, `--models-max 1`, context 2048, Vulkan1, `--n-gpu-layers all --fit off`. The settings request that all layers be placed on GPU; server logs nevertheless warn that Flash Attention over K/V rows is assigned to CPU. Therefore this does not establish a strictly GPU-only execution. The 1-second samples are whole-GPU usage, may include other processes and miss brief peaks, and are not dedicated/shared memory attribution.

| Trial | Model | Global GPU peak MiB | 9B first response seconds | 9B return response seconds |
|---|---|---:|---:|---:|
| 1 | M | 3462 | 7.633 | 6.278 |
| 2 | XXS | 3025 | 13.114 | 6.653 |
| 3 | XXS | 3025 | 5.778 | 5.943 |
| 4 | M | 3460 | 6.307 | 6.541 |

Sampled peak saving is about 435–437 MiB or 12.6%. Request times include load, prompt and generation; the last M and XXS responses have 25 versus 22 completion tokens. Cache, short prompts and two observations do not support a reliable speed improvement. The first XXS request was 13.114 seconds; keep the outlier. All four router trials completed. Logs: `logs/round12-1-UD-IQ2_M-20261116T112120Z/`, `logs/round12-2-UD-IQ2_XXS-20261116T112142Z/`, `logs/round12-3-UD-IQ2_XXS-20261116T112211Z/`, `logs/round12-4-UD-IQ2_M-20261116T112231Z/`.

Both variants generated answers for the same eight previously used Unity prompts, context 4096, -ngl all, fit off, temp 0, seed 42, max output 2048: M `logs/baseline-20261116T112304Z/`, XXS `logs/baseline-20261116T112439Z/`. Individual standalone Roslyn compilation against Unity 6000.5/.NET 9 references passed 7/8 for M and 3/8 for XXS. Static review under strict requested-output requirements: M passes health, trigger_once, null_fix, coroutine, scene_guard (5/8); fails angle, inventory (missing namespace), list_removal (uninitialized list). XXS passes trigger_once (1/8); null_fix contains correct extractable code but violates 'complete script only' by adding explanation, so if code extraction is permitted it becomes 2/8; health fails requested private read-only state/death-once, coroutine fails compile and lifecycle, angle repeats until output is cut and fails compile, inventory/list_removal/scene_guard fail compile. These are small, reused, single-generation results and not a representative estimate, but the uncompiled answers and repetitive truncated output are concrete warning signs against adopting XXS.

Both generated trigger_once codes were independently placed in an isolated Unity 6000.5 project and passed a focused edit-mode check of non-player/player callbacks and object deactivation (`pickup-unity.log` in each folder, marker `ROUND12_PICKUP_CHECK_PASSED`). The test explicitly invokes the callback and does not simulate the physics engine or prove actual collision events. Other tasks were not run in Unity. The CPU offload from round 11 remains only a possible optional low-VRAM mode; no user-facing toggle has been implemented.

The user's proposed routing combinations remain untested: different specialists and tasks, routing errors, switch frequency and total work time must be measured. Memory savings and longer/shorter requests alone do not establish that a heterogeneous combination is faster or more accurate.
