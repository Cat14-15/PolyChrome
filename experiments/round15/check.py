"""Evaluate one manually reviewed generated repair in an isolated Unity project."""
import argparse
import json
import pathlib
import shutil
import subprocess

ROOT=pathlib.Path(__file__).resolve().parents[2]
CASE=json.loads((ROOT/'experiments/round15/holdout.jsonl').read_text(encoding='utf-8'))
STAGE=ROOT/'unity_holdout15/Assets/Generated'; REFERENCE=ROOT/'experiments/round15/eval_reference'
UNITY=r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe'
CSC=r'C:\Program Files\dotnet\sdk\9.0.312\Roslyn\bincore\csc.dll'

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--folder',required=True);parser.add_argument('--variant',choices=['base','adapter'],required=True);parser.add_argument('--reviewed',action='store_true');parser.add_argument('--diagnostic-salvage',action='store_true');args=parser.parse_args()
    if not args.reviewed:raise ValueError('Generated code must be reviewed before executing it')
    folder=pathlib.Path(args.folder).resolve();out=folder/(('unity_salvage_' if args.diagnostic_salvage else 'unity_check_')+args.variant);out.mkdir(exist_ok=True)
    metadata=json.loads((folder/'transition.json').read_text(encoding='utf-8'));raw=(folder/'transition.response.txt').read_text(encoding='utf-8')
    if '(truncated)' in raw:answer=raw.split('(truncated)',1)[1]
    else:
        marker=metadata['prompt'].splitlines()[-1]
        if marker not in raw:raise ValueError('Cannot identify response boundary')
        answer=raw.split(marker,1)[1]
    answer=answer.split('[ Prompt:',1)[0].strip();(out/'answer.txt').write_text(answer,encoding='utf-8')
    report={'variant':args.variant,'format_ok':False,'standalone_compile_exit':None,'unity_check':'not_run','note':'Copied real source with an artificial mutation plus an authored second file; isolated edit-mode Unity check, not the original full game.'}
    try:
        try:
            try:
                files=json.loads(answer);report['format_ok']=True
            except json.JSONDecodeError as exc:
                if not args.diagnostic_salvage:raise
                files,end=json.JSONDecoder().raw_decode(answer)
                if not answer[end:].strip():raise
                report['format_error']=str(exc);report['salvaged_trailing_text']=answer[end:].strip()
            if not isinstance(files,dict) or set(files)!=set(CASE['files']) or not all(isinstance(v,str) for v in files.values()):raise ValueError('Expected exactly the requested filenames and strings')
        except ValueError as exc:
            report['format_error']=str(exc);return
        sources=[]
        for name in CASE['files']:
            p=out/name;p.write_text(files[name],encoding='utf-8');sources.append(p)
        e=pathlib.Path(r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Data\Managed\UnityEngine')
        refs=list(pathlib.Path(r'C:\Program Files\dotnet\packs\Microsoft.NETCore.App.Ref').glob('9.0.*/ref/net9.0/*.dll'))+list(e.glob('*.dll'))
        rsp=out/'compile.rsp';rsp.write_text('\n'.join(['-nologo','-target:library','-nostdlib','-out:"'+str(out/'candidate.dll')+'"']+['-r:"'+str(x)+'"' for x in refs]+['"'+str(x)+'"' for x in sources]),encoding='utf-8')
        run=subprocess.run(['dotnet',CSC,'@'+str(rsp)],capture_output=True);(out/'compile.log').write_bytes(run.stdout+run.stderr);report['standalone_compile_exit']=run.returncode
        if run.returncode:return
        for name in CASE['files']:(STAGE/name).write_text(files[name],encoding='utf-8')
        log=out/'unity.log';cmd=[UNITY,'-batchmode','-nographics','-projectPath',str(ROOT/'unity_holdout15'),'-executeMethod','Round15HoldoutChecks.Run','-logFile',str(log)]
        unity=subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        text=log.read_text(encoding='utf-8',errors='replace') if log.exists() else ''
        report['unity_exit']=unity.returncode;report['unity_check']='pass' if 'ROUND15_HOLDOUT_PASSED' in text else ('fail' if unity.returncode else 'not_run')
    finally:
        for name in CASE['files']:shutil.copyfile(REFERENCE/name,STAGE/name)
        (out/'result.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report),flush=True)

if __name__=='__main__':main()
