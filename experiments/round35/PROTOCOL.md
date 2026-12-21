# Round 35 — broader repair comparison (planned; not yet run)

## Question
Does a structured diagnosis and retry workflow help the same local model complete previously unused Unity code-repair tasks, compared with the existing direct-repair workflow?

## Comparison
- Compare direct repair against requirement decomposition, source inspection, candidate repair, and a retry that explicitly compares the actual failure and previous candidate. Use the same model, source, tools, maximum model calls, output limits, and execution checks in both arms. Count every call, including diagnosis and selection; do not share model-produced decisions between arms.
- Supply only task requirements, applicable source, and actual tool or test feedback. Keep reference fixes and hidden test code out of prompts. Do not add a task-specific answer rule.
- Rotate arm order across tasks. Freeze tasks, checks, budgets, and scoring before running either arm. A case passes only when compilation, all task checks, and change-scope checks pass. Preserve raw prompts, answers, diagnostics, runtime, and token counts.
- Use new regression injections into copies of real project code. Verify that the unmodified reference passes and each injected regression fails before evaluating candidates. Do not present injected regressions as defects in the original games.
- Include multiple feature types, a multi-file task, and code from at least two independent game projects where feasible. The null issue is not the sole focus. Record any departures before running, and do not claim independent holdout status for tasks influenced by observed model results.
- Restore project copies after each candidate. Never apply candidate edits to the original game project. Limit execution to reviewed candidate code and isolated project copies.

## Reporting
Report per-case first-attempt and final success, invalid or unchanged edits, calls, tokens and elapsed time, along with diagnostic and scope failures. Small samples cannot establish general model superiority. If the structured method does not improve outcomes, the next comparison should test model/quantization under the same workflow rather than add a one-off rule. This experiment compares workflows; it cannot alone identify a model-size or quantization bottleneck.

## Frozen pilot execution
Six newly injected cases use exact method text from Dalmaru and TinyHarvest, embedded in small, adapted C# wrappers. They cover state reset, table lookup, ordering, wraparound and bit counting. They do not cover full-project navigation, interaction with real components, multiple files, UI or gameplay. Their simplicity and overlapping feature types limit generalization. Task identifiers, tests, reference methods and source hashes are in cases.json. The originals are unchanged.

Each arm receives the same supplied wrapper and target request, a single old/new patch per call, temperature zero, seed 42, up to 512 output tokens and at most two calls. Direct uses the existing repair instruction; structured adds a self-check and retry instruction in the same call, without a separate analysis call. Both get actual test or tool feedback before their optional second call. Original API and method scope are checked by the existing Roslyn tool. Exact input text token counts are captured by the existing tokenizer. Both modes use the same six cases and model; the structured prompt is longer. All candidates are compiled against Unity Mono references, then loaded into an isolated Unity Editor test project. This is not a test of complete game-project compilation.

The reference and injected candidates must respectively pass and fail the checks before generating model candidates. Control and structured modes are run in fixed order, not rotated; time comparisons cannot establish speed differences. No task-specific repair rules or test data appear in model prompts. No task tests or resulting model outputs were inspected before defining the two prompts.
