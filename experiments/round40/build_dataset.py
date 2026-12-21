"""Create a reproducible mix of project-separated repair and replay examples."""
import collections,hashlib,json,pathlib,random,sys
from transformers import AutoTokenizer

H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
short='--short' in sys.argv
suffix='_short' if short else ''
replay=32 if short else 64
rows=[json.loads(x) for x in (H/('corpus'+suffix+'.jsonl')).read_text(encoding='utf8').splitlines()]
train=[r for r in rows if r['split']=='train'];holdout=[r for r in rows if r['split']=='holdout']
assert not ({r['source_sha256'] for r in train}&{r['source_sha256'] for r in holdout})
tokenizer=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
def size(messages):
 text=tokenizer.apply_chat_template(messages,tokenize=False,add_generation_prompt=False,enable_thinking=False)
 return len(tokenizer(text,add_special_tokens=False)['input_ids'])
train=[r for r in train if size(r['messages'])<=3000]
holdout=[r for r in holdout if size(r['messages'])<=3000]
old=[json.loads(x) for x in (R/'experiments/round39/training_v2.jsonl').read_text(encoding='utf8').splitlines()]
random.Random(40).shuffle(old);records=[{'messages':r['messages']} for r in train]+old[:replay]
random.Random(40).shuffle(records)
# The initial full-logit consistency check must use a short record.
first=min(range(len(records)),key=lambda i:size(records[i]['messages']))
records.insert(0,records.pop(first))
out=H/('training'+suffix+'.jsonl');out.write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in records),encoding='utf8')
(H/('holdout'+suffix+'.jsonl')).write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in holdout),encoding='utf8')
manifest={'new_train_files':len(train),'train_projects':dict(collections.Counter(r['project'] for r in train)),
 'replay_records':min(replay,len(old)),'total_records':len(records),'holdout_files':len(holdout),
 'holdout_projects':dict(collections.Counter(r['project'] for r in holdout)),
 'limit_tokens':3000,'train_sha256':hashlib.sha256(out.read_bytes()).hexdigest(),
 'note':'New examples are artificial missing-semicolon errors in original project files, checked with Roslyn syntax parsing; not independent real bug fixes.'}
(H/('manifest'+suffix+'.json')).write_text(json.dumps(manifest,indent=2,ensure_ascii=False),encoding='utf8');print(json.dumps(manifest,ensure_ascii=False))
