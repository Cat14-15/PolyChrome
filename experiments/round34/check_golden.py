import pathlib,subprocess,time
H=pathlib.Path('experiments/round34').resolve();unity='C:/Program Files/Unity/Hub/Editor/6000.5.0f1/Editor/Unity.exe';log=H/'unity_golden.log';start=time.perf_counter();p=subprocess.run([unity,'-batchmode','-nographics','-projectPath',str(H/'project'),'-executeMethod','Round32Checks.Run','-logFile',str(log)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=420,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));print('unity baseline exit',p.returncode,'seconds',round(time.perf_counter()-start,2),flush=True)

