# 12-07 04:30 object.set LayerMask 지원 넣고 groundmask 3개 + 낮음 실패 1개 다시(문법 켬)
# 12-07 03:30 에이전트에 깨짐 방지 문법(CLEAN_GRAMMAR) 넣고 낮음 16개 다시 — 비교 대상 run_g6_scene_s8001(14/16, 179초)
# 12-07 01:55 높음만 다시(앞 실행은 빈 --skip 때문에 바로 죽음). 원래 설명: 12-07 이어서: 중간은 끝난 7개를 건너뛰고 나머지, 그다음 높음 전체. (12-06 밤: 생각 3단계 재설계 확인.) g6 s8001, 씬 규칙 켬. 낮음(단계16)=14/16 179s 는 run_g6_scene_s8001.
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
foreach ($e in @(@{n='low';s='16';o='lm_low'})) {
  $env:POLY_EFFORT = $e.n; $env:POLY_MAX_STEPS = $e.s
  $name = "g6_$($e.o)_s8001"
  $env:POLY_BRIDGE_TIMING = "$fw/bridge_timing_$name.jsonl"
  Log "$name start"
  & node run_scenarios.js --set g6 --tries 1 --seed0 8001 --out "run_$name" --ver "$name" --names "asset_coin_value_zero__asset_potion_heal_zero__heal_unclamped__scene_groundmask_empty,asset_coin_value_zero__respawn_at_origin__respawn_health_stale__scene_groundmask_empty,asset_potion_heal_zero__iframes_never__respawn_at_origin__scene_groundmask_empty,coin_value_ignored__health_args_swapped__jump_ground_inverted__scene_checkpoint_disabled" *> "run_$name.out"
  Log "$name done"
}
Log "EFFORT DONE"
