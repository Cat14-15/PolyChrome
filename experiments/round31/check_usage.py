import json,pathlib
from runtime_budget import assess
H=pathlib.Path('experiments/round31');p=H/'token_probe.json';x=json.loads(p.read_text());x['budget_checks']=[assess(y['usage'],context_limit=4096,next_response_reserve=2048,safety_margin=256) for y in x['requests']];p.write_text(json.dumps(x,indent=2),encoding='utf8');print(json.dumps([{'total':v['last_total_tokens'],'cached_in_prompt':v['cached_tokens_in_prompt'],'rollover':v['rollover_recommended']} for v in x['budget_checks']]))
