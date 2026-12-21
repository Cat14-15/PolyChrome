# D5 재실행: 시드 3001 (동시 Unity 오염으로 버린 실행 대체). 한 번에 Unity 1개.
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
Set-Location "$base\experiments\flywheel"
$names = 'gm_no_decrement,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity,gm_no_gameover,hb_target_empty,pf_ai_disabled,spawner_prefab_empty,health_offbyone2,hb_no_unsub,spawner_no_register,gm_win_cond,pk_trigger_off,player_col_trigger'
$files = @{ prune35 = 'Qwen3.6-35B-A3B-UD-Q3_K_M-unity-prune35.gguf'; keep35agent = 'Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf'; keep42agent = 'Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep42agent.gguf' }
$plan = @( ,@(3001, "keep35agent", "keep42agent", "prune35") )
foreach ($p in $plan) {
  $seed = $p[0]
  foreach ($m in $p[1..3]) {
    $env:POLY_MODEL_FILE = "$base\models\$($files[$m])"
    $out = "run_d5r_${m}_s$seed"
    & node run_scenarios.js --set g2 --tries 1 --seed0 $seed --names $names --out $out --ver "d5r_${m}_s$seed" *> "$out.out"
  }
}
