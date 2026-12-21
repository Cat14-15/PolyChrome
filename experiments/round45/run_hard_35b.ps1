# 35B 로 hardset 30문제. 내가 띄운 서버만 끄고, 앱 모델(18990)이 뜨면 비켜 준다. run.py 는 이어하기가 된다.
$r='C:\Users\user\Desktop\Data\Project\PolyChrome'; $o="$r\experiments\round45"; $env:PYTHONIOENCODING='utf-8'
while(Get-Process llama-imatrix -ErrorAction SilentlyContinue){ Start-Sleep 5 }
function App { [bool](Get-NetTCPConnection -LocalPort 18990 -State Listen -ErrorAction SilentlyContinue) }
if(App){ 'APP RUNNING, not started'; exit 3 }
$a = node -e "const h=require('$($r -replace '\\','/')/app/heads').HEADS.violet;console.log(JSON.stringify(['-m',h.file,'--host','127.0.0.1','--port','18995','-c','12288','-ngl','99','--fit','off','--no-webui','--reasoning','off',...h.extraArgs,'-np','1','--device','CUDA0']))" | ConvertFrom-Json
"args: $($a -join ' ')"
$p=Start-Process "$r\runtime_b12977_cuda\llama-server.exe" -ArgumentList $a -PassThru -WindowStyle Hidden -RedirectStandardError "$o\q4_hard.err" -RedirectStandardOutput "$o\q4_hard.out"
$c=$null
try {
  for($i=0;$i -lt 200 -and !$p.HasExited;$i++){ try{ $null=Invoke-RestMethod http://127.0.0.1:18995/health -TimeoutSec 3; break }catch{ Start-Sleep 1 } }
  $c=Start-Process python -ArgumentList '-u',"$o\hardset\run.py",'--base','http://127.0.0.1:18995','--run','q4_35b','--max-tokens','8000','--seed','1','--temperature','0','--enable-thinking','true','--reasoning-effort','low' -PassThru -WindowStyle Hidden -WorkingDirectory "$o\hardset" -RedirectStandardOutput "$o\q4_hard_run.log" -RedirectStandardError "$o\q4_hard_run.err"
  while(!$c.HasExited){ Start-Sleep 5; if(App){ 'YIELDED to app'; break } }
} finally { if($c -and !$c.HasExited){ Stop-Process -Id $c.Id -Force }; if(!$p.HasExited){ Stop-Process -Id $p.Id -Force } }
Get-Content "$o\q4_hard_run.log" -Tail 45 -Encoding utf8; Get-Content "$o\q4_hard_run.err" -Tail 5
