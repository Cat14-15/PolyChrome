# Fourth pilot: training diagnostics and held-out tasks

This diagnostic uses six manually authored training examples, three separate but related validation examples, three epochs, LoRA rank 4 and learning rate 0.0002. The first three pilots used one pass at 0.00001; data, step count and learning rate changed together, so causes cannot be isolated. The nine examples compile in the standalone Unity 6000.5-reference Roslyn check under `training/round4-check/`, but were not run in Unity. Settings and per-example losses: `../round4-20261116T081734Z/run.json`.

Mean per-example training loss fell from 0.5807 to 0.2937; validation loss fell from 0.9367 to 0.5890. Validation contains only three hand-authored examples with patterns similar to the training set. These measures demonstrate a change in next-token likelihood on these examples; they do not establish general Unity skill improvement.

Compared with original NF4 outputs on the same seven Unity cases, manual static review:

- health: pass, as baseline.
- trigger_once: fail; `OnTriggerEnter` is now correct, but it destroys instead of disabling and has no once guard. Baseline used the wrong callback and also destroyed.
- null_fix: pass, as baseline.
- angle: fail; ignores targets directly ahead/behind for which x is zero, and can overshoot. Baseline also failed.
- coroutine: fail; non-generic `IEnumerator` lacks `using System.Collections`, and standalone compilation fails. Baseline passed static review.
- inventory: fail; `Dictionary` lacks `using System.Collections.Generic`, and standalone compilation fails. Baseline passed static review.
- scene_guard: pass, as baseline.

Thus the number meeting these manual checks fell from 5/7 to 3/7; sample size is very small and no Unity Editor or play-mode testing was done. The fourth-run responses were individually compiled with Roslyn using Unity 6000.5 and .NET 9 reference assemblies: coroutine and inventory failed, other five compiled (`*.compile.log`). The three held-out HTML responses remained correct; no HTML unlearning training was performed. The result demonstrates a practical regression under this particular setup, not that all higher-learning-rate training fails.
