param([string]$Model,[string]$Run,[string]$Tasks="cs01,cs02,cs03,cs04,cs05,cs06,cs07,cs08,cs09,cs10,cs11,cs12,alg01,alg02,alg03,alg04,alg05,alg06,alg07",[int]$Budget=700,[int]$Max=2500)
# 줄인 GLM 을 35B 와 같은 19문제로. 앱이 뜨면 비켜 준다.
$r='C:\Users\user\Desktop\Data\Project\PolyChrome'; $o="$r\experiments\round45"; $env:PYTHONIOENCODING='utf-8'
function App { [bool](Get-NetTCPConnection -LocalPort 18990 -State Listen -ErrorAction SilentlyContinue) }
if(App){ 'APP RUNNING, not started'; exit 3 }
$a=@('-m',$Model,'--host','127.0.0.1','--port','18995','-c','4096','-np','1','-ngl','99','--fit','off','-t','8','-b','512','-ub','512','--no-warmup','--no-webui','--jinja','--chat-template-file',"$r\app\templates\glm53.jinja",'--reasoning','on','--reasoning-effort','low','--reasoning-budget',"$Budget",'--device','Vulkan1')
$p=Start-Process "$r\runtime_glm\llama-server.exe" -ArgumentList $a -PassThru -WindowStyle Hidden -RedirectStandardError "$o\slim_hard.err" -RedirectStandardOutput "$o\slim_hard.out"
$c=$null; $pass=0; $fail=0
try {
  for($i=0;$i -lt 250 -and !$p.HasExited;$i++){ try{ $null=Invoke-RestMethod http://127.0.0.1:18995/health -TimeoutSec 3; break }catch{ Start-Sleep 2 } }
  foreach($t in $Tasks.Split(',')){
    $c=Start-Process python -ArgumentList '-u',"$o\hardset\run.py",'--base','http://127.0.0.1:18995','--run',$Run,'--only',$t,'--max-tokens',"$Max",'--seed','1','--temperature','0','--enable-thinking','true','--reasoning-effort','low' -PassThru -WindowStyle Hidden -WorkingDirectory "$o\hardset" -RedirectStandardOutput "$o\slim_hard_$t.log" -RedirectStandardError "$o\slim_hard_$t.errlog"
    while(!$c.HasExited){ Start-Sleep 5; if(App){ 'YIELDED to app'; return } }
    $f="$o\hardset\results\$Run\$t.json"
    if(!(Test-Path $f)){ "$t no result"; Get-Content "$o\slim_hard_$t.errlog" -Tail 5; return }
    $j=Get-Content $f -Raw -Encoding utf8 | ConvertFrom-Json
    if($j.result.passed){ $pass++ } else { $fail++ }
    "$t passed=$($j.result.passed) finish=$($j.finish_reason) tokens=$($j.usage.completion_tokens) $([int]$j.wall_s)s $($j.timings.predicted_per_second) tok/s | pass $pass fail $fail"
  }
} finally { if($c -and !$c.HasExited){ Stop-Process -Id $c.Id -Force }; if(!$p.HasExited){ Stop-Process -Id $p.Id -Force } }
