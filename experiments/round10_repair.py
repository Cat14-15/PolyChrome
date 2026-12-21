"""One real compiler-feedback retry on the Q3 EnergyBank response."""
import datetime
import json
import os
import pathlib
import re
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
CASE = ROOT / 'logs/baseline-20261116T104718Z/q3_plain_battery'
MODEL = ROOT / 'models/Qwen3.5-9B-Q3_K_M.gguf'

def main():
    out = ROOT / 'logs' / ('round10-repair-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    out.mkdir(parents=True)
    metadata = json.loads(CASE.with_suffix('.json').read_text(encoding='utf-8'))
    raw = CASE.with_suffix('.response.txt').read_text(encoding='utf-8')
    code = raw.split(metadata['prompt'], 1)[1].split('[ Prompt:', 1)[0].strip()
    code = re.sub(r'^```(?:csharp|cs)?\s*|\s*```$', '', code)
    ref = pathlib.Path(r'C:\Program Files\dotnet\packs\Microsoft.NETCore.App.Ref')
    unity = pathlib.Path(r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Data\Managed\UnityEngine')
    refs = list(ref.glob('9.0.*/ref/net9.0/*.dll')) + list(unity.glob('*.dll'))
    env = dict(os.environ, DOTNET_CLI_UI_LANGUAGE='en-US')
    def compile_code(name, source):
        file = out / (name + '.cs'); file.write_text(source, encoding='utf-8')
        rsp = out / (name + '.rsp')
        rsp.write_text('\n'.join(['-nologo', '-target:library', '-nostdlib', '-out:"' + str(out / (name + '.dll')) + '"'] + ['-r:"' + str(x) + '"' for x in refs] + ['"' + str(file) + '"']), encoding='utf-8')
        run = subprocess.run(['dotnet', r'C:\Program Files\dotnet\sdk\9.0.312\Roslyn\bincore\csc.dll', '@' + str(rsp)], capture_output=True, encoding='utf-8', errors='replace', env=env)
        text = run.stdout + run.stderr
        (out / (name + '.compile.txt')).write_text(text, encoding='utf-8')
        return run.returncode, text
    initial_code, errors = compile_code('before', code)
    if initial_code == 0: raise ValueError('Expected an actual compiler failure; refusing fabricated repair')
    prompt = ('Fix the following complete C# code to satisfy the original requirements and compiler diagnostics. '
              'Return only the complete corrected class, including necessary using directives.\n\n'
              'Requirements: ' + metadata['prompt'] + '\n\nCode:\n' + code + '\n\nCompiler diagnostics:\n' + errors)
    cmd = [str(ROOT / 'runtime/llama-cli.exe'), '-m', str(MODEL), '-p', prompt, '-n', '1024', '-c', '4096', '--temp', '0', '--seed', '42', '-ngl', 'auto', '--device', 'Vulkan1', '--single-turn', '--simple-io', '--no-display-prompt', '--reasoning', 'off', '--perf']
    started = time.perf_counter()
    run = subprocess.run(cmd, capture_output=True, timeout=180)
    output = run.stdout.decode('utf-8', errors='replace')
    (out / 'raw_response.txt').write_text(output, encoding='utf-8')
    (out / 'runtime.log').write_text(run.stderr.decode('utf-8', errors='replace'), encoding='utf-8')
    if run.returncode: raise RuntimeError('Model exited: ' + str(run.returncode))
    if '(truncated)' in output:
        answer = output.split('(truncated)', 1)[1]
    elif prompt in output:
        answer = output.split(prompt, 1)[1]
    else:
        raise ValueError('Could not identify answer boundary')
    answer = answer.split('[ Prompt:', 1)[0].strip()
    answer = re.sub(r'^```(?:csharp|cs)?\s*|\s*```$', '', answer)
    after_code, _ = compile_code('after', answer)
    result = {'prompt': prompt, 'command': cmd, 'before_compile_exit': initial_code, 'after_compile_exit': after_code, 'wall_seconds': round(time.perf_counter()-started, 3), 'note':'Standalone Roslyn with Unity references, not a Unity Editor runtime or behavioral test.'}
    (out / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'folder':str(out), 'before_compile_exit':initial_code, 'after_compile_exit':after_code, 'wall_seconds':result['wall_seconds']}), flush=True)

if __name__ == '__main__': main()
