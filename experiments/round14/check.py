"""Validate manually reviewed model output using the isolated Unity holdout project."""
import argparse
import json
import pathlib
import re
import shutil
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
CASES = [json.loads(line) for line in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
STAGE = ROOT/'unity_holdout14/Assets/Generated'
REFERENCE = ROOT/'experiments/round14/reference'
UNITY = r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe'
CSC = r'C:\Program Files\dotnet\sdk\9.0.312\Roslyn\bincore\csc.dll'

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', required=True)
    parser.add_argument('--variant', required=True, choices=['base','adapter'])
    parser.add_argument('--case-filter', help='Comma-separated case IDs; other cases are intentionally not run')
    parser.add_argument('--reviewed', action='store_true', help='Required: inspect all generated source before executing it')
    args = parser.parse_args()
    if not args.reviewed: raise ValueError('Generated code must be reviewed before Unity executes it')
    folder = pathlib.Path(args.folder).resolve()
    out = folder/('unity_check_'+args.variant); out.mkdir(exist_ok=True)
    unity_refs = pathlib.Path(r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Data\Managed\UnityEngine')
    refs = list(pathlib.Path(r'C:\Program Files\dotnet\packs\Microsoft.NETCore.App.Ref').glob('9.0.*/ref/net9.0/*.dll')) + list(unity_refs.glob('*.dll'))
    results = {}
    try:
        selected = set(args.case_filter.split(',')) if args.case_filter else {case['id'] for case in CASES}
        if not selected or not selected.issubset({case['id'] for case in CASES}): raise ValueError('Invalid case filter')
        for case in CASES:
            name = case['id']; case_dir = out/name; case_dir.mkdir(exist_ok=True)
            if name not in selected:
                for filename in case['files']: (STAGE/filename).write_text('// Case intentionally not run.\n', encoding='utf-8')
                continue
            meta = json.loads((folder/(name+'.json')).read_text(encoding='utf-8'))
            raw = (folder/(name+'.response.txt')).read_text(encoding='utf-8')
            if '(truncated)' in raw: answer = raw.split('(truncated)',1)[1]
            else:
                marker = meta['prompt'].splitlines()[-1]
                if marker not in raw: raise ValueError('Cannot find answer boundary: '+name)
                answer = raw.split(marker,1)[1]
            answer = answer.split('[ Prompt:',1)[0].strip()
            (case_dir/'answer.txt').write_text(answer,encoding='utf-8')
            issue = None
            try:
                files = json.loads(answer)
                if not isinstance(files,dict) or set(files) != set(case['files']) or not all(isinstance(v,str) for v in files.values()):
                    raise ValueError('Must contain exactly the requested filenames and string contents')
            except (ValueError, json.JSONDecodeError) as exc:
                files = {}; issue = str(exc)
            sources = []
            for filename in case['files']:
                source = case_dir/filename
                source.write_text(files.get(filename,''),encoding='utf-8')
                sources.append(source)
            if issue is None:
                rsp=case_dir/'compile.rsp'
                rsp.write_text('\n'.join(['-nologo','-target:library','-nostdlib','-out:"'+str(case_dir/'candidate.dll')+'"']+['-r:"'+str(x)+'"' for x in refs]+['"'+str(x)+'"' for x in sources]),encoding='utf-8')
                compile_run = subprocess.run(['dotnet',CSC,'@'+str(rsp)],capture_output=True)
                (case_dir/'compile.log').write_bytes(compile_run.stdout+compile_run.stderr)
                compile_exit = compile_run.returncode
            else: compile_exit = None
            results[name] = {'format_ok':issue is None, 'format_error':issue, 'standalone_compile_exit':compile_exit}
            for filename in case['files']:
                (STAGE/filename).write_text(files[filename] if issue is None and compile_exit == 0 else '// Case did not pass format or standalone compilation.\n',encoding='utf-8')
        unity_log=out/'unity.log'
        cmd=[UNITY,'-batchmode','-nographics','-projectPath',str(ROOT/'unity_holdout14'),'-executeMethod','Round14HoldoutChecks.Run','-logFile',str(unity_log)]
        run=subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        log=unity_log.read_text(encoding='utf-8',errors='replace') if unity_log.exists() else ''
        for case in CASES:
            name=case['id']
            if name not in results: continue
            row=results[name]
            row['unity_check'] = ('not_run' if row['standalone_compile_exit'] != 0 else ('pass' if 'ROUND14_PASS '+name in log else ('fail' if 'ROUND14_FAIL '+name+':' in log else 'not_run')))
        report={'variant':args.variant,'unity_exit':run.returncode,'cases':results,'note':'Three synthetic tasks and one adapted real-project task; isolated edit-mode Unity checks, not an autonomous file-editing agent or gameplay simulation.'}
        (out/'result.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
        print(json.dumps(report),flush=True)
    finally:
        for case in CASES:
            for name in case['files']: shutil.copyfile(REFERENCE/name,STAGE/name)

if __name__=='__main__': main()
