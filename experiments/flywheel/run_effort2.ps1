# 12-07 이어서: 중간은 끝난 7개를 건너뛰고 나머지, 그다음 높음 전체. (12-06 밤: 생각 3단계 재설계 확인.) g6 s8001, 씬 규칙 켬. 낮음(단계16)=14/16 179s 는 run_g6_scene_s8001.
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
$log = "$fw\run_g4.log"; function Log($m) { "$(Get-Date -Format s) $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU -b 1024 -ub 1024 --spec-type draft-mtp --spec-draft-n-max 2'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_EXTRA_TOKENS = '600'; $env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_NO_KV = '1'
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"
$env:POLY_SCENERULE = '1'
foreach ($e in @(@{n='medium';s='18';o='medium2';k='asset_arrow_stack_one__asset_coin_value_zero__health_args_swapped__scene_checkpoint_disabled,asset_arrow_stack_one__coin_value_ignored__iframes_never__scene_gravity_zero,asset_arrow_stack_one__hazard_every_frame__iframes_never__jump_ground_inverted,asset_arrow_stack_one__heal_unclamped__hud_no_unsub__scene_gravity_zero,asset_arrow_stack_one__heal_unclamped__jump_ground_inverted__scene_checkpoint_disabled,asset_coin_value_zero__asset_potion_heal_zero__heal_unclamped__scene_groundmask_empty,asset_coin_value_zero__door_no_key_needed__hazard_every_frame__scene_gravity_zero'}, @{n='high';s='22';o='high';k=''})) {
  $env:POLY_EFFORT = $e.n; $env:POLY_MAX_STEPS = $e.s
  $name = "g6_eff_$($e.o)_s8001"
  $env:POLY_BRIDGE_TIMING = "$fw/bridge_timing_$name.jsonl"
  Log "$name start"
  & node run_scenarios.js --set g6 --tries 1 --seed0 8001 --out "run_$name" --ver "$name" --skip "$($e.k)" *> "run_$name.out"
  Log "$name done"
}
Log "EFFORT DONE"
