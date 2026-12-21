"""Generate Unity repair proposals from files in isolated per-task project copies."""
import argparse,json,pathlib,re,sys
ROOT=pathlib.Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT));import evaluate_baseline as runner
HERE=ROOT/'experiments/round21'; cases=json.loads((HERE/'cases.json').read_text(encoding='utf8'))
p=argparse.ArgumentParser();p.add_argument('--retry-from');args=p.parse_args()
runner.MODEL=ROOT/'models/Qwen3.5-9B-UD-IQ2_M.gguf';runner.MODEL_SHA256='a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7';runner.GPU_LAYERS='all';runner.FIT_MODE='off';runner.CASES={}
for c in cases:
 folder=HERE/'tasks'/c['id']/'Assets'/'Scripts';folder.mkdir(parents=True,exist_ok=True); source=folder/c['filename']
 if not source.exists():source.write_text(c['initial'],encoding='utf8')
 # Discover the named class in the user request by searching C# files in the task copy.
 terms=set(re.findall(r'\b[A-Z][A-Za-z0-9_]+\b',c['request']))
 hits=[p for p in folder.rglob('*.cs') if p.stem in terms]
 if not hits:
  candidates=list(folder.rglob('*.cs'))
  hits=candidates if len(candidates)==1 else []
 if len(hits)!=1:raise ValueError('Unable to identify one relevant file: '+c['id'])
 files={hits[0].name:hits[0].read_text(encoding='utf8')}
 prompt=('Fix this Unity C# project. '+c['request']+' Return only one valid JSON object mapping the given filename to its complete corrected content, without Markdown.\nFiles:\n'+json.dumps(files,ensure_ascii=False))
 if args.retry_from:
  previous=pathlib.Path(args.retry_from)/'unity_check_base'/c['id']; result=json.loads((pathlib.Path(args.retry_from)/'unity_check_base/result.json').read_text(encoding='utf8'))['cases'][c['id']]
  if result['status']=='pass':continue
  diagnostic=(previous/'diagnostic.txt').read_text(encoding='utf8'); answer=(previous/'answer.txt').read_text(encoding='utf8')
  prompt+='\nYour previous response:\n'+answer+'\nThe actual compiler or Unity test result:\n'+diagnostic+'\nCorrect the failure and return the complete JSON object.'
 runner.CASES[c['id']]=prompt
runner.main()
