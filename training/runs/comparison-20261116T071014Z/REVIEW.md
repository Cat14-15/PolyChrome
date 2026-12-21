# First adapter pilot: manual review

Four draft Unity examples were used for one specialization pass and four HTML facts for a separate gradient-ascent pilot. Each ran four steps. These are smoke tests, not sufficient training datasets. See the two `run.json` files for parameters and reported peak memory.

The same original checkpoint and Transformers NF4 quantization were used for each comparison, with greedy generation and up to 768 output tokens. The held-out probes were three Unity cases (health, trigger_once, null_fix) and three HTML questions. Answers are saved in this folder. A fourth condition, simultaneously applied adapters combined via PEFT `cat` with weights 1 and 1, is in `../comparison-20261116T071817Z/`; this is not sequential retraining.

- Base: health and null_fix meet the specified checks on static review; trigger_once uses nonexistent `OnTriggerEnter3D` and destroys the object rather than disabling it. All three HTML answers are correct.
- Unity adapter: all three Unity answers are identical to the base; HTML answers remain correct.
- HTML gradient-ascent adapter: the health and null_fix answers are identical to base; trigger_once has a cosmetic initialization change but the same defects. All HTML answers remain correct.
- Combined adapters: health and null_fix match base; trigger_once retains the same defects; all HTML answers remain correct.

No improvement on these Unity checks and no successful forgetting on these three HTML checks was observed. This does not establish broader performance, or prove knowledge is absent or retained under all circumstances. Code was manually inspected, not compiled or executed in Unity for this comparison. Model quantization/backend differs from the original GGUF tests; comparisons are only within this NF4 run. The HTML forget training set is separate from the three HTML probes, and the Unity training set is separate from these Unity probes.

Both training runs report PyTorch peak allocated GPU bytes of 14,004,894,720 on a machine whose GPU has 8 GB dedicated VRAM. The allocation figure alone does not reveal the dedicated/shared placement; actual dedicated and shared memory usage was not separately measured.
