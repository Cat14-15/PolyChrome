import argparse,importlib.util,json,pathlib
H=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('runner',H/'run.py');r=importlib.util.module_from_spec(s);s.loader.exec_module(r)
p=argparse.ArgumentParser();p.add_argument('--attempt',type=int,choices=[0,1],default=0);a=p.parse_args();cases=json.loads((H/'cases.json').read_text(encoding='utf8'));modes=['baseline','relevant','irrelevant'];schedule=[]
for i,c in enumerate(cases):
 order=modes[i%3:]+modes[:i%3];schedule.append({'case':c['id'],'order':order})
(H/'runs').mkdir(exist_ok=True);(H/'runs'/('schedule'+str(a.attempt)+'.json')).write_text(json.dumps(schedule,indent=2),encoding='utf8')
for row in schedule:
 for mode in row['order']:r.prepare(mode,a.attempt,row['case'])
