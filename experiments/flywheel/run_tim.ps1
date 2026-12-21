# TIM: Unity 도구 시간 재기(원본 keep, g5 4문제, 브리지 시간 기록).
$ErrorActionPreference = 'Continue'
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'; $fw = "$base\experiments\flywheel"; $q4 = "$base\models\qwen4"
Set-Location $fw
$F = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$base\runtime_b12977_cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$env:POLY_MODEL_FILE = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$env:POLY_LLAMA_EXTRA = "-ncmoe 28 $F --reasoning on --reasoning-effort low --reasoning-budget 512"; $env:POLY_EXTRA_TOKENS = '600'
$env:POLY_HIDE_FILES = '^Assets/Editor/'; $env:POLY_BRIDGE_TIMING = "$fw\bridge_timing.jsonl"
& node run_scenarios.js --set g5 --names asset_coin_value_zero__respawn_health_stale__scene_checkpoint_disabled,coin_value_ignored__door_no_key_needed__scene_potion_not_trigger,coin_value_ignored__heal_unclamped__hud_no_unsub,coin_value_ignored__jump_ground_inverted__scene_checkpoint_disabled --tries 1 --seed0 8001 --out run_tim --ver tim *> run_tim.out
"TIM DONE" | Out-File "$fw\run_tim.done"
