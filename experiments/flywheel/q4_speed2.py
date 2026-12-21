# 수정 작업 속도(12-05): 실제 에이전트처럼 C# 파일을 주고 SEARCH/REPLACE 수정 블록을 쓰게 한다(기존 코드를 많이 베껴 쓰는 출력).
# 3문제 x 1회, 쓰기 속도(tg)와 생성 토큰 합을 출력. 서버는 PID 로만 종료.
import json, subprocess, sys, time, urllib.request, os
B = r'C:\Users\user\Desktop\Data\Project\PolyChrome'
srv, model = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
extra = sys.argv[3:]
PORT = 8898
log = open(os.path.join(B, 'experiments', 'flywheel', 'q4_speed2.log'), 'a', encoding='utf-8')
args = [srv, '-m', model, '--host', '127.0.0.1', '--port', str(PORT), '-c', '20480', '-ngl', '99', '--fit', 'off', '--no-webui',
        '--reasoning', 'off', '-t', '8', '-np', '1', '--device', os.environ.get('Q4_DEV', 'CUDA0')] + extra
log.write('\n==== ' + ' '.join(args) + '\n'); log.flush()
p = subprocess.Popen(args, stdout=log, stderr=log, creationflags=0x08000000)
t0 = time.time()
src = open(os.path.join(B, 'demo', 'TinyAngler', 'Assets', 'Scripts', 'FishGame.cs'), encoding='utf-8').read() if os.path.exists(os.path.join(B, 'demo', 'TinyAngler', 'Assets', 'Scripts', 'FishGame.cs')) else None
if src is None:
    import glob
    f = glob.glob(os.path.join(B, 'demo', 'TinyAngler', 'Assets', '**', 'FishGame.cs'), recursive=True)[0]
    src = open(f, encoding='utf-8').read()
src = src[:20000]
tasks = [
    'Rename every use of the local variable names in the method that sells fish so they are more descriptive, keeping behavior identical. Output one edit block: SEARCH with the whole original method copied exactly, then REPLACE with the whole new method.',
    'Add a null check at the start of every public method in the first 120 lines. Output edit blocks (SEARCH exact original lines / REPLACE new lines) for each method.',
    'The upgrade cost formula is wrong: it should grow by 50% per level. Find it and output one edit block whose SEARCH copies the whole surrounding method exactly and whose REPLACE is the fixed whole method.',
]
try:
    for _ in range(600):
        if p.poll() is not None: print('EXIT', p.returncode); sys.exit(1)
        try:
            if urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health', timeout=2).status == 200: break
        except Exception: pass
        time.sleep(1)
    print('load_secs', round(time.time() - t0))
    gen = 0; secs = 0.0; pps = []
    for i, tk in enumerate(tasks):
        msgs = [{'role': 'system', 'content': 'You are a Unity C# coding agent. Edit blocks look like:\n<<<<<<< SEARCH\n(exact original lines)\n=======\n(new lines)\n>>>>>>> REPLACE'},
                {'role': 'user', 'content': '// FishGame.cs\n' + src + '\n\n' + tk}]
        body = json.dumps({'messages': msgs, 'temperature': 0.6, 'top_p': 0.95, 'max_tokens': 700, 'seed': 11 + i, 'cache_prompt': True}).encode()
        r = json.load(urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{PORT}/v1/chat/completions', body, {'Content-Type': 'application/json'}), timeout=900))
        t = r.get('timings', {})
        gen += t.get('predicted_n', 0); secs += t.get('predicted_ms', 0) / 1000; pps.append(t.get('prompt_per_second', 0))
        print(f"task{i}: gen_n {t.get('predicted_n')} tg_tps {round(t.get('predicted_per_second', 0), 1)} draft_n {t.get('draft_n')} accepted {t.get('draft_n_accepted')}")
    print(f'edit: gen_total {gen} tg_avg {round(gen / max(secs, 1e-9), 1)} pp_first {round(pps[0], 1)}')
finally:
    p.kill(); p.wait()
