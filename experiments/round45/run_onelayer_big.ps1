# 전문가 기록이 끝나면: 10~13층 입력 추출 -> 11층 축소 시험. 앱 모델(18990)이 뜨면 비켜 준다(내가 띄운 것만 종료).
$r='C:\Users\user\Desktop\Data\Project\PolyChrome'; $o="$r\experiments\round45"; $env:PYTHONIOENCODING='utf-8'; $env:CAP_RT="$r\runtime"; $env:PATH="$r\runtime;$env:PATH"
function App { [bool](Get-NetTCPConnection -LocalPort 18990 -State Listen -ErrorAction SilentlyContinue) }
function Run($exe,$al,$log){ $p=Start-Process $exe -ArgumentList $al -PassThru -WindowStyle Hidden -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"; $null=$p.Handle
  while(!$p.HasExited){ Start-Sleep 5; if(App){ Stop-Process -Id $p.Id -Force; "YIELDED to app $(Get-Date)"; exit 3 } }; "$log exit $($p.ExitCode) $(Get-Date)"; if($p.ExitCode -ne 0){ Get-Content "$log.out","$log.err" -Tail 12; exit 1 } }
while(Get-Process llama-imatrix -ErrorAction SilentlyContinue){ Start-Sleep 5 }
if(App){ 'APP RUNNING, not started'; exit 3 }
New-Item -ItemType Directory -Force "$o\cap_big" | Out-Null
Run "$o\capture\capture.exe" @("$r\models\glm53\GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf","$o\calib_big.txt","$o\cap_big",'10,11,12,13','2048','40') "$o\capture_big"
Get-Content "$o\capture_big.out" -Tail 4
Run "$r\runtime_3dgen\.venv\Scripts\python.exe" @('-u',"$o\onelayer.py","$o\cap_big,$o\cap_mix",'11','--picks',"$o\onelayer_11_32k.json",'--out',"$o\onelayer_11_big.json") "$o\onelayer_11_big"
Get-Content "$o\onelayer_11_big.out" -Tail 60 -Encoding utf8
