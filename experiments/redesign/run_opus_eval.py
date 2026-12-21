"""Opus 5.5 baseline on Cyan-Eval via the Claude Code CLI (-p, no tools, empty cwd, no repo access).
Same prompt text as the local model. Records raw answer, model id, timestamp, token usage, cost.
Usage: python run_opus_eval.py --tag opus_single --samples 1 [--ids file.txt] [--repair 0] [--max-calls N]
Call counter: results/opus_calls.txt (one line per CLI call)."""
import argparse, json, pathlib, subprocess, sys, tempfile, time, datetime, os, threading, concurrent.futures
H = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(H))
from run_cyan_eval import prompt_for, score
CLI = pathlib.Path(os.environ['LOCALAPPDATA']) / 'Claude-Data/claude_pzs8sxrjxfjjc/claude-code/2.1.325/806e0a45e6f5/claude.exe'
CALLS = H / 'results' / 'opus_calls.txt'
lock = threading.Lock()
EMPTY = pathlib.Path(tempfile.gettempdir()) / 'opus_eval_cwd'
EMPTY.mkdir(exist_ok=True)


def call(prompt, tag, max_calls):
    with lock:
        n = sum(1 for _ in CALLS.open()) if CALLS.exists() else 0
        if n >= max_calls:
            raise SystemExit('call budget reached %d' % n)
        with CALLS.open('a') as f:
            f.write('%s %s\n' % (datetime.datetime.now().isoformat(timespec='seconds'), tag))
    t0 = time.time()
    p = subprocess.run([str(CLI), '-p', '--model', 'claude-opus-5-5', '--tools', '', '--output-format', 'json', '--disable-slash-commands'],
                       input=prompt, capture_output=True, text=True, timeout=600, cwd=str(EMPTY), encoding='utf8')
    try:
        j = json.loads(p.stdout)
    except Exception:
        return {'error': 'cli: ' + (p.stdout + p.stderr)[:300], 'seconds': time.time() - t0}
    if j.get('is_error'):
        return {'error': 'api: ' + str(j.get('result'))[:300], 'seconds': time.time() - t0}
    mu = j.get('modelUsage', {})
    return {'text': j.get('result') or '', 'seconds': time.time() - t0, 'cost': j.get('total_cost_usd'),
            'model': list(mu.keys()), 'usage': {k: v for k, v in (j.get('usage') or {}).items() if k in ('input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens')}}


def run_task(t, a):
    samples = []
    for i in range(a.samples):
        msgs_prompt = prompt_for(t)
        rounds = []
        for rd in range(a.repair + 1):
            r = call(msgs_prompt, a.tag + ':' + t['id'], a.max_calls)
            if 'error' in r:
                rounds.append({'format_ok': False, 'error': r['error'], 'round': rd, 'cli_error': True})
                break
            s = score(t, r['text'])
            s.update(answer=r['text'], seconds=round(r['seconds'], 1), cost=r['cost'], model=r['model'], usage=r['usage'], round=rd,
                     when=datetime.datetime.now().isoformat(timespec='seconds'))
            rounds.append(s)
            if (s.get('format_ok') and s.get('compile_ok') and s.get('api_ok')) or rd == a.repair:
                break
            if not s.get('format_ok'):
                fb = 'Your previous answer was not a valid JSON object mapping every filename to its complete source (' + str(s.get('error'))[:120] + '). Return only that JSON object.'
            elif not s.get('compile_ok'):
                fb = 'Your previous code does not compile. Compiler diagnostics:\n' + '\n'.join(s.get('diagnostics') or [])[:1500] + '\nReturn the corrected JSON object in the same format.'
            else:
                fb = 'Your previous code removed or changed public members that must be preserved: ' + str(s.get('api_missing'))[:300] + '. Return the corrected JSON object.'
            msgs_prompt = msgs_prompt + '\n\nPrevious answer:\n' + r['text'] + '\n\n' + fb
        final = dict(rounds[-1])
        final['attempt_rounds'] = len(rounds)
        final['first_round_pass'] = bool(rounds[0].get('pass'))
        samples.append(final)
    return {'id': t['id'], 'tier': t['tier'], 'kind': t['kind'], 'lang': t['lang'], 'samples': samples}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--evalset', default=str(H / 'cyan_eval_v1.jsonl'))
    ap.add_argument('--tag', required=True)
    ap.add_argument('--samples', type=int, default=1)
    ap.add_argument('--repair', type=int, default=0)
    ap.add_argument('--ids', default='')
    ap.add_argument('--workers', type=int, default=3)
    ap.add_argument('--max-calls', type=int, default=330)
    a = ap.parse_args()
    tasks = [json.loads(l) for l in pathlib.Path(a.evalset).read_text(encoding='utf8').splitlines() if l.strip()]
    if a.ids:
        want = set(pathlib.Path(a.ids).read_text().split())
        tasks = [t for t in tasks if t['id'] in want]
    out = H / 'results' / (a.tag + '.jsonl')
    done = {json.loads(l)['id'] for l in out.read_text(encoding='utf8').splitlines() if l.strip()} if out.exists() else set()
    todo = [t for t in tasks if t['id'] not in done]
    with concurrent.futures.ThreadPoolExecutor(a.workers) as ex:
        for r in ex.map(lambda t: run_task(t, a), todo):
            with lock, out.open('a', encoding='utf8') as f:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
            print(r['id'], ''.join('P' if s.get('pass') else ('E' if s.get('cli_error') else '.') for s in r['samples']), flush=True)


if __name__ == '__main__':
    main()
