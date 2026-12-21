"""Generate k samples per Cyan-Eval task with a llama-server (own PID) and score them with the Roslyn judge.
Usage: python run_cyan_eval.py --evalset cyan_eval_v1.jsonl --model ../../models/X.gguf --tag q4 --k 4 [--ngl all|0] [--device Vulkan0|none] [--lora f.gguf] [--limit N] [--extra "args"]
Results are appended per task to results/<tag>.jsonl (resumable)."""
import argparse, json, pathlib, subprocess, sys, time, re, urllib.request, socket
H = pathlib.Path(__file__).resolve().parent; ROOT = H.parents[1]
sys.path.insert(0, str(H))
from judge import judge
SERVER = ROOT / 'runtime' / 'llama-server.exe'


def prompt_for(t):
    p = ('Fix the supplied C# files for the request. Preserve public APIs and unrelated code. '
         'Return only one valid JSON object mapping every supplied filename to its complete corrected source.\n'
         'Request: ' + t['request'] + '\nFiles: ' + json.dumps(t['files'], ensure_ascii=False))
    if t.get('compiler_diagnostic'):
        p += '\nActual diagnostic from the current code:\n' + '\n'.join(t['compiler_diagnostic'])[:1500]
    return p


def strict_json(text):
    text = text.strip()
    m = re.match(r'^```(?:json)?\s*(.*?)\s*```$', text, re.S)
    if m:
        text = m.group(1)

    def uniq(pairs):
        o = {}
        for k, v in pairs:
            if k in o:
                raise ValueError('duplicate key')
            o[k] = v
        return o
    return json.loads(text, object_pairs_hook=uniq)


def score(t, answer):
    r = {'format_ok': False}
    try:
        files = strict_json(answer)
        if not isinstance(files, dict) or set(files) != set(t['files']) or not all(isinstance(v, str) for v in files.values()):
            r['error'] = 'filenames/format'
            return r
    except Exception as e:
        r['error'] = 'json: ' + str(e)[:80]
        return r
    r['format_ok'] = True
    j = judge(files, t['tests'], start=t['files'])
    r.update(compile_ok=bool(j.get('compile_ok')), api_ok=bool(j.get('api_ok', True)), tests_pass=bool(j.get('tests_pass')),
             failures=j.get('failures'), diagnostics=j.get('diagnostics'), api_missing=j.get('api_missing'))
    r['pass'] = r['compile_ok'] and r['api_ok'] and r['tests_pass']
    return r


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--evalset', required=True)
    ap.add_argument('--model', required=True)
    ap.add_argument('--tag', required=True)
    ap.add_argument('--k', type=int, default=1)
    ap.add_argument('--ngl', default='all')
    ap.add_argument('--device', default='')
    ap.add_argument('--lora', default='')
    ap.add_argument('--ctx', type=int, default=8192)
    ap.add_argument('--temp', type=float, default=0.7)
    ap.add_argument('--max-tokens', type=int, default=1536)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--extra', default='')
    ap.add_argument('--schema', action='store_true', help='constrain output with json_schema (keys = filenames)')
    ap.add_argument('--repair', type=int, default=0, help='max repair rounds with compiler diagnostics (no hidden-test info)')
    a = ap.parse_args()
    tasks = [json.loads(l) for l in pathlib.Path(a.evalset).read_text(encoding='utf8').splitlines() if l.strip()]
    if a.limit:
        tasks = tasks[:a.limit]
    out = H / 'results' / (a.tag + '.jsonl')
    out.parent.mkdir(exist_ok=True)
    done = {json.loads(l)['id'] for l in out.read_text(encoding='utf8').splitlines() if l.strip()} if out.exists() else set()
    port = free_port()
    args = [str(SERVER), '-m', a.model, '--host', '127.0.0.1', '--port', str(port), '-c', str(a.ctx), '-ngl', a.ngl, '--fit', 'off',
            '--no-webui', '--reasoning', 'off', '-np', '1']
    if a.device:
        args += ['--device', a.device]
    if a.lora:
        args += ['--lora', a.lora]
    if a.extra:
        args += a.extra.split()
    log = open(H / 'results' / (a.tag + '.server.log'), 'w')
    proc = subprocess.Popen(args, stdout=log, stderr=log, creationflags=0x08000000)
    print('server pid', proc.pid, 'port', port, flush=True)
    try:
        for _ in range(240):
            if proc.poll() is not None:
                raise SystemExit('server exited ' + str(proc.returncode))
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=2)
                break
            except Exception:
                time.sleep(2)
        for t in tasks:
            if t['id'] in done:
                continue
            samples = []
            for i in range(a.k):
                msgs = [{'role': 'user', 'content': prompt_for(t)}]
                rounds = []
                for rd in range(a.repair + 1):
                    payload = {'messages': msgs, 'temperature': a.temp if a.k > 1 else 0.0, 'top_p': 0.95,
                               'max_tokens': a.max_tokens, 'seed': 1000 + i + 100 * rd, 'stream': False}
                    if a.schema:
                        payload['response_format'] = {'type': 'json_schema', 'json_schema': {'name': 'files', 'strict': True, 'schema': {
                            'type': 'object', 'properties': {n: {'type': 'string'} for n in t['files']},
                            'required': list(t['files']), 'additionalProperties': False}}}
                    t0 = time.time()
                    req = urllib.request.Request(f'http://127.0.0.1:{port}/v1/chat/completions', json.dumps(payload).encode(), {'Content-Type': 'application/json'})
                    resp = json.loads(urllib.request.urlopen(req, timeout=900).read())
                    dt = time.time() - t0
                    txt = resp['choices'][0]['message'].get('content') or ''
                    u = resp.get('usage', {})
                    s = score(t, txt)
                    s.update(seconds=round(dt, 2), in_tokens=u.get('prompt_tokens'), out_tokens=u.get('completion_tokens'), answer=txt, round=rd)
                    rounds.append(s)
                    clean = s.get('format_ok') and s.get('compile_ok') and s.get('api_ok')
                    if clean or rd == a.repair:
                        break
                    if not s.get('format_ok'):
                        fb = 'Your answer was not a valid JSON object mapping every filename to its complete source (' + str(s.get('error'))[:120] + '). Return only that JSON object.'
                    elif not s.get('compile_ok'):
                        fb = 'The code does not compile. Compiler diagnostics:' + chr(10) + chr(10).join(s.get('diagnostics') or [])[:1500] + chr(10) + 'Return the corrected JSON object in the same format.'
                    else:
                        fb = 'You removed or changed public members that must be preserved: ' + str(s.get('api_missing', ''))[:300] + '. Return the corrected JSON object.'
                    msgs = msgs + [{'role': 'assistant', 'content': txt}, {'role': 'user', 'content': fb}]
                final = dict(rounds[-1])
                final['attempt_rounds'] = len(rounds)
                final['first_round_pass'] = bool(rounds[0].get('pass'))
                final['total_seconds'] = round(sum(r['seconds'] for r in rounds), 2)
                final['total_out_tokens'] = sum(r.get('out_tokens') or 0 for r in rounds)
                samples.append(final)
            with out.open('a', encoding='utf8') as f:
                f.write(json.dumps({'id': t['id'], 'tier': t['tier'], 'kind': t['kind'], 'lang': t['lang'], 'samples': samples}, ensure_ascii=False) + '\n')
            print(t['id'], ''.join('P' if s.get('pass') else '.' for s in samples), flush=True)
    finally:
        proc.terminate()
        try:
            proc.wait(20)
        except Exception:
            proc.kill()


if __name__ == '__main__':
    main()
