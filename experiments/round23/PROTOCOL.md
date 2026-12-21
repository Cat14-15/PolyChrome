# Round23 frozen protocol

No model training, weight changes or production project modifications. Scope is
round23 only. Reuse round22 compiler/Unity checker, fixing its HERE to round23.
Unity batch tests run in round23/project; old experiments remain untouched.

Main comparison: 24 tasks, 20 reused development tasks plus 4 new authored
three-file evaluation tasks (shipment, combat, pricing, forwarding). Full-file
JSON vs Roslyn declarations/call edges/error target IDs + constrained body edits.
This compares a mechanism bundle, not an ablation identifying each component.
Both arms receive current English compiler errors from the start and the same
requirements, model, temp0/seed42/4096 context/2048 max tokens/Vulkan1/all layers.
Both get one actual-error retry on failures only; passed cases are carried.
No policy tuning on evaluation results. No use of reference/test source in input.

Patch engine permits only replacements of existing method/constructor bodies
and insertion of explicitly private helper fields/methods into named classes.
Public signatures, properties, field initializers and all other bytes are outside
the editable spans. Strict unique target IDs, valid C# syntax and <=4000 edit
characters/12 edits. It never inserts a task-specific solution. Scope violations,
malformed JSON and no-op patches are failures. Roslyn spans use UTF-16 offsets.
The mechanism analyzes supplied copies, not arbitrary project discovery.

Development-only schema amendment: the first nested-array patch pilot was stopped
after health, inventory, cooldown, vector and score (all reused development tasks).
Four responses failed format/scope; vector compiled but was not executed. A sixth
generation was interrupted. No new three-file patch task had run. Evidence stays
in runs/patch_pilot_nested and is excluded from the main comparison, with pilot
cost separately disclosed. The main patch schema is now the simpler flat object
{"target_id":"C# code"}, preserving strict duplicate/scope rejection. This is a
development-data interface revision, not repairing individual model responses.

Second development-only amendment: the flat-object pilot was stopped after all
12 reused single-file tasks, before any new three-file patch task. The model
still omitted braces or returned non-private helper declarations. The final
main mechanism uses llama-cli --json-schema-file to restrict keys/value types,
and body values contain statements; the patcher supplies the outer braces.
Both pilots remain unexecuted and outside main success counts; their calls/time
are disclosed separately. No response is repaired by guessing. Nested control
flow syntax and semantic correctness still require validation. This final policy
is frozen for main full/patch comparison and all four language controls.

Backend correction before main patch inference: this llama-cli applies output
grammar to its forced Qwen assistant prefix. Direct --json-schema-file, also
with --skip-chat-parsing, failed sampler initialization and returned no answer.
The failed batch is in runs/patch_backend_failure and excluded from model scores.
The final adapter expresses allowed ID/string mappings in output.gbnf, accepting
the fixed forced Qwen prefix before requiring JSON. --grammar-file with
--skip-chat-parsing passed backend_smoke_prefix with {"probe":"ok"}. Duplicate
keys and C# syntax remain separately validated. Sampler errors now abort batches.
This adapter is specific to the current model/template. Final patch and language
arms all use this same working backend. The earlier JSON-schema wording describes
the planned mechanism; GBNF is the verified implementation of that constraint.

Fixture corrections before any round23 model evaluation: pair_event explicitly
requires safe null-source handling; cooldown tests instance independence; vector
tests negative delta. This prevents counting known under-tested behavior as full
correctness. Both arms use these changes, so round22 totals are historical only.
All golden/initial fixtures must be validated in Unity first.

Language controls: health, approach, pair_state, event, chosen before results.
Use patch-English results from main arm; compare Korean requirements directly
and Korean -> same-model automatic English translation -> patch. General protocol
and source/API identifiers stay English in all arms; only requirement language
varies. No retries for language controls. Manually inspect translation omissions
without correcting the text used by the solver. This is a four-case pilot, not
proof about every language/model, nor an installed global translation feature.
Human-authored paired Korean requests are in cases.json. Extra translation model
calls/time are reported. User explanations/reports remain Korean; C# stays C#.

Every generated candidate is reviewed before Unity execution. Record source/raw
output, graph/targets, accepted edits/rejections, compiler/Unity results, calls,
time, response characters. Correctness is Edit Mode behavior of small fixtures;
no player build, rendering, browser or full original game validation is claimed.

Reproduction:

    cd experiments/round23/analyzer
    dotnet build Analyzer.csproj --ignore-failed-sources -v:q
    cd ../../..
    python experiments/round23/setup.py
    python experiments/round23/run.py prepare --run experiments/round23/runs/golden --mode golden
    python experiments/round23/run.py check --folder experiments/round23/runs/golden/attempt0 --reviewed

Repeat prepare/check for initial, full and patch. Review source before --reviewed.
For full/patch failures use --attempt 1 with the same --run and --mode. Run ko and
translated for language controls (attempt0 only). setup and attempts refuse
overwrites. Analyzer SDK is pinned locally to installed 9.0.312, no new packages.
