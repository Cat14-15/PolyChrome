import concurrent.futures,json,pathlib,re,sqlite3,subprocess
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1];cs=json.loads((H/'cases.json').read_text());db=sqlite3.connect(H/'experiences.sqlite');rows={r[0]:dict(id=r[0],problem=r[1],guidance=r[2],evidence=r[3],engine=r[4],status=r[5]) for r in db.execute('select id,problem,guidance,evidence,engine_version,status from experience')};db.close()
def tok(s):
 r=subprocess.run([str(R/'runtime/llama-tokenize.exe'),'-m',str(R/'models/Qwen3.5-9B-UD-IQ2_M.gguf'),'--stdin','--ids','--show-count'],input=s,capture_output=True,text=True,encoding='utf8',timeout=40);m=re.search(r'Total number of tokens:\s*(\d+)',r.stdout+'\n'+r.stderr)
 if r.returncode or not m:raise ValueError('tokenizer failure')
 return int(m.group(1))
def build(c):
 x=rows[c['experience']]
 if x['status']!='approved' or x['engine']!='6000.5.0f1':raise ValueError('ineligible experience')
 full=json.dumps({'problem':x['problem'],'guidance':x['guidance']},ensure_ascii=False);compact=json.dumps({'guidance':x['guidance']},ensure_ascii=False);target=tok(full);pad=0
 for _ in range(15):
  neutral=json.dumps({'problem':('neutral '*pad).strip(),'guidance':''},ensure_ascii=False);n=tok(neutral)
  if n==target:break
  pad+=target-n
  if pad<0:raise ValueError('padding cannot match')
 else:raise ValueError('no match')
 return c['id'],dict(id=x['id'],source_evidence=x['evidence'],full=full,compact=compact,neutral=neutral,full_tokens=target,neutral_tokens=n,compact_tokens=tok(compact))
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as p:d=dict(p.map(build,cs))
(H/'contexts.json').write_text(json.dumps(d,indent=2,ensure_ascii=False),encoding='utf8');print('contexts prepared',len(d))
