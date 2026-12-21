"""Export comparison prompts without submitting project code to any service."""
import hashlib,json,pathlib
H=pathlib.Path(__file__).resolve().parent;out=H/'opus_tasks';out.mkdir(exist_ok=True)
manifest=[]
for label,filename in [('repair','benchmark_case.json'),('feature','feature_case.json')]:
 case=json.loads((H/filename).read_text(encoding='utf8'))
 prompt=('Fix both supplied C# files according to the request. Preserve unrelated code and public APIs. '
         'Return only JSON mapping each filename to an object with old and new strings; each old must occur exactly once.\nRequest: '
         +case['request']+'\nFiles: '+json.dumps(case['initial'],ensure_ascii=False))
 path=out/(label+'.txt');path.write_text(prompt,encoding='utf8')
 manifest.append({'task':label,'prompt_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'files':list(case['initial'])})
(out/'manifest.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False),encoding='utf8')
print('Prepared two identical-input prompts locally; no external model was called.')
