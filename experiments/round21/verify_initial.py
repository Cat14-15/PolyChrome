import json,pathlib,subprocess
root=pathlib.Path.cwd();h=root/'experiments/round21'; cases=json.loads((h/'cases.json').read_text(encoding='utf8'));stage=h/'project/Assets/Generated'; log=h/'initial_failures.log'
try:
 for c in cases:(stage/c['filename']).write_text(c['initial'],encoding='utf8')
 cmd=[r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe','-batchmode','-nographics','-projectPath',str(h/'project'),'-executeMethod','Round21Checks.Run','-logFile',str(log)]
 subprocess.run(cmd,timeout=240,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 text=log.read_text(encoding='utf8',errors='replace')
 for c in cases:print(c['id'],'detected' if 'R21_FAIL '+c['id']+':' in text else 'NOT_DETECTED')
finally:
 for c in cases:(stage/c['filename']).write_text(c['reference'],encoding='utf8')
