# GLM: 35B 가 틀린 문제를 하나씩. 3개 맞히면 "더 똑똑함", 3개 틀리면 "차이 없음"으로 바로 끝낸다. 앱이 뜨면 비켜 준다.
$r='C:\Users\user\Desktop\Data\Project\PolyChrome'; $o="$r\experiments\round45"; $env:PYTHONIOENCODING='utf-8'
function App { [bool](Get-NetTCPConnection -LocalPort 18990 -State Listen -ErrorAction SilentlyContinue) }
if(App){ 'APP RUNNING, not started'; exit 3 }
$a=@('-m',"$r\models\glm53\GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf",'--host','127.0.0.1','--port','18995','-c','4096','-np','1','-ngl','99','-ncmoe','46','--fit','off','-t','8','-b','1024','-ub','1024','--no-warmup','--no-webui','--jinja','--chat-template-file',"$r\app\templates\glm53.jinja",'--reasoning','on','--reasoning-effort','low','--reasoning-budget','700','--device','CUDA0')
$p=Start-Process "$r\runtime_b12977_cuda\llama-server.exe" -ArgumentList $a -PassThru -WindowStyle Hidden -RedirectStandardError "$o\glm_hard.err" -RedirectStandardOutput "$o\glm_hard.out"
$c=$null; $pass=0; $fail=0
try {
  for($i=0;$i -lt 250 -and !$p.HasExited;$i++){ try{ $null=Invoke-RestMethod http://127.0.0.1:18995/health -TimeoutSec 3; break }catch{ Start-Sleep 2 } }
  foreach($t in 'alg03','alg01','alg04','cs10','alg02'){
    $c=Start-Process python -ArgumentList '-u',"$o\hardset\run.py",'--base','http://127.0.0.1:18995','--run','glm_iq1s','--only',$t,'--max-tokens','2500','--seed','1','--temperature','0','--enable-thinking','true','--reasoning-effort','low' -PassThru -WindowStyle Hidden -WorkingDirectory "$o\hardset" -RedirectStandardOutput "$o\glm_hard_$t.log" -RedirectStandardError "$o\glm_hard_$t.errlog"
    while(!$c.HasExited){ Start-Sleep 5; if(App){ 'YIELDED to app'; return } }
    $f="$o\hardset\results\glm_iq1s\$t.json"
    if(!(Test-Path $f)){ "$t no result"; Get-Content "$o\glm_hard_$t.errlog" -Tail 5; return }
    $j=Get-Content $f -Raw -Encoding utf8 | ConvertFrom-Json
    if($j.result.passed){ $pass++ } else { $fail++ }
    "$t passed=$($j.result.passed) finish=$($j.finish_reason) tokens=$($j.usage.completion_tokens) $([int]$j.wall_s)s | pass $pass fail $fail"
    if($pass -ge 3 -or $fail -ge 3){ 'DECIDED'; break }
  }
} finally { if($c -and !$c.HasExited){ Stop-Process -Id $c.Id -Force }; if(!$p.HasExited){ Stop-Process -Id $p.Id -Force } }
