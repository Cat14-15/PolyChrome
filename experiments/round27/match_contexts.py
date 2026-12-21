import concurrent.futures,json,pathlib,re,sqlite3,subprocess
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];cases=json.loads((H/'cases.json').read_text(encoding='utf8'));db=sqlite3.connect(H/'experiences.sqlite');rows={r[0]:{'id':r[0],'problem':r[1],'guidance':r[2]} for r in db.execute("select id,problem,guidance from experience where status='approved'")};db.close()
def tok(s):
 p=subprocess.run([str(R/'runtime/llama-tokenize.exe'),'-m',str(R/'models/Qwen3.5-9B-UD-IQ2_M.gguf'),'--stdin','--ids','--show-count'],input=s,capture_output=True,text=True,encoding='utf8',timeout=40)
 m=re.search(r'Total number of tokens:\s*(\d+)',p.stdout+'\n'+p.stderr)
 if p.returncode or not m:raise ValueError('tokenizer failed')
 return int(m.group(1))
def render(r,pad):
 return json.dumps([{'problem':r['problem'],'guidance':r['guidance'],'neutral_padding':('neutral '*pad).strip()}],ensure_ascii=False)
def make(c):
 rs=[rows[c['relevant']],rows[c['irrelevant']]]; pads=[0,0];texts=[render(rs[i],pads[i]) for i in range(2)];counts=[tok(t) for t in texts]
 for k in range(12):
  if counts[0]==counts[1]:break
  i=0 if counts[0]<counts[1] else 1
  pads[i]+=abs(counts[0]-counts[1]);texts[i]=render(rs[i],pads[i]);counts[i]=tok(texts[i])
 if counts[0]!=counts[1]:raise ValueError('cannot match tokens '+c['id']+' '+str(counts))
 return c['id'],dict(relevant={'id':rs[0]['id'],'text':texts[0]},irrelevant={'id':rs[1]['id'],'text':texts[1]},block_tokens=counts[0],padding_words=pads)
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:data=dict(pool.map(make,cases))
(H/'context_pairs.json').write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8');print('equalized',len(data),'context pairs')
