from pathlib import Path
import json,subprocess,time,urllib.request,socket
H=Path(__file__).resolve().parent
R=H.parents[1]
models=sorted((R/'models/qwen38_22g').glob('Qwen*.gguf'))
def save(n,d):
    (H/f'phase{n}-results.json').write_text(json.dumps(d,ensure_ascii=False,indent=2),encoding='utf8')
cases=[('인트로 자막을 지워줘','B'),('Make the music quieter','C'),('첫 장면을 잘라줘','A'),('출력 파일을 mp4로 저장해','D'),('Trim the ending','A'),('배경음을 빼 줘','C'),('Add Korean subtitles','B'),('Export in 4K','D'),('영상 길이를 절반으로 줄여','A'),('대사 글자색을 흰색으로','B'),('Make the narration louder','C'),('최종본을 웹엠으로 내보내','D')]
def benchmark(cases,number=72,paired=True):
    sock=socket.socket()
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
    sock.close()
    def api(path,data=None):
        body=None if data is None else json.dumps(data).encode()
        req=urllib.request.Request(f'http://127.0.0.1:{port}/'+path,body,{'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=90) as res:return json.load(res)
    args='-c 2048 -np 1 -ngl all --fit off --no-webui -ncmoe 42 -t 8 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --reasoning off --no-warmup'.split()
    with open(H/'phase72.log','w') as log:
        p=subprocess.Popen([R/'runtime_b12977_cuda/llama-server.exe','-m',models[0],'--port',str(port),*args],stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(240):
                if p.poll()!=None:raise RuntimeError(p.returncode)
                try:api('health');break
                except OSError:time.sleep(1)
            verbose='다음 영상 편집 요청에서 사용자가 원하는 작업을 하나만 분류하세요. A는 영상 길이 조절과 구간 자르기, B는 자막과 글자 편집, C는 음악과 음성 편집, D는 파일 저장 및 내보내기입니다. 설명 없이 해당하는 영어 대문자 한 글자만 출력하세요.'
            brief='A 컷 B 자막 C 오디오 D 내보내기. 한 글자만.'
            results=[[],[]]
            for i,(text,gold) in enumerate(cases):
                for k in ([i%2,1-i%2] if paired else [0]):
                    d=api('v1/chat/completions',dict(messages=[dict(role='user',content=[verbose,brief][k]+'\n'+text)],temperature=0,max_tokens=3,cache_prompt=False))
                    reply=d['choices'][0]['message']['content'].strip()
                    results[k].append(dict(text=text,gold=gold,reply=reply,usage=d['usage'],timings=d.get('timings')))
                    save(number+k,results[k])
        finally:
            if p.poll()==None:p.terminate()
            p.wait()

if __name__=='__main__':benchmark(cases)
