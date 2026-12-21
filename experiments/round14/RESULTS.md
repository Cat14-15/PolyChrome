# Round 14: multi-file Unity repairs

## Data and provenance

`training/round14_train.jsonl` contains five original synthetic examples authored for this experiment. Each asks for two complete C# files in JSON. Their reference corrections compile and pass eleven focused edit-mode checks in the isolated Unity 6000.5.0f1 project `unity_train14/` (`unity_train14_check.log`). The intentionally broken training inputs were also checked separately: four fail standalone compilation and one compiles but has incorrect behavior (`training/round14_input_checks/`). Five examples are a pipeline pilot, not a sufficient real-world training dataset.

Four held-out two-file tasks are in `experiments/round14/holdout.jsonl`: three original synthetic tasks (event subscription, key and door, movement) and one adapted real-project task (level data). None of these exact prompts or reference answers was used for training. Some concepts overlap with prior experiments, and four tasks do not establish general performance. Golden reference answers pass all four focused Unity edit-mode checks in the separately created `unity_holdout14/` project (`unity_holdout14_reference_complete.log`). The checks do not exercise a complete game, runtime physics, scene interactions, or a file-editing agent.

The level task adapts `Assets/Scripts/LevelTable.cs` from [KingMordas/mor-breaker](https://github.com/KingMordas/mor-breaker), commit `a61bc6354c78fb396dc44ee69a1c419484103504`, MIT License, copyright 2026 KingMordas. The source archive and license are retained under `experiments/round14/external/` and `experiments/round14/reference/`. An index error was deliberately inserted in the copied source and the second file `LevelProbe.cs` was authored for this test. This is not a reported bug in the source project. The original project specifies Unity 6000.4.11f1; only the copied code was tested in the separate 6000.5.0f1 project. The full original game project was not opened, changed or tested.

## Training and matching inference

QLoRA was trained on the verified Hugging Face checkpoint in NF4 for three passes, LoRA rank 4, learning rate 0.00005, seed 42. Run `training/runs/round14-20261116T153629Z/run.json`: mean per-example training loss 0.3336 -> 0.2787; earlier, unrelated three-example validation loss 0.9367 -> 0.9225. Neither loss demonstrates real-world performance improvement. Training took 337.23 seconds and reported peak PyTorch allocated GPU memory 14,004,894,720 bytes; dedicated/shared placement was not separately measured.

The LoRA adapter was converted with the b12428 converter to `training/runs/round14-20261116T153629Z/adapter.gguf`, 1,116,832 bytes, SHA-256 `db1fc5377ece4f044bbf7c4ca79b19fcd8a2b9f10cafa9640cd91b1e34f759ab`. The same IQ2_M GGUF, same prompts and same inference settings were used without/with the separately loaded adapter. Original model files were preserved. This is an empirical evaluation of an NF4-trained adapter on IQ2_M, not an assumption the quantizations are identical.

## Results

Original outputs: `logs/baseline-20261116T154727Z/`; adapted outputs: `logs/baseline-20261116T154831Z/`. Each model returned parseable JSON with the requested filenames for all four tasks, but neither completed any task:

| Task | Original IQ2_M | With 14th adapter |
|---|---|---|
| event | standalone compilation fails | standalone compilation fails |
| door | standalone compilation fails | standalone compilation fails |
| move | compiles, Unity check fails negative-speed setting | same |
| level | compiles, Unity check fails level-2 row count | same |

For event and door, code that failed the preliminary standalone Roslyn compilation was replaced by inert placeholders before starting Unity, so their Unity behavior was not run. `unity_check_*/result.json` marks this `not_run`; missing-class messages in the combined Unity log are expected and are not Unity compilation of the rejected source. For move and level, the generated files were staged together and actually ran in Unity 6000.5. The reference-data assertions were strengthened after initial checks to include all hit-point arrays; golden tests and all model checks were rerun, with initial logs retained in `unity_check_*_initial`. The original baseline result's earlier note said all tasks were synthetic; the final rerun corrects this to three synthetic and one adapted real-project task.

## Post-hoc diagnostic retry

As a separate, post-hoc test, the 14th adapter received its actual standalone compiler diagnostics for the event task and the actual Unity failure message for the level task, and was allowed one retry each (`logs/baseline-20261116T155202Z/`). Event still failed standalone compilation and level still failed the Unity row-count check. The two other tasks were intentionally not run during this retry. This is not evidence that all possible agent-repair approaches fail, and it is not part of the original one-shot comparison.

Conclusion: the independent, small multi-file evaluation and the QLoRA-to-IQ2 execution workflow ran successfully, but both original and adapted models scored 0/4 under these checks; no performance improvement was observed. The requested larger set of real-world, licensed project repair examples has not yet been assembled, and the complete original game was not tested. Do not infer broad model competence or game development readiness from this small trial.

A separate MIT Unity game repository was downloaded as a future training candidate, distinct from the evaluation source. It was not used in this training run and has not yet been built or transformed into validated examples; its Unity version is newer than the current editor. Details and license caveats are in `experiments/round14/DATA_SOURCES.md`.
