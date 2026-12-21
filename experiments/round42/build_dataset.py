"""Create project-separated Unity code continuation and repair replay data."""
import collections,hashlib,json,pathlib,random
from transformers import AutoTokenizer
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
tokenizer=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
rows=[json.loads(x) for x in (H/'methods.jsonl').read_text(encoding='utf8').splitlines()]
eligible=[]
for row in rows:
 p=tokenizer(row['messages'][0]['content'],add_special_tokens=False)['input_ids']
 a=tokenizer(row['messages'][1]['content'],add_special_tokens=False)['input_ids']
 if len(p)<=900 and len(a)<=192:eligible.append(row)
train=[r for r in eligible if r['split']=='train'];test=[r for r in eligible if r['split']=='holdout']
assert not ({x['project'] for x in train}&{x['project'] for x in test})
assert not ({x['method_sha256'] for x in train}&{x['method_sha256'] for x in test})
old=[json.loads(x) for x in (R/'experiments/round39/training_v2.jsonl').read_text(encoding='utf8').splitlines()]
pair=[json.loads(x) for x in (R/'experiments/round41/training.jsonl').read_text(encoding='utf8').splitlines()]
pair=[x for x in pair if x['messages'][0]['content'].startswith('Fix both supplied C# files')]
records=[{'messages':r['messages']} for r in train]+old+pair
random.Random(42).shuffle(records)
def size(m):return len(tokenizer(tokenizer.apply_chat_template(m,tokenize=False,add_generation_prompt=False,enable_thinking=False),add_special_tokens=False)['input_ids'])
first=min(range(len(records)),key=lambda i:size(records[i]['messages']));records.insert(0,records.pop(first))
path=H/'training.jsonl';path.write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in records),encoding='utf8')
random.Random(42).shuffle(test);test=test[:32]
(H/'holdout.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in test),encoding='utf8')
manifest={'real_code_methods':len(train),'methods_by_project':dict(collections.Counter(r['project'] for r in train)),
 'repair_replay':len(old),'two_file_replay':len(pair),'training_records':len(records),'holdout_project':'Paradox','holdout_methods':len(test),
 'training_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),
 'scope':'Method continuations from real project source are code-completion examples; they are not independently verified real-world bug reports or full-project modifications.'}
(H/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf8');print(json.dumps(manifest,ensure_ascii=False))
