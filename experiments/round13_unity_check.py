"""Compile generated repairs individually and run independent Unity holdout checks."""
import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
CASES = [json.loads(line) for line in (ROOT / 'training/round13_holdout.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
GENERATED = ROOT / 'unity_eval/Assets/Round13Generated'
GOLDEN = ROOT / 'training/round13_golden'
UNITY = r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe'
CSC = r'C:\Program Files\dotnet\sdk\9.0.312\Roslyn\bincore\csc.dll'

def extract(raw):
    text = raw.strip()
    fenced = re.search(r'```(?:csharp|cs)?\s*([\s\S]*?)```', text, re.IGNORECASE)
    if fenced:
        return fenced.group(1).strip(), bool(text[:fenced.start()].strip() or text[fenced.end():].strip())
    return re.sub(r'^```(?:csharp|cs)?\s*', '', text, flags=re.IGNORECASE), False

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', required=True)
    parser.add_argument('--variant', required=True, choices=['base', 'specialize', 'iq2', 'iq2_adapter'])
    args = parser.parse_args()
    folder = pathlib.Path(args.folder).resolve()
    out = folder / ('unity_check_' + args.variant)
    out.mkdir(exist_ok=True)
    unity_refs = pathlib.Path(r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Data\Managed\UnityEngine')
    refs = list(pathlib.Path(r'C:\Program Files\dotnet\packs\Microsoft.NETCore.App.Ref').glob('9.0.*/ref/net9.0/*.dll')) + list(unity_refs.glob('*.dll'))
    results = {}
    try:
        for case in CASES:
            name, cls = case['id'], case['class']
            if args.variant in ('base', 'specialize'):
                data = json.loads((folder / (args.variant + '-' + name + '.json')).read_text(encoding='utf-8'))
                response = data['response']
            else:
                data = json.loads((folder / (name + '.json')).read_text(encoding='utf-8'))
                raw = (folder / (name + '.response.txt')).read_text(encoding='utf-8')
                if '(truncated)' in raw:
                    response = raw.split('(truncated)', 1)[1]
                else:
                    marker = data['prompt'].splitlines()[-1]
                    if marker not in raw: raise ValueError('Cannot locate response boundary for ' + name)
                    response = raw.split(marker, 1)[1]
                response = response.split('[ Prompt:', 1)[0]
            code, extra = extract(response)
            source = out / (cls + '.cs'); source.write_text(code, encoding='utf-8')
            rsp = out / (name + '.rsp')
            rsp.write_text('\n'.join(['-nologo','-target:library','-nostdlib','-out:"'+str(out/(name+'.dll'))+'"'] + ['-r:"'+str(ref)+'"' for ref in refs] + ['"'+str(source)+'"']), encoding='utf-8')
            compile_result = subprocess.run(['dotnet', CSC, '@'+str(rsp)], capture_output=True)
            (out / (name + '.compile.log')).write_bytes(compile_result.stdout + compile_result.stderr)
            results[name] = {'standalone_compile_exit':compile_result.returncode, 'extra_prose':extra}
            target = GENERATED / (cls + '.cs')
            target.write_text(code if compile_result.returncode == 0 else '// The model response failed standalone compilation.\n', encoding='utf-8')
        unity_log = out / 'unity.log'
        cmd = [UNITY, '-batchmode','-nographics','-projectPath',str(ROOT/'unity_eval'),'-executeMethod','Round13HoldoutChecks.Run','-logFile',str(unity_log)]
        run = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=240, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        log = unity_log.read_text(encoding='utf-8', errors='replace') if unity_log.exists() else ''
        for case in CASES:
            name = case['id']
            results[name]['unity_check'] = 'pass' if ('ROUND13_PASS ' + name) in log else ('fail' if ('ROUND13_FAIL ' + name + ':') in log else 'not_run')
        report = {'variant':args.variant, 'unity_exit':run.returncode, 'cases':results, 'note':'Edit-mode tests manually invoke trigger callback; not physics simulation. Standalone .NET 9 check precedes Unity.'}
        (out / 'result.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
        print(json.dumps(report), flush=True)
    finally:
        for case in CASES:
            name = case['class'] + '.cs'
            shutil.copyfile(GOLDEN / name, GENERATED / name)

if __name__ == '__main__': main()
