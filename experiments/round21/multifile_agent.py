"""Run multi-file Unity task proposals with inputs from isolated project copies."""
import argparse,json,pathlib,sys
ROOT=pathlib.Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT));import evaluate_baseline as runner
H=ROOT/'experiments/round21';cases=[json.loads(x) for x in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf8').splitlines() if x.strip()]
p=argparse.ArgumentParser();p.add_argument('--retry-from');args=p.parse_args();runner.MODEL=ROOT/'models/Qwen3.5-9B-UD-IQ2_M.gguf';runner.MODEL_SHA256='a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7';runner.GPU_LAYERS='all';runner.FIT_MODE='off';runner.CASES={}
for case in cases:
 name=case['id'];request,initial=case['prompt'].split('\nFiles:\n',1);initial=json.loads(initial);d=H/'multifile'/name/'Assets'/'Scripts';d.mkdir(parents=True,exist_ok=True)
 for filename,content in initial.items():
  if pathlib.Path(filename).name!=filename:raise ValueError('Invalid filename')
  if not (d/filename).exists():(d/filename).write_text(content,encoding='utf8')
 discovered=sorted(d.rglob('*.cs'))
 if not discovered or len(discovered)>8 or len({p.name for p in discovered})!=len(discovered):raise ValueError('Ambiguous files')
 files={p.name:p.read_text(encoding='utf8') for p in discovered};prompt=request+'\nFiles:\n'+json.dumps(files,ensure_ascii=False)
 if args.retry_from:
  base=pathlib.Path(args.retry_from);row=json.loads((base/'unity_check_base/result.json').read_text(encoding='utf8'))['cases'][name]
  if row['unity_check']=='pass':continue
  sub=base/'unity_check_base'/name; previous=(sub/'answer.txt').read_text(encoding='utf8')
  if row['standalone_compile_exit'] is None:diag='Output format error: '+str(row['format_error'])
  elif row['standalone_compile_exit']!=0:diag=(sub/'compile.log').read_text(encoding='utf8',errors='replace')
  else:diag='\n'.join(x for x in (base/'unity_check_base/unity.log').read_text(encoding='utf8',errors='replace').splitlines() if 'ROUND14_FAIL '+name+':' in x)
  if not diag.strip():raise ValueError('Missing diagnostic: '+name)
  prompt+='\nPrevious response:\n'+previous+'\nActual compiler or Unity test error:\n'+diag+'\nFix the failure and return the complete JSON object.'
 runner.CASES[name]=prompt
runner.main()
