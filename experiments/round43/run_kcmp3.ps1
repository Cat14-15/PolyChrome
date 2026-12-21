# resume: k=8 skips the two finished scenarios (same out dir), then k=7, k=6
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf"
Set-Location "$base\experiments\flywheel"
$names = 'gm_no_decrement,pf_collider_off,pk_collider_disabled,pk_heal_huge,player_rb_nogravity,gm_no_gameover,hb_target_empty,pf_ai_disabled,spawner_prefab_empty,health_offbyone2,hb_no_unsub,spawner_no_register,gm_win_cond,pk_trigger_off,player_col_trigger'
foreach ($k in 8, 7, 6) {
  if ($k -eq 8) { $env:POLY_LLAMA_EXTRA = ''; $skip = 'gm_no_decrement,gm_no_gameover' } else { $env:POLY_LLAMA_EXTRA = "--override-kv qwen35moe.expert_used_count=int:$k -lv 4"; $skip = 'none' }
  $out = "run_kcmp_k$k"
  & node run_scenarios.js --set g2 --tries 1 --seed0 9001 --names $names --skip $skip --out $out --ver "kcmp_k$k" *>> "$out.out"
  "K$k DONE" | Out-File "$base\experiments\round43\kcmp_k$k.done"
}
'ALL DONE' | Out-File "$base\experiments\round43\kcmp_alldone.txt"
