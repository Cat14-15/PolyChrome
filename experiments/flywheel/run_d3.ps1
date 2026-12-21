# D 3차(편향 없는 반복): 시연 15개 전체를 seed0=9001 로 두 모델 모두 1회. 설정은 run_d.ps1 과 동일.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\experiments\flywheel"
$names = 'gm_no_decrement,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity,gm_no_gameover,hb_target_empty,pf_ai_disabled,spawner_prefab_empty,health_offbyone2,hb_no_unsub,spawner_no_register,gm_win_cond,pk_trigger_off,player_col_trigger'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf"
& node run_scenarios.js --set g2 --tries 1 --seed0 9001 --names $names --out run_d3_keep35agent --ver d3_keep35agent *> run_d3_keep35agent.out
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-prune35.gguf"
& node run_scenarios.js --set g2 --tries 1 --seed0 9001 --names $names --out run_d3_prune35 --ver d3_prune35 *> run_d3_prune35.out
