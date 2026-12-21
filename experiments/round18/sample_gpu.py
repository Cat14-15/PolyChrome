import json,subprocess,time,pathlib
root=pathlib.Path.cwd(); cli=root/'runtime/llama-cli.exe'; devices='Vulkan1'; results=[]
for name,model in [('base','models/Qwen3.5-9B-UD-IQ2_M.gguf'),('pruned','experiments/round18/iq2-remove-24-27.gguf')]:
 cmd=[str(cli),'-m',str(root/model),'-p','Explain Unity MonoBehaviour Update in one sentence.','-n','64','-c','4096','--temp','0','--seed','42','-ngl','all','--device',devices,'--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--fit','off']
 p=subprocess.Popen(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); values=[]; start=time.perf_counter()
 while p.poll() is None:
  q=subprocess.run(['nvidia-smi','--query-gpu=memory.used','--format=csv,noheader,nounits'],capture_output=True,text=True)
  try: values.append(int(q.stdout.strip().splitlines()[0]))
  except:pass
  time.sleep(0.5)
 results.append({'model':name,'exit':p.returncode,'global_gpu_peak_mib':max(values) if values else None,'samples':len(values),'wall_seconds':round(time.perf_counter()-start,3)})
 print(json.dumps(results[-1]),flush=True)
(root/'experiments/round18/gpu_samples.json').write_text(json.dumps(results,indent=2),encoding='utf8')
