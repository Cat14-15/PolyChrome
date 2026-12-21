"""Download and hash-check the pinned Q6 reference model without overwriting files."""
import hashlib,json,pathlib,subprocess
from huggingface_hub import HfApi
R=pathlib.Path(__file__).resolve().parent.parent
repo='unsloth/Qwen3.5-9B-GGUF';rev='3885219b6810b007914f3a7950a8d1b469d598a5';name='Qwen3.5-9B-Q6_K.gguf'
target=R/'models'/name; partial=target.with_suffix('.gguf.partial');tmp=target.with_suffix('.gguf.chunk')
info=HfApi().model_info(repo,revision=rev,files_metadata=True)
item=next(x for x in info.siblings if x.rfilename==name)
if not item.lfs or not item.lfs.sha256:raise RuntimeError('Missing verified LFS metadata')
if not target.exists():
 while not partial.exists() or partial.stat().st_size<item.lfs.size:
  start=partial.stat().st_size if partial.exists() else 0;end=min(item.lfs.size-1,start+64*1024*1024-1)
  url=f'https://huggingface.co/{repo}/resolve/{rev}/{name}'
  cmd=['curl.exe','-L','--fail','--silent','--show-error','--retry','3','--retry-delay','3','--connect-timeout','30','--max-time','180','--range',f'{start}-{end}','-o',str(tmp),'-w','%{http_code}',url]
  p=subprocess.run(cmd,capture_output=True,text=True,check=True)
  if p.stdout.strip()!='206' or tmp.stat().st_size!=end-start+1:raise RuntimeError(f'Unexpected HTTP range response at {start}')
  with partial.open('ab') as out,tmp.open('rb') as src:
   for chunk in iter(lambda:src.read(8*1024*1024),b''):out.write(chunk)
  tmp.unlink();print(f'{end+1}/{item.lfs.size}',flush=True)
 h=hashlib.sha256()
 with partial.open('rb') as f:
  for chunk in iter(lambda:f.read(8*1024*1024),b''):h.update(chunk)
 if h.hexdigest()!=item.lfs.sha256:raise RuntimeError('Q6 hash mismatch')
 partial.replace(target)
h=hashlib.sha256()
with target.open('rb') as f:
 for chunk in iter(lambda:f.read(8*1024*1024),b''):h.update(chunk)
if h.hexdigest()!=item.lfs.sha256 or target.stat().st_size!=item.lfs.size:raise RuntimeError('Existing Q6 does not match pinned source')
(R/'models/Qwen3.5-9B-Q6_K.provenance.json').write_text(json.dumps({'repository':repo,'revision':rev,'name':name,'bytes':item.lfs.size,'sha256':h.hexdigest()},indent=2),encoding='utf8')
print('Q6 verified',h.hexdigest(),flush=True)
