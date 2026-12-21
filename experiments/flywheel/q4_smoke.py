# Qwen4 속도 확인: llama-server 를 띄우고 에이전트 비슷한 긴 프롬프트 1회 + 짧은 후속 1회. 끝나면 서버 종료(PID 로만).
import json, subprocess, sys, time, urllib.request, os
B = r'C:\Users\user\Desktop\Data\Project\PolyChrome'
srv, model = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
extra = sys.argv[3:]
PORT = 8899
log = open(os.path.join(B, 'experiments', 'flywheel', 'q4_smoke.log'), 'a', encoding='utf-8')
args = [srv, '-m', model, '--host', '127.0.0.1', '--port', str(PORT), '-c', '20480', '-ngl', '99', '--fit', 'off', '--no-webui',
        '--reasoning', 'off', '-t', '8', '-np', '1', '--device', os.environ.get('Q4_DEV', 'Vulkan1')] + extra
log.write('\n==== ' + ' '.join(args) + '\n'); log.flush()
p = subprocess.Popen(args, stdout=log, stderr=log, creationflags=0x08000000)
t0 = time.time()
try:
    for _ in range(600):
        if p.poll() is not None: print('EXIT', p.returncode); sys.exit(1)
        try:
            if urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health', timeout=2).status == 200: break
        except Exception: pass
        time.sleep(1)
    print('load_secs', round(time.time() - t0))
    code = open(os.path.join(B, 'app', 'agent', 'toolloop_v5.js'), encoding='utf-8').read()[:24000]
    def ask(msgs):
        body = json.dumps({'messages': msgs, 'temperature': 0.7, 'top_p': 0.95, 'max_tokens': 400, 'cache_prompt': True}).encode()
        r = json.load(urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{PORT}/v1/chat/completions', body, {'Content-Type': 'application/json'}), timeout=900))
        t = r.get('timings', {})
        return r['choices'][0]['message']['content'], t
    msgs = [{'role': 'system', 'content': 'You are a Unity C# coding agent.'}, {'role': 'user', 'content': 'Read this file and list 3 possible bugs briefly.\n\n' + code}]
    a, t = ask(msgs)
    print('long: prompt_n', t.get('prompt_n'), 'pp_tps', round(t.get('prompt_per_second', 0), 1), 'gen_n', t.get('predicted_n'), 'tg_tps', round(t.get('predicted_per_second', 0), 1))
    msgs += [{'role': 'assistant', 'content': a}, {'role': 'user', 'content': 'Write a C# Unity MonoBehaviour that clamps health between 0 and max. Code only.'}]
    a2, t2 = ask(msgs)
    print('follow: prompt_n', t2.get('prompt_n'), 'pp_tps', round(t2.get('prompt_per_second', 0), 1), 'gen_n', t2.get('predicted_n'), 'tg_tps', round(t2.get('predicted_per_second', 0), 1))
    print('---answer---'); print(a2[:700])
finally:
    p.kill(); p.wait()
