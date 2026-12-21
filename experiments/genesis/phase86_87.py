from phase85 import test,extra
from phase72_73 import H,R,save
from contextlib import contextmanager
import socket,subprocess,json,time,urllib.request
from statistics import median

models=sorted((H/'phase84-keep256').glob('*.gguf'))
@contextmanager
def engine(k,stage=87):
    assert k in (2,6,10)
    sock=socket.socket()
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
    sock.close()
    def api(path,data=None):
        body=None if data is None else json.dumps(data).encode()
        req=urllib.request.Request(f'http://127.0.0.1:{port}/'+path,body,{'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=180) as res:return json.load(res)
    args='-c 2048 -np 1 -ngl all --fit off --no-webui -ncmoe 42 -t 8 -b 1024 -ub 1024 --lazy-mode on -ot per_layer_token_embd=CPU --reasoning off --no-warmup'.split()
    if k!=10: args+=['--override-kv',f'qwen4exp.expert_used_count=int:{k}']
    if stage==90: args+=['-lv','4']
    with open(H/f'phase{stage}-k{k}.log','w') as log:
        p=subprocess.Popen([R/'runtime_b12977_cuda/llama-server.exe','-m',models[0],'--port',str(port),*args],stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(240):
                if p.poll()!=None:raise RuntimeError(p.returncode)
                try:api('health');break
                except OSError:time.sleep(1)
            else: raise TimeoutError()
            verbose='다음 영상 편집 요청에서 사용자가 원하는 작업을 하나만 분류하세요. A는 영상 길이 조절과 구간 자르기, B는 자막과 글자 편집, C는 음악과 음성 편집, D는 파일 저장 및 내보내기입니다. 설명 없이 해당하는 영어 대문자 한 글자만 출력하세요.'
            def classify(text,cache=False):
                d=api('v1/chat/completions',dict(messages=[dict(role='user',content=verbose+'\n'+text)],temperature=0,max_tokens=3,cache_prompt=cache))
                t=d['timings']
                return dict(answer=d['choices'][0]['message']['content'].strip(),ms=t['prompt_ms']+t['predicted_ms'],prefill=t['prompt_ms'],cached=t['cache_n'],tokens=d['usage']['prompt_tokens'])
            yield classify
        finally:
            if p.poll() is None:p.terminate()
            p.wait()

def summary(rows):
    return dict(correct=sum(r['answer']==r['gold'] for r in rows),n=len(rows),median_ms=median(r['ms'] for r in rows),prefill_pct=100*sum(r['prefill'] for r in rows)/sum(r['ms'] for r in rows),cached=sum(r['cached'] for r in rows))

if __name__=='__main__':
    out={}
    for k in (6,2,10):
        with engine(k) as classify:
            classify('처음 장면 잘라')
            rows=[dict(text=x,gold=y,**classify(x)) for x,y in test+extra]
            out[k]=dict(stats=summary(rows),rows=rows)
            print(k,out[k]['stats'],flush=True)
            save(87,out)
            if k==10:save(86,out[k])
