import json, sys, time, urllib.request
BASE = sys.argv[1]; OUT = sys.argv[2]
TOOL = [{'type': 'function', 'function': {'name': 'read_file', 'description': '프로젝트 파일 읽기', 'parameters': {'type': 'object', 'properties': {'path': {'type': 'string'}}, 'required': ['path']}}}]
T = [('인사', '안녕', 'off', 60, None), ('한국어 설명', '밀물과 썰물이 생기는 까닭을 세 문장으로 설명해 줘.', 'off', 160, None),
     ('도구', 'Assets/Scripts/Player.cs 파일을 읽어서 문제를 찾아 줘.', 'off', 100, TOOL),
     ('코드', 'C# 메서드 하나만 써 줘. int Heal(int current, int amount, int max): amount 가 음수면 current 그대로, 합이 int 범위를 넘어도 안전하게 max 로 자른다. 코드만.', 'off', 200, None),
     ('추론', '상자 A, B, C 중 하나에만 열쇠가 있다. A: "열쇠는 여기 있다." B: "열쇠는 여기 없다." C: "열쇠는 A에 없다." 셋 중 참인 말은 하나뿐이다. 열쇠는 어디에 있나? 마지막 줄에 답만 써.', 'low', 500, None)]
ONLY = sys.argv[3].split(',') if len(sys.argv) > 3 else None
for name, q, eff, mx, tools in T:
    if ONLY and name not in ONLY: continue
    b = {'messages': [{'role': 'user', 'content': q}], 'max_tokens': mx, 'temperature': 0, 'chat_template_kwargs': {'enable_thinking': eff != 'off', 'reasoning_effort': eff}}
    if tools: b['tools'] = tools
    t = time.time()
    try:
        r = json.load(urllib.request.urlopen(urllib.request.Request(BASE + '/v1/chat/completions', json.dumps(b).encode(), {'Content-Type': 'application/json'}), timeout=3000))
    except Exception as e: print(name, 'ERR', e, getattr(e, 'read', lambda: b'')()[:300]); continue
    m, tm = r['choices'][0]['message'], r['timings']
    open(OUT, 'a', encoding='utf-8').write(json.dumps({'name': name, 'r': r}, ensure_ascii=False) + '\n')
    print(f"== {name} {time.time()-t:.0f}s | read {tm['prompt_n']} tok {tm['prompt_per_second']:.2f}/s | write {tm['predicted_n']} tok {tm['predicted_per_second']:.2f}/s | {r['choices'][0]['finish_reason']}", flush=True)
    if m.get('reasoning_content'): print('  [생각]', m['reasoning_content'][:500].replace('\n', ' '))
    print('  ', (m.get('content') or '')[:700]); 
    if m.get('tool_calls'): print('  [도구]', json.dumps(m['tool_calls'], ensure_ascii=False))
