import concurrent.futures,json,pathlib,re,subprocess
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];paths=sorted((H/'runs').glob('*/attempt*/*/edit/answer.txt'))+sorted((H/'runs/method_selection').glob('*/select/answer.txt'))
def count(p):
 r=subprocess.run([str(R/'runtime/llama-tokenize.exe'),'-m',str(R/'models/Qwen3.5-9B-UD-IQ2_M.gguf'),'-f',str(p),'--ids','--show-count'],capture_output=True,text=True,timeout=40);m=re.search(r'Total number of tokens:\s*(\d+)',r.stdout+'\n'+r.stderr)
 if r.returncode or not m:raise RuntimeError('tokenizer failed '+str(p))
 p.with_name('output_tokens.json').write_text(json.dumps({'answer_text_tokens':int(m.group(1))}),encoding='utf8');return 1
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:print('tokenized',sum(pool.map(count,paths)),flush=True)
