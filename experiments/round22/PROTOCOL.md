# Round22 frozen protocol

Created before first model results were inspected. Same unmodified IQ2_M model,
SHA256 a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7.
20 tasks: 6 reused single-file development tasks, 6 new single-file evaluation
tasks, 4 new easy two-file tasks, 4 reused two-file tasks (one derived from MIT
MorBreaker). New tasks are small human-authored fixtures, not a representative
sample of user projects. No training or weights changes.

Both arms get identical requirements and initial files, deterministic temperature
0/seed42, 4096 context, 2048 generated tokens, Vulkan1/all GPU layers, reasoning
off. Baseline is a simple full-file JSON request, not an exact round21 replay.
Improved adds general instructions to inspect members/calls, preserve APIs and
data, avoid duplicate declarations and resolve namespaces. Policy is stored in
each run/config.json. Neither arm receives reference source or test source.
Both arms get at most three retries with actual failed checks and the last
candidate; passed tasks are carried without regeneration. All raw responses,
compiler logs, prompts, elapsed generation+compile time and runtime token metrics
are preserved. Strict JSON; no code correction or answer extraction by guessing.

Review every generated C# file before executing candidates in Unity. A compiler
pass is pending_review, never a behavioral pass. Unity uses a separate round22
project, loads each compiled candidate assembly and executes named reflection
checks. Game objects in the movement task are exercised in Edit Mode. No player
build, Play Mode gameplay, rendering, browser or visual correctness claim.
No changes to original projects, prior experiment fixtures or model.

Report per-group first-pass and cumulative pass after 1/2/3 retries, conversion
of failures, identical-error repetition, regressions/new errors, calls, time and
tokens. Old tasks are development data. Do not tune this policy on new evaluation
results and still describe the same tasks as held out.

Commands (from repository root):

    python experiments/round22/setup.py
    python experiments/round22/run.py prepare --run experiments/round22/runs/golden --mode golden
    python experiments/round22/run.py check --folder experiments/round22/runs/golden/attempt0 --reviewed
    python experiments/round22/run.py prepare --run experiments/round22/runs/initial --mode initial
    python experiments/round22/run.py check --folder experiments/round22/runs/initial/attempt0 --reviewed
    python experiments/round22/run.py prepare --run experiments/round22/runs/baseline --mode baseline
    python experiments/round22/run.py prepare --run experiments/round22/runs/improved --mode improved

After reading generated source, check each attempt with --reviewed. Then prepare
the next attempt with the same --run/--mode and --attempt 1, 2, or 3. Existing
attempt folders are never overwritten. setup refuses to overwrite fixtures.
All attempts remain review gated; a fully autonomous single-command agent is
not implemented or measured by this experiment.

## Infrastructure corrections during execution

Before model behavior checks, golden candidates exposed that .NET 9 reference
assemblies could compile System.Math calls that Unity Mono could not load.
Unchanged candidates were recompiled against Unity Mono 4.8-api. Golden then
passed 20/20 and initial defects were detected 20/20. Pre-correction evidence is
retained and excluded from performance counts.

During first retry, compiler messages were found to contain replacement
characters from decoding the compiler's local-codepage Korean output as UTF-8.
Both arms' first retry used those damaged diagnostics. Before second retry,
unchanged compile-failing candidates from attempt1 are recompiled with
-utf8output -preferreduilang:en-US. Status must remain compile_fail. Old logs
and reports are retained. Both arms' second/third retries use readable English
diagnostics. This is an unplanned harness repair and must be disclosed when
interpreting gains across retry counts; it is not model learning or a pristine
comparison of retry count alone. Generation policy and evaluation cases remain
unchanged.
