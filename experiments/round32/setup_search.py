import json,pathlib,shutil
H=pathlib.Path(__file__).resolve().parent;assets=H/'project/Assets';cases=json.loads((H/'cases.json').read_text(encoding='utf8'))
files=[p for p in assets.rglob('*.cs') if '/Editor/' not in p.as_posix() and '/TutorialInfo/' not in p.as_posix()]
for case in cases:
 dest=H/'search_index'/case['id'];dest.mkdir(parents=True,exist_ok=False)
 for src in files:
  rel=src.relative_to(assets);out=dest/rel;out.parent.mkdir(parents=True,exist_ok=True)
  if src.name==case['target'] and src.parent.name=='Scripts' and src.parent.parent.name=='DalmaruIntro':shutil.copyfile(H/'fixtures'/case['id']/src.name,out)
  else:shutil.copyfile(src,out)
print('indexed',len(files),'real project scripts per task, test code excluded')
