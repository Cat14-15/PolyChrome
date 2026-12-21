"""Measure a local llama.cpp router alternating two untrained GGUF models."""
import datetime
import argparse
import json
import pathlib
import subprocess
import threading
import time
import urllib.error
import urllib.request

import psutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 18991
BASE = 'http://127.0.0.1:' + str(PORT)

def request(path, body=None, timeout=120):
    payload = None if body is None else json.dumps(body).encode('utf-8')
    req = urllib.request.Request(BASE + path, data=payload, headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.load(response)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--models-max', type=int, choices=[1, 2], default=1)
    parser.add_argument('--label', default='round7-swap')
    parser.add_argument('--primary-fragment', default='Qwen3.5-9B-Q4_K_M')
    parser.add_argument('--gpu-layers', default='auto')
    parser.add_argument('--fit-mode', choices=['on', 'off'], default='on')
    args = parser.parse_args()
    out = ROOT / 'logs' / (args.label + '-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    out.mkdir(parents=True)
    command = [str(ROOT / 'runtime/llama-server.exe'), '--models-dir', str(ROOT / 'models'), '--models-max', str(args.models_max), '--host', '127.0.0.1', '--port', str(PORT), '--device', 'Vulkan1', '-ngl', args.gpu_layers, '--fit', args.fit_mode, '-c', '2048']
    metadata = {'command': command, 'note': 'Two untrained GGUF models; not yet specialized heads or an agent. Times include load, prompt processing and full response. Global GPU memory includes other processes.', 'requests': [], 'samples': []}
    stop = threading.Event()
    started = time.monotonic()
    process = None
    def monitor():
        while not stop.wait(1):
            try:
                gpu = subprocess.run(['nvidia-smi', '--query-gpu=memory.used', '--format=csv,noheader,nounits'], capture_output=True, text=True, timeout=5)
                descendants = psutil.Process(process.pid).children(recursive=True) if process and process.poll() is None else []
                workers = [p for p in descendants if 'llama-server' in p.name().lower()]
                metadata['samples'].append({'elapsed_seconds': round(time.monotonic()-started, 2), 'global_gpu_mib': int(gpu.stdout.strip().splitlines()[0]) if gpu.returncode == 0 and gpu.stdout.strip() else None, 'server_worker_pids': [p.pid for p in workers], 'worker_rss_bytes': sum(p.memory_info().rss for p in workers)})
            except (psutil.Error, OSError, ValueError, subprocess.TimeoutExpired):
                continue
    with (out / 'server.log').open('w', encoding='utf-8') as log:
        try:
            process = subprocess.Popen(command, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            thread = threading.Thread(target=monitor, daemon=True); thread.start()
            deadline = time.monotonic() + 90
            while True:
                if process.poll() is not None: raise RuntimeError('Router exited: ' + str(process.returncode))
                try:
                    models = request('/v1/models', timeout=2)
                    break
                except (urllib.error.URLError, TimeoutError):
                    if time.monotonic() >= deadline: raise TimeoutError('Router not ready')
                    time.sleep(1)
            metadata['model_list'] = models
            names = [m['id'] for m in models.get('data', [])]
            def select(fragment):
                found = [name for name in names if fragment.lower() in name.lower()]
                if len(found) != 1: raise ValueError('Model not uniquely found: ' + fragment + ' in ' + repr(names))
                return found[0]
            large, small = select(args.primary_fragment), select('Qwen3.5-0.8B-Q4_K_M')
            for label, model, prompt in [('unity', large, 'In one sentence, what is Unity FixedUpdate used for?'), ('research', small, 'In one sentence, what is retrieval augmented generation?'), ('unity_again', large, 'In one sentence, what is Unity Update used for?')]:
                before = request('/v1/models')
                t0 = time.perf_counter()
                response = request('/v1/chat/completions', {'model': model, 'messages':[{'role':'user','content':prompt}], 'temperature':0, 'max_tokens':64, 'chat_template_kwargs':{'enable_thinking':False}}, timeout=180)
                elapsed = time.perf_counter() - t0
                after = request('/v1/models')
                record = {'label':label, 'model':model, 'prompt':prompt, 'wall_seconds':round(elapsed,3), 'response':response, 'models_before':before, 'models_after':after}
                metadata['requests'].append(record)
                (out / (label + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding='utf-8')
                print(json.dumps({'label':label, 'wall_seconds':record['wall_seconds']}), flush=True)
            metadata['status'] = 'completed'
        except Exception as exc:
            metadata['status'] = 'failed'; metadata['error'] = repr(exc)
            raise
        finally:
            stop.set()
            try: children = psutil.Process(process.pid).children(recursive=True) if process and process.poll() is None else []
            except psutil.Error: children = []
            if process and process.poll() is None:
                process.terminate()
                try: process.wait(timeout=15)
                except subprocess.TimeoutExpired: process.kill(); process.wait()
            for child in children:
                try:
                    if child.is_running(): child.terminate()
                except psutil.Error: pass
            psutil.wait_procs(children, timeout=5)
            if 'thread' in locals(): thread.join(timeout=6)
            (out / 'result.json').write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding='utf-8')
            print('log_folder:', out, flush=True)

if __name__ == '__main__': main()
