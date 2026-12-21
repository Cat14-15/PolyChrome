import concurrent.futures,pathlib,subprocess,time
src=pathlib.Path('experiments/round33/project').resolve();dst=pathlib.Path('experiments/round34/project').resolve();dst.mkdir(parents=True,exist_ok=False)
def copy(item):
 target=dst/item;target.mkdir(parents=True,exist_ok=True);start=time.perf_counter();p=subprocess.run(['robocopy',str(src/item),str(target),'/E','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP'],capture_output=True,text=True);print(item,p.returncode,round(time.perf_counter()-start,1),flush=True)
 if p.returncode>7:raise RuntimeError('copy failed: '+item)
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as e:list(e.map(copy,['Assets','Packages','ProjectSettings','Library']))
