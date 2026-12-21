# Round22

Only experiments/round22 is being modified. Model IQ2_M unchanged.
Protocol: PROTOCOL.md. 20 cases frozen in cases.json.
Golden 20/20 pass, initial errors detected 20/20 using Unity Mono references.
Completed both arms through attempt3 with reviewed Unity checks.
Baseline first 8/20, final 11/20 (5/6, 3/6, 2/4, 1/4).
Improved first 10/20, final 12/20 (4/6, 4/6, 3/4, 1/4).
No running experiment processes. Results: RESULTS.md and summary.json.
run.py prepare/check commands and infrastructure corrections: PROTOCOL.md.
Environment failures retained: sandbox license/WMI stall; early net9 reference
assemblies incompatible with Unity Math loading. All final candidates must use
Unity 4.8-api references. Earlier reports/logs retained with pre_unity_refs names.
Before attempt2 in both arms, corrected compiler output to UTF-8 English;
unchanged compile-failing sources recompiled for readable diagnostics only.
