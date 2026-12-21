"""Summarize only completed model/trial results; fail on incomplete checks."""
import collections,json,pathlib,statistics
H=pathlib.Path(__file__).resolve().parent
cases=json.loads((H/'holdout_cases.json').read_text(encoding='utf8'));modes=['base','lora','expert4','expert10'];result={}
for mode in modes:
 trials=[]
 for t in (0,1):
  p=H/'evaluation'/mode/f'trial{t}'/'result.json'
  rows=json.loads(p.read_text(encoding='utf8'))['cases']
  if set(rows)!={x['id'] for x in cases} or any(x['status'] in ('generated','pending_review','unity_not_run') for x in rows.values()):raise ValueError('incomplete '+str(p))
  trials.append(rows)
 ids=[c['id'] for c in cases];groups=collections.defaultdict(list)
 for c in cases:groups[c['family']].append(c['id'])
 gen=[r['metrics']['generation_seconds'] for trial in trials for r in trial.values() if r.get('metrics',{}).get('generation_seconds') is not None]
 result[mode]={'pass1':sum(x['status']=='pass' for t in trials for x in t.values())/(2*len(ids)),
  'pass_at_2':sum(any(t[i]['status']=='pass' for t in trials) for i in ids)/len(ids),
  'trials':[dict(collections.Counter(x['status'] for x in t.values())) for t in trials],
  'families':{g:{'variants':len(v),'pass_at_2':sum(any(t[i]['status']=='pass' for t in trials) for i in v)/len(v)} for g,v in groups.items()},
  'median_generation_seconds':statistics.median(gen) if gen else None}
out=H/'comparison.json';out.write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result,indent=2))
