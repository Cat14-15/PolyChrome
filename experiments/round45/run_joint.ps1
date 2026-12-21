# 전문가 기록이 끝나면: 10~13층 입력 추출 -> 11층 축소 시험. 앱 모델(18990)이 뜨면 비켜 준다(내가 띄운 것만 종료).
$r='C:\Users\user\Desktop\Data\Project\PolyChrome'; $o="$r\experiments\round45"; $env:PYTHONIOENCODING='utf-8'; $env:CAP_RT="$r\runtime"; $env:PATH="$r\runtime;$env:PATH"
function App { [bool](Get-NetTCPConnection -LocalPort 18990 -State Listen -ErrorAction SilentlyContinue) }
function Run($exe,$al,$log){ $p=Start-Process $exe -ArgumentList $al -PassThru -WindowStyle Hidden -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"; $null=$p.Handle
  while(!$p.HasExited){ Start-Sleep 5; if(App){ Stop-Process -Id $p.Id -Force; "YIELDED to app $(Get-Date)"; exit 3 } }; "$log exit $($p.ExitCode) $(Get-Date)"; if($p.ExitCode -ne 0){ Get-Content "$log.out","$log.err" -Tail 12; exit 1 } }
if(App){ 'APP RUNNING, not started'; exit 3 }
Run "$r\runtime_3dgen\.venv\Scripts\python.exe" @('-u',"$o\joint.py","$o\cap_big,$o\cap_mix",'11','--out',"$o\joint_11_28gb.json") "$o\joint_11_28gb"
Get-Content "$o\joint_11_28gb.out" -Tail 12 -Encoding utf8