import concurrent.futures,pathlib,subprocess,time
src=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project/Dalmaru'); dst=pathlib.Path('experiments/round32/project').resolve();dst.mkdir(parents=True,exist_ok=False)
items=['Assets','Packages','ProjectSettings','Library/PackageCache']
def copy(item):
 target=dst/item;target.mkdir(parents=True,exist_ok=True);t=time.perf_counter();r=subprocess.run(['robocopy',str(src/item),str(target),'/E','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP'],capture_output=True,text=True);print(item,'code',r.returncode,'seconds',round(time.perf_counter()-t,1),flush=True)
 if r.returncode>7:raise RuntimeError(item+' copy failed '+r.stdout[-1000:])
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as e:list(e.map(copy,items))
