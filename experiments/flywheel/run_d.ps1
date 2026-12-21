# D 비교: 같은 15개 시나리오, 같은 루프(v4), 같은 시드, np1/ncmoe24/0.8B 초안. prune35 -> keep35agent 순서.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\experiments\flywheel"
$names = 'gm_no_decrement,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity,gm_no_gameover,hb_target_empty,pf_ai_disabled,spawner_prefab_empty,health_offbyone2,hb_no_unsub,spawner_no_register,gm_win_cond,pk_trigger_off,player_col_trigger'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-prune35.gguf"
& node run_scenarios.js --set g2 --tries 1 --names $names --out run_d_prune35 --ver d_prune35 *> run_d_prune35.out
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf"
& node run_scenarios.js --set g2 --tries 1 --names $names --out run_d_keep35agent --ver d_keep35agent *> run_d_keep35agent.out
