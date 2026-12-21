"""Run a small, held-out Unity C# baseline; save prompts and raw outputs."""
import datetime
import json
import pathlib
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parent
MODEL = ROOT / 'models' / 'Qwen3.5-9B-Q4_K_M.gguf'
MODEL_SHA256 = '03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8'
CLI = ROOT / 'runtime' / 'llama-cli.exe'
GPU_LAYERS = 'auto'
FIT_MODE = None
LORA_PATH = None
CASES = {
    'input_physics': 'Write one complete Unity C# MonoBehaviour script for a 3D Rigidbody player. Read horizontal input and Space key presses in Update, apply horizontal movement and a single queued jump impulse in FixedUpdate. Preserve vertical velocity, use the legacy Input API, and prevent a held key from repeatedly triggering jumps. Return code only.',
    'event_lifecycle': 'Write one complete Unity C# MonoBehaviour script with a serialized UnityEngine.UI.Button and a private integer counter. Subscribe a method in OnEnable and unsubscribe it in OnDisable. Each click increments the counter and logs its value. Handle a missing button safely. Return code only.',
    'cooldown': 'Write one complete Unity C# MonoBehaviour script exposing public bool TryUse(). The first call succeeds, then calls fail for 2 seconds of scaled game time, and the next eligible call succeeds. Initialize correctly even if game time starts at zero, and do not use a coroutine. Return code only.',
}

def main():
    folder = ROOT / 'logs' / ('baseline-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    folder.mkdir(parents=True)
    for case, prompt in CASES.items():
        command = [str(CLI), '-m', str(MODEL), '-p', prompt, '-n', '2048', '-c', '4096', '--temp', '0', '--seed', '42', '-ngl', GPU_LAYERS, '--device', 'Vulkan1', '--single-turn', '--simple-io', '--no-display-prompt', '--reasoning', 'off', '--perf']
        if FIT_MODE:
            command.extend(['--fit', FIT_MODE])
        if LORA_PATH:
            command.extend(['--lora', str(LORA_PATH)])
        start = time.perf_counter()
        try:
            run = subprocess.run(command, capture_output=True, timeout=180)
            stdout, stderr, code, error = run.stdout, run.stderr, run.returncode, None
        except subprocess.TimeoutExpired as exc:
            stdout, stderr, code, error = exc.stdout or b'', exc.stderr or b'', None, 'timeout after 180 seconds'
        except OSError as exc:
            stdout, stderr, code, error = b'', str(exc).encode(), None, str(exc)
        (folder / (case + '.response.txt')).write_text(stdout.decode('utf-8', errors='replace'), encoding='utf-8')
        (folder / (case + '.runtime.log')).write_text(stderr.decode('utf-8', errors='replace'), encoding='utf-8')
        result = {'case': case, 'prompt': prompt, 'command': command, 'model_sha256': MODEL_SHA256, 'exit_code': code, 'error': error, 'wall_seconds': round(time.perf_counter() - start, 3)}
        (folder / (case + '.json')).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps({'case': case, 'exit_code': code, 'wall_seconds': result['wall_seconds']}), flush=True)
    print('log_folder:', folder, flush=True)

if __name__ == '__main__':
    main()
