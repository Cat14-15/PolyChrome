# D 재현: prune35 실패 & keep35agent 통과였던 9개를 다른 시드(5001)로 두 모델 모두 1회 재실행. 설정은 run_d.ps1 과 동일.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\experiments\flywheel"
$names = 'gm_no_decrement,gm_no_gameover,hb_target_empty,pf_ai_disabled,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity,spawner_prefab_empty'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-prune35.gguf"
& node run_scenarios.js --set g2 --tries 1 --seed0 5001 --names $names --out run_d2_prune35 --ver d2_prune35 *> run_d2_prune35.out
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf"
& node run_scenarios.js --set g2 --tries 1 --seed0 5001 --names $names --out run_d2_keep35agent --ver d2_keep35agent *> run_d2_keep35agent.out
