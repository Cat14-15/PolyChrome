import json,pathlib,sys,hashlib
root=pathlib.Path(__file__).resolve().parents[2];sys.path.insert(0,str(root));import evaluate_baseline as runner
model=pathlib.Path(sys.argv[1]).resolve();runner.MODEL=model
h=hashlib.sha256()
with model.open('rb') as f:
 for block in iter(lambda:f.read(8*1024*1024),b''):h.update(block)
runner.MODEL_SHA256=h.hexdigest();runner.GPU_LAYERS='all';runner.FIT_MODE='off'
rows=[json.loads(x) for x in (root/'experiments/round14/holdout.jsonl').read_text(encoding='utf8').splitlines() if x.strip()]
runner.CASES={x['id']:x['prompt'] for x in rows}
runner.CASES['web']='Return only a complete HTML document containing a form with a required email input and a submit button.'
runner.main()
