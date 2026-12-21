# Q4KEEP (12-04): Qwen4 에이전트 전문가 선택판(keep35agent 방식) 제작 + held-out 비교(루프 v5c, 시드 8001).
# 순서: 말뭉치 -> imatrix(Qwen4, GPU) -> keep JSON(166/256) -> GGUF 자르기 -> 속도 확인 -> g3: Qwen4-keep, Qwen4 원본, keep35agent.
# 35B 는 한 번에 하나만. 모든 단계 로그: run_q4keep.log
$ErrorActionPreference = 'Continue'   # PS5.1: 네이티브 stderr 를 오류로 취급하지 않게
$base = 'C:\Users\user\Desktop\Data\Project\PolyChrome'
$fw = "$base\experiments\flywheel"; $mp = "$base\experiments\round43\moe_prune"; $q4 = "$base\models\qwen4"
$cuda = "$base\runtime_b12977_cuda"
$log = "$fw\run_q4keep.log"
function Log($m) { "$(Get-Date -Format s) $m" | Add-Content $log -Encoding utf8 }
$src = "$q4\Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf"
$out1 = "$q4\Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf"
$out2 = "$q4\Qwen4-35B-A3B-keep35agent-00002-of-00002.gguf"
$Q4FLAGS = '--lazy-mode on -ot per_layer_token_embd=CPU --spec-type draft-mtp --spec-draft-n-max 2 -b 1024 -ub 1024'

Log 'start'
Set-Location $mp
& python agent_corpus.py agent_corpus_q4.txt 300000 2>&1 | ForEach-Object { Log "corpus: $_" }
if (-not (Test-Path "$mp\imatrix_agent_q4.gguf")) {
  & "$cuda\llama-imatrix.exe" -m $src -f "$mp\agent_corpus_q4.txt" -o "$mp\imatrix_agent_q4.gguf" --device CUDA0 -ngl 99 -ncmoe 32 -c 2048 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU *> "$mp\imatrix_agent_q4.log"
  Log "imatrix exit $LASTEXITCODE"
}
& python make_keep_q4.py imatrix_agent_q4.gguf $src 166 keep35_agent_q4.json 2>&1 | ForEach-Object { Log "keep: $_" }
if (-not (Test-Path $out1)) {
  $env:PRUNE_SRC = $src
  & python prune_gguf.py $out1 keep35_agent_q4.json 2>&1 | ForEach-Object { Log "prune: $_" }
}
if (-not (Test-Path $out2)) { cmd /c mklink /H "$out2" "$q4\Qwen4-35B-A3B-UD-Q3_K_XL-00002-of-00002.gguf" | Out-Null; Log 'engram hardlink made' }
Log ("pruned size GB " + [math]::Round((Get-Item $out1).Length / 1GB, 2))

# 속도 확인: 잘라서 가벼워진 만큼 GPU 에 더 올린다(ncmoe 를 낮춰 가며 처음 뜨는 값)
Set-Location $base
$env:Q4_DEV = 'CUDA0'; $nc = $null
foreach ($try in 24, 26, 28, 30, 32) {
  $r = & python -I experiments\flywheel\q4_smoke.py runtime_b12977_cuda\llama-server.exe $out1 -ncmoe $try $Q4FLAGS.Split(' ') 2>&1 | Out-String
  Log "smoke ncmoe $try : $($r -replace '\s+', ' ')"
  if ($r -match 'pp_tps') { $nc = $try; break }
}
if (-not $nc) { Log 'pruned model failed to run; stop'; exit 1 }

Set-Location $fw
$env:POLY_GPU_DEVICE = 'CUDA0'; $env:POLY_LLAMA_SERVER = "$cuda\llama-server.exe"; $env:POLY_NO_DRAFT = '1'
$seed = 8001
# 1) Qwen4-keep
$env:POLY_MODEL_FILE = $out1; $env:POLY_LLAMA_EXTRA = "-ncmoe $nc $Q4FLAGS"
Log "g3 qwen4keep ncmoe $nc"
& node run_scenarios.js --set g3 --tries 1 --seed0 $seed --out run_q4keep_keep --ver q4keep_keep *> run_q4keep_keep.out
# 2) Qwen4 원본(같은 v5c 루프)
$env:POLY_MODEL_FILE = $src; $env:POLY_LLAMA_EXTRA = "-ncmoe 32 $Q4FLAGS"
Log 'g3 qwen4 orig v5c'
& node run_scenarios.js --set g3 --tries 1 --seed0 $seed --out run_q4keep_orig --ver q4keep_orig *> run_q4keep_orig.out
# 3) keep35agent(기존 런타임·설정, RTX 만)
Remove-Item Env:POLY_LLAMA_SERVER, Env:POLY_NO_DRAFT, Env:POLY_LLAMA_EXTRA -ErrorAction SilentlyContinue
$env:POLY_GPU_DEVICE = 'Vulkan1'
$env:POLY_MODEL_FILE = "$base\models\Qwen3.6-35B-A3B-UD-Q3_K_M-unity-keep35agent.gguf"
Log 'g3 keep35agent v5c'
& node run_scenarios.js --set g3 --tries 1 --seed0 $seed --out run_q4keep_k35 --ver q4keep_k35 *> run_q4keep_k35.out
Log 'ALL DONE'
