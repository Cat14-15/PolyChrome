"""Prepare separately licensed Unity source plus replay for a second training phase."""
import collections,hashlib,json,pathlib,random,re
from transformers import AutoTokenizer
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
tok=AutoTokenizer.from_pretrained(R/'models/Qwen3.5-9B-training',local_files_only=True)
prior=[json.loads(x) for x in (H/'methods.jsonl').read_text(encoding='utf8').splitlines()]
seen={x['method_sha256'] for x in prior};external=[];cache={}
for x in map(json.loads,(H/'external_methods.jsonl').read_text(encoding='utf8').splitlines()):
 if x['method_sha256'] in seen:continue
 path=pathlib.Path(x['path']);source=cache.setdefault(str(path),path.read_text(encoding='utf-8-sig'))
 # Avoid files carrying individual copyright/license notices pending separate review.
 if re.search(r'(?i)\b(copyright|licen[cs]e|licensed)\b',source):continue
 p=tok(x['messages'][0]['content'],add_special_tokens=False)['input_ids'];a=tok(x['messages'][1]['content'],add_special_tokens=False)['input_ids']
 if len(p)>900 or len(a)>192:continue
 seen.add(x['method_sha256']);external.append(x)
if not external:raise ValueError('no eligible external source')
old=[json.loads(x) for x in (R/'experiments/round39/training_v2.jsonl').read_text(encoding='utf8').splitlines()]
pair=[json.loads(x) for x in (R/'experiments/round41/training.jsonl').read_text(encoding='utf8').splitlines()]
pair=[x for x in pair if x['messages'][0]['content'].startswith('Fix both supplied C# files')]
real=[x for x in prior if x['split']=='train'];random.Random(422).shuffle(real);random.Random(422).shuffle(old)
records=[{'messages':x['messages']} for x in external]+[{'messages':x['messages']} for x in real[:64]]+old[:96]+pair
random.Random(422).shuffle(records)
def size(m):return len(tok(tok.apply_chat_template(m,tokenize=False,add_generation_prompt=False,enable_thinking=False),add_special_tokens=False)['input_ids'])
first=min(range(len(records)),key=lambda i:size(records[i]['messages']));records.insert(0,records.pop(first))
path=H/'training_phase2.jsonl';path.write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in records),encoding='utf8')
manifest={'external_methods':len(external),'external_by_project':dict(collections.Counter(x['project'] for x in external)),
 'real_project_replay':min(64,len(real)),'repair_replay':min(96,len(old)),'two_file_replay':len(pair),'training_records':len(records),
 'training_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),
 'source_revisions':{'UnityLibrary':'6cb028c78ae711cd10fc78943d605a6b79dc5d3a','Unguided':'4ed0a7ad6fe2c6e56795af8c590d7aecee11ad37'},
 'limitations':'Public code continuations, not verified bug-fix tasks; exact deduplication cannot detect all similar code.'}
(H/'manifest_phase2.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf8');print(json.dumps(manifest,ensure_ascii=False))
