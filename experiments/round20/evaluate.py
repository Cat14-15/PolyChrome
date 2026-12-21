import json,pathlib,sys,hashlib
root=pathlib.Path(__file__).resolve().parents[2];sys.path.insert(0,str(root));import evaluate_baseline as r
r.MODEL=root/'experiments/round19/iq2-remove-12-15.gguf';h=hashlib.sha256()
with r.MODEL.open('rb') as f:
 for b in iter(lambda:f.read(8388608),b''):h.update(b)
r.MODEL_SHA256=h.hexdigest();r.GPU_LAYERS='all';r.FIT_MODE='off'
rows=[json.loads(x) for x in (root/'training/round13_holdout.jsonl').read_text(encoding='utf8').splitlines() if x.strip()];r.CASES={x['id']:x['prompt'] for x in rows};r.main()

