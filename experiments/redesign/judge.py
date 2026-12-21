"""Run candidate C# files against hidden tests with the Roslyn Judge (real UnityEngine.CoreModule reference)."""
import json, pathlib, subprocess, tempfile, os
H = pathlib.Path(__file__).resolve().parent
DLL = H / 'judge/bin/Release/net9.0/Judge.dll'
FLAGS = 0x08000000 if os.name == 'nt' else 0  # CREATE_NO_WINDOW

def _run(args, timeout):
    p = subprocess.run(['dotnet', str(DLL)] + args, capture_output=True, text=True, timeout=timeout, creationflags=FLAGS)
    out = p.stdout.strip().splitlines()
    return json.loads(out[-1]) if out else {'fatal': p.stderr[:500]}

def judge(files, tests, start=None, run_timeout=10):
    """files: {name: src}. Returns dict(compile_ok, diagnostics, api_ok, tests_pass, failures)."""
    with tempfile.TemporaryDirectory() as d:
        spec = pathlib.Path(d) / 'spec.json'
        spec.write_text(json.dumps({'files': files, 'tests': tests, 'start': start}), encoding='utf8')
        dll = str(pathlib.Path(d) / 'c.dll')
        try:
            r = _run(['compile', str(spec), dll], 60)
        except subprocess.TimeoutExpired:
            return {'compile_ok': False, 'diagnostics': ['compile timeout'], 'tests_pass': False}
        if not r.get('compile_ok'):
            r['tests_pass'] = False
            return r
        try:
            t = _run(['run', dll], run_timeout)
        except subprocess.TimeoutExpired:
            r.update(tests_pass=False, failures=['TIMEOUT (infinite loop?)'])
            return r
        r['failures'] = t.get('failures', [t.get('error') or t.get('fatal')])
        r['tests_pass'] = bool(t.get('ran')) and not t.get('failures')
        return r
