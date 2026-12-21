import concurrent.futures,json,pathlib,re,subprocess
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];paths=sorted((H/'runs').glob('*/attempt[01]/*/*/prompt.txt'))
def count(path):
 result={}
 for key,p in [('prompt',path),('answer',path.with_name('answer.txt'))]:
  if not p.exists():continue
  try:
   r=subprocess.run([str(R/'runtime/llama-tokenize.exe'),'-m',str(R/'models/Qwen3.5-9B-UD-IQ2_M.gguf'),'-f',str(p),'--ids','--show-count'],capture_output=True,text=True,timeout=45)
   match=re.search(r'Total number of tokens:\s*(\d+)',r.stdout+'\n'+r.stderr)
   if r.returncode==0 and match:result[key+'_text_tokens']=int(match.group(1))
   else:result[key+'_error']='tokenizer unavailable or missing count'
  except subprocess.SubprocessError:result[key+'_error']='tokenizer timeout/failure'
 path.with_name('tokens.json').write_text(json.dumps(result),encoding='utf8');return 1
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:print('measured',sum(pool.map(count,paths)),'calls',flush=True)
