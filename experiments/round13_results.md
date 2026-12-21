# Round 13: Unity repair adaptation and IQ2_M comparison

## Training data and adapter

Ten original Unity repair examples were used: the four earlier examples whose seven focused Unity checks passed (`unity_eval_checks.log`), and six additional examples whose eleven focused Unity edit-mode checks passed (`unity_eval_round13_train_retry.log`). The first execution of the new test harness failed due to a test-code type error; this was fixed and the successful rerun is preserved. The training set is `training/round13_train.jsonl`. The examples are manually authored and their tests are narrow; ten examples are not a sufficient real-world training corpus.

The Hugging Face Qwen/Qwen3.5-9B checkpoint revision `c202236235762e1c871ad0ccb60c8ee5ba337b9a` was trained as an NF4 QLoRA adapter with seed 42, learning rate 0.00005, rank 4, and three passes. Run: `training/runs/round13-20261116T150140Z/run.json`. The per-example mean training loss fell 0.2574 -> 0.1686 and on the three previously used, similar validation examples 0.9367 -> 0.8403. This is not a broad skill measurement. Training took 692.365 seconds and PyTorch reported a 14,004,894,720-byte peak allocation; dedicated versus shared GPU memory was not separated.

The adapter was converted using the matching b12428 llama.cpp converter to `training/runs/round13-20261116T150140Z/adapter.gguf`, 1,116,832 bytes, SHA-256 `2935778757493f9da560b84063a414b0cf140cc90a4c7cbcbd1ccb2c92b22346`. It was loaded separately with the IQ2_M GGUF using `--lora`; the original model was not modified. The NF4 and IQ2 formats use different inference engines and quantization: compare base versus adapter within each format, not the two formats as an isolated quantization test. The adapter was trained on NF4 and its behavior on IQ2_M is an empirical compatibility test, not proof of equivalent training behavior.

## Held-out Unity checks

Four new exact prompts (`training/round13_holdout.jsonl`) were not placed in training: trigger, vector speed limit, Rigidbody lookup, and angle wrapping. Some task concepts had appeared in previous experiments and this four-case set is too small for general claims. The tests were checked against authored reference solutions: `unity_eval_round13_golden_final.log`, four passed. Before that, the evaluator itself failed on Unity's special null semantics and was corrected; `unity_eval_round13_golden.log` and `_retry.log` are preserved. The test for more than one revolution was subsequently added and the golden retested; initial results are kept under `unity_check_*_initial`.

All outcomes below are the final revised Unity 6000.5 edit-mode checks, with separate standalone Roslyn compilation first. The trigger test manually invokes the callback and does not simulate physics.

| Format | Variant | trigger | speed limit | Rigidbody lookup | angle wrapping | Passed |
|---|---|---|---|---|---|---:|
| Transformers NF4 | base | fail | pass | pass | pass | 3/4 |
| Transformers NF4 | adapter | fail | pass | pass | pass | 3/4 |
| llama.cpp IQ2_M | base | standalone compile failure | pass | pass | fail | 2/4 |
| llama.cpp IQ2_M | adapter | standalone compile failure | pass | pass | fail | 2/4 |

The NF4 trigger answers compiled but used `OnTriggerEnter3D` and a public setter, so the Unity test failed. Both IQ2 answers failed to compile when they assigned a getter-only Count property; additionally, the responses used the wrong trigger callback. The IQ2 angle answers failed the multi-revolution case added to the test. For standalone compile failures, a placeholder was staged so other cases could be checked; Unity log says the class is missing, not that Unity itself compiled the failing source. Captured original generated source and compiler errors are in the respective `unity_check_*` folders. The IQ2 adapter changes some response text, but no tested outcome improved. No retry or manual correction was counted as a success.

Raw NF4 comparison: `training/runs/comparison-20261116T151408Z/`. Raw IQ2 baseline: `logs/baseline-20261116T151759Z/`; IQ2 with adapter: `logs/baseline-20261116T151849Z/`. Conversion log: `training/runs/round13-20261116T150140Z/adapter-convert.log`. Original Q4/Q3/IQ2 files were retained. The results establish the training, adapter conversion, and fair within-format validation workflow, not a demonstrated Unity performance improvement or final benchmark. No dedicated inference memory or swap-speed comparison was run for the adapter.
