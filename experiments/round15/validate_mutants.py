"""Prove each injected training fault is caught by an actual Unity check."""
import json
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT/'experiments/round14/external/justiceiro-unity-5ca713de52292c5c4aa15729e338dfbe75a0e898/Assets/Scripts'
ASSETS = ROOT/'unity_train15/Assets'
OUT = ROOT/'experiments/round15/mutants'
UNITY = r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe'
gold = {'PlayerHealth.cs':SRC/'Player/PlayerHealth.cs','Barreira.cs':SRC/'Level/Barreira.cs'}
expected = {'heal_cap':'healing cap','overheal':'overheal limit','armor':'armor absorption','negative':'negative damage ignored','lethal':'lethal damage','close':'gate closes toward closed position','open':'gate opens toward open position'}

def main():
    cases=json.loads((OUT/'manifest.json').read_text(encoding='utf-8'))
    results=[]
    try:
        for case in cases:
            for filename, original in gold.items(): shutil.copyfile(original, ASSETS/filename)
            shutil.copyfile(OUT/case['id']/case['file'], ASSETS/case['file'])
            log=OUT/case['id']/'unity.log'
            cmd=[UNITY,'-batchmode','-nographics','-projectPath',str(ROOT/'unity_train15'),'-executeMethod','Round15ReferenceChecks.Run','-logFile',str(log)]
            run=subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            text=log.read_text(encoding='utf-8',errors='replace') if log.exists() else ''
            detected=run.returncode != 0 and ('Exception: '+expected[case['id']]) in text and 'error CS' not in text
            item={'case':case['id'],'unity_exit':run.returncode,'expected_failure':expected[case['id']],'detected':detected}
            results.append(item); print(json.dumps(item),flush=True)
            if not detected: raise RuntimeError('Expected behavior failure was not confirmed: '+case['id'])
    finally:
        for filename, original in gold.items(): shutil.copyfile(original, ASSETS/filename)
        (OUT/'validation.json').write_text(json.dumps(results,indent=2),encoding='utf-8')

if __name__=='__main__': main()
