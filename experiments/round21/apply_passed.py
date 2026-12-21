"""Apply Unity-tested, reviewed files to isolated task copies only."""
import argparse,json,pathlib
R=pathlib.Path(__file__).resolve().parents[2];H=R/'experiments/round21'; cases=json.loads((H/'cases.json').read_text(encoding='utf8'));p=argparse.ArgumentParser();p.add_argument('--folder',required=True);p.add_argument('--reviewed',action='store_true');a=p.parse_args()
if not a.reviewed:raise SystemExit('Review required')
out=pathlib.Path(a.folder).resolve()/'unity_check_base';report=json.loads((out/'result.json').read_text(encoding='utf8'))
for c in cases:
 row=report['cases'].get(c['id']);
 if not row or row['status']!='pass':continue
 source=out/c['id']/c['filename']; target=H/'tasks'/c['id']/'Assets/Scripts'/c['filename'];root=(H/'tasks').resolve()
 if not target.resolve().is_relative_to(root):raise ValueError('Target outside task copies')
 target.write_text(source.read_text(encoding='utf8'),encoding='utf8');print(c['id'], 'applied')
