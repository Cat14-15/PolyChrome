# GLM 전문가 사용 기록. 폴리크롬 앱의 모델(18990)이 뜨면 자리를 비켜 준다(내가 띄운 프로세스만 종료). 묶음마다 저장한다.
$r='C:\Users\user\Desktop\Data\Project\PolyChrome'; $o="$r\experiments\round45"
$a=@('-m',"$r\models\glm53_imatrix\GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf",'--override-kv','glm5-next.nextn_predict_layers=int:1','-f',"$o\calib_mix.txt",'-o',"$o\imatrix_glm_mix.gguf",'-ofreq','2','--parse-special','-c','2048','-b','2048','-ub','2048','--chunks','16','-ngl','38','-ncmoe','46','--fit','off','-t','8','--device','CUDA0')
$p=Start-Process "$r\runtime_b12977_cuda\llama-imatrix.exe" -ArgumentList $a -PassThru -WindowStyle Hidden -RedirectStandardError "$o\imatrix_glm.err" -RedirectStandardOutput "$o\imatrix_glm.out"
"pid $($p.Id) $(Get-Date)"
while(!$p.HasExited){ Start-Sleep 5; if(Get-NetTCPConnection -LocalPort 18990 -State Listen -ErrorAction SilentlyContinue){ Stop-Process -Id $p.Id -Force; "YIELDED to app $(Get-Date)"; break } }
$p.WaitForExit(); "exit $($p.ExitCode) $(Get-Date)"; Get-Content "$o\imatrix_glm.err","$o\imatrix_glm.out" | Select-Object -Last 8
