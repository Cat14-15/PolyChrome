"""Run one reproducible baseline question and retain raw results locally."""
import datetime
import json
import pathlib
import subprocess
import time
import uuid

ROOT = pathlib.Path(__file__).resolve().parent
MODEL = ROOT / 'models' / 'Qwen3.5-9B-Q4_K_M.gguf'
CLI = ROOT / 'runtime' / 'llama-cli.exe'
PROMPT = ('In Unity C#, what is the difference between Update and FixedUpdate? '
          'Give a short practical example for each.')

def main():
    output = ROOT / 'logs' / (datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:8])
    output.mkdir(parents=True)
    command = [str(CLI), '-m', str(MODEL), '-p', PROMPT, '-n', '2048', '-c', '4096',
               '--temp', '0', '--seed', '42', '-ngl', 'auto', '--device', 'Vulkan1', '--single-turn',
               '--simple-io', '--no-display-prompt', '--reasoning', 'off', '--perf']
    started = time.perf_counter()
    result = {'test': 'unity_update_fixedupdate_baseline', 'model': MODEL.name,
              'model_sha256': '03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8',
              'prompt': PROMPT, 'command': command, 'utc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'note': 'Smoke test only; no automatic correctness score.'}
    try:
        run = subprocess.run(command, capture_output=True, timeout=180)
        stdout = run.stdout.decode('utf-8', errors='replace')
        stderr = run.stderr.decode('utf-8', errors='replace')
        result['exit_code'] = run.returncode
    except subprocess.TimeoutExpired as exc:
        stdout = (exc.stdout or b'').decode('utf-8', errors='replace')
        stderr = (exc.stderr or b'').decode('utf-8', errors='replace')
        result['exit_code'] = None
        result['error'] = 'timeout after 180 seconds'
    except OSError as exc:
        stdout, stderr = '', str(exc)
        result['exit_code'] = None
        result['error'] = str(exc)
    result['wall_seconds'] = round(time.perf_counter() - started, 3)
    (output / 'response.txt').write_text(stdout, encoding='utf-8')
    (output / 'runtime.log').write_text(stderr, encoding='utf-8')
    (output / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'log_folder': str(output), 'exit_code': result['exit_code'], 'wall_seconds': result['wall_seconds']}, ensure_ascii=False))

if __name__ == '__main__':
    main()
