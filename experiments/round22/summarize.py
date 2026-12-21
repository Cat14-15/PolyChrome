import collections
import json
import pathlib
import re

H=pathlib.Path(__file__).resolve().parent
cases=json.loads((H/'cases.json').read_text(encoding='utf8'))
groups=list(dict.fromkeys(c['group'] for c in cases))
summary={}
for mode in ['baseline','improved']:
    attempts=[];calls=0;seconds=0;transitions=[];rates=[]
    for folder in sorted((H/'runs'/mode).glob('attempt*')):
        result=json.loads((folder/'result.json').read_text(encoding='utf8'))
        if len(result['cases'])!=len(cases):continue
        rows=result['cases'];counts={g:sum(rows[c['id']]['status']=='pass' for c in cases if c['group']==g) for g in groups}
        attempts.append(dict(attempt=result['attempt'],passed=counts,statuses={n:r['status'] for n,r in rows.items()}))
        for name,row in rows.items():
            if row.get('carried'):continue
            calls+=1;seconds+=row.get('wall_seconds',0)
            raw=folder/name/'raw.txt'
            if raw.exists():
                match=re.search(r'\[ Prompt: ([\d.]+) t/s \| Generation: ([\d.]+) t/s \]',raw.read_text(encoding='utf8'))
                if match:rates.append(dict(case=name,attempt=result['attempt'],prompt_tps=float(match[1]),generation_tps=float(match[2])))
            if len(attempts)>1:
                prev=json.loads((folder.parent/('attempt'+str(result['attempt']-1))/'result.json').read_text(encoding='utf8'))['cases'][name]
                signature=lambda d: re.sub(r'round22.*?\.cs\(\d+,\d+\)', '<source>',d)
                transitions.append(dict(case=name,attempt=result['attempt'],before=prev['status'],after=row['status'],
                                        identical_diagnostic=signature(prev['diagnostic'])==signature(row['diagnostic']) and bool(row['diagnostic'])))
    summary[mode]=dict(attempts=attempts,calls=calls,generation_compile_seconds=round(seconds,3),
                       transitions=transitions,rates=rates,token_counts='not exposed by this CLI invocation; throughput only')
(H/'summary.json').write_text(json.dumps(summary,indent=2),encoding='utf8')
for mode,entry in summary.items():
    print(mode,'calls',entry['calls'],'seconds',entry['generation_compile_seconds'])
    for attempt in entry['attempts']:print(attempt['attempt'],attempt['passed'])
