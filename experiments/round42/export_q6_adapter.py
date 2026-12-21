"""Export phase-2 LoRA and smoke-test it with the separately pinned Q6 base."""
import hashlib,json,pathlib,subprocess,time
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
base=R/'models/Qwen3.5-9B-Q6_K.gguf';adapter=H/'runs/lora_phase2/adapter';out=H/'runs/lora_phase2/adapter-f16.gguf'
if not base.exists() or not (R/'models/Qwen3.5-9B-Q6_K.provenance.json').exists():raise SystemExit('verified Q6 base unavailable')
if not (adapter/'adapter_config.json').exists():raise SystemExit('trained adapter unavailable')
python=R/'.venv-training/Scripts/python.exe';converter=R/'tools/llama.cpp-b12428/convert_lora_to_gguf.py'
cmd=[str(python),str(converter),'--base',str(R/'models/Qwen3.5-9B-training'),'--outtype','f16','--outfile',str(out),str(adapter)]
with (H/'q6_conversion.log').open('w',encoding='utf8') as f:
 result=subprocess.run(cmd,stdout=f,stderr=subprocess.STDOUT,timeout=600)
if result.returncode or not out.exists():raise SystemExit('adapter conversion failed')
sha=hashlib.sha256(out.read_bytes()).hexdigest();log=H/'q6_smoke.log';start=time.perf_counter()
cmd=[str(R/'runtime/llama-cli.exe'),'-m',str(base),'--lora',str(out),'--device','Vulkan1','-ngl','20','-c','512','-n','16','--temp','0','-st','--no-display-prompt','-p','Write one simple C# statement.']
with log.open('w',encoding='utf8') as f:result=subprocess.run(cmd,stdout=f,stderr=subprocess.STDOUT,timeout=600,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
report={'adapter_sha256':sha,'adapter_bytes':out.stat().st_size,'base':str(base),'gpu_layers_requested':20,'context':512,
        'exit_code':result.returncode,'seconds':round(time.perf_counter()-start,2),'status':'completed' if result.returncode==0 else 'failed',
        'note':'This is a format/loading smoke test, not a quality comparison. Base Q6 and LoRA adapter remain separate files.'}
(H/'q6_smoke.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report))
if result.returncode:raise SystemExit(result.returncode)
