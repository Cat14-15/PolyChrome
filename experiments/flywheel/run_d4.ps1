# D 4차: keep42agent(10.6GB) 제작 -> 시연 15개 seed0=9001 (d3 와 같은 조건)로 1회.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\experiments\round43\moe_prune"
& python prune_gguf.py "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep42agent.gguf" keep42_agent.json *> prune42agent.log
Set-Location "$base\experiments\flywheel"
$names = 'gm_no_decrement,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity,gm_no_gameover,hb_target_empty,pf_ai_disabled,spawner_prefab_empty,health_offbyone2,hb_no_unsub,spawner_no_register,gm_win_cond,pk_trigger_off,player_col_trigger'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep42agent.gguf"
& node run_scenarios.js --set g2 --tries 1 --seed0 9001 --names $names --out run_d4_keep42agent --ver d4_keep42agent *> run_d4_keep42agent.out
