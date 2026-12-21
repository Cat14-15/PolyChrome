"""Copy reviewed repair proposals into disposable task folders, preserving all originals."""
import argparse,json,pathlib
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORK=ROOT/'experiments/round16/work'
CASES=[json.loads(s) for s in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf-8').splitlines() if s.strip()]
p=argparse.ArgumentParser();p.add_argument('--folder',required=True);p.add_argument('--reviewed',action='store_true');a=p.parse_args()
if not a.reviewed:raise SystemExit('Review generated source before applying it to the isolated task folders.')
folder=pathlib.Path(a.folder).resolve()
for c in CASES:
 name=c['id']; metadata=json.loads((folder/(name+'.json')).read_text(encoding='utf-8'))
 raw=(folder/(name+'.response.txt')).read_text(encoding='utf-8')
 marker='(truncated)' if '(truncated)' in raw else metadata['prompt'].splitlines()[-1]
 answer=raw.split(marker,1)[1].split('[ Prompt:',1)[0].strip()
 try:
  files=json.loads(answer)
  if not isinstance(files,dict) or set(files)!=set(c['files']) or not all(isinstance(v,str) for v in files.values()):raise ValueError('Wrong files')
  for filename,contents in files.items():
   if pathlib.Path(filename).name!=filename:raise ValueError('Invalid filename')
   (WORK/name/filename).write_text(contents,encoding='utf-8')
  print(name+': applied')
 except ValueError as e:print(name+': rejected '+str(e))
