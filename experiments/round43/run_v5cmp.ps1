# v5 (app loop: investigation budget, verify nag, assets/settings tools) vs v4 on v4's unsolved scenarios. One llama, one Unity at a time.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf"
Set-Location "$base\experiments\flywheel"
& node run_scenarios.js --set g2 --tries 1 --seed0 8001 --names gm_no_decrement,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity --out run_v5cmp_g2 --ver v5cmp_g2 *> run_v5cmp_g2.out
& node run_scenarios.js --set g3 --tries 1 --seed0 7001 --names coin_value_ignored,heal_unclamped,scene_checkpoint_disabled --out run_v5cmp_g3 --ver v5cmp_g3 *> run_v5cmp_g3.out
'ALL DONE' | Out-File "$base\experiments\round43\v5cmp_alldone.txt"
