from phase72_73 import *
from collections import Counter
from math import sqrt
from statistics import median
from time import perf_counter_ns
train=[
'앞부분 자르기|뒷부분 잘라|길이 줄이기|구간 삭제|trim clip|cut intro',
'자막 위치|글자 크기|폰트 변경|텍스트 색상|add captions|subtitle font',
'음악 볼륨|음성 조절|배경음 삭제|소리 키우기|mute audio|music volume',
'mp4로 저장|내보내기|파일 변환|렌더링 출력|export video|save as mov']
test=[('앞부분 3초 잘라 줘','A'),('자막을 화면 위로 옮겨','B'),('목소리만 키워줘','C'),('완성 영상을 mov로 저장','D'),('Cut the last five seconds','A'),('Change caption size','B'),('Mute the background music','C'),('Export as MP4','D'),('자막은 두고 음악만 꺼','C'),('소리는 그대로 두고 글자만 바꿔','B'),('길이는 유지하고 파일로 내보내','D'),('음악은 건드리지 말고 중간 장면 삭제','A')]
def read(n):
    return json.loads((H/f'phase{n}-results.json').read_text(encoding='utf8'))
def features(s):
    s=s.lower().replace(' ','')
    return {s[i:i+n] for n in (2,3,4) for i in range(len(s)-n+1)}
def learn():
    c=[Counter(g for s in group.split('|') for g in features(s)) for group in train]
    return {g:i for i,d in enumerate(c) for g in sorted(d) if sum(g in a for a in c)==1}
def route(s,w):
    f=features(s)
    votes=Counter(w[g] for g in f if g in w)
    if len(votes)!=1 or max(votes.values())<2:return None
    return 'ABCD'[next(iter(votes))]
def replay(data,w):
    out=[]
    for row in data:
        start=perf_counter_ns()
        answer=route(row['text'],w)
        dt=(perf_counter_ns()-start)/1e6
        t=row['timings']
        out.append(dict(text=row['text'],gold=row['gold'],base=row['reply'],local=answer,ms=t['prompt_ms']+t['predicted_ms'],route_ms=dt,tokens=row['usage']['prompt_tokens']))
    def stats(use):
        return dict(correct=sum(((r['local'] if use else None) or r['base'])==r['gold'] for r in out),calls=sum(not(use and r['local']) for r in out),tokens=sum(r['tokens'] for r in out if not(use and r['local'])),ms=sum((r['route_ms'] if use else 0)+(0 if use and r['local'] else r['ms']) for r in out))
    return dict(base=stats(False),hybrid=stats(True),rows=out)
if __name__=='__main__':
    w=learn()
    save(76,dict(chars=sum(len(s) for s,_ in cases),grams=len(w)))
    save(77,w)
    save(78,replay(read(72),w))
    from phase72_73 import benchmark
    benchmark(test,79,False)
    out=replay(read(79),w)
    save(80,out)
    print(out['base'],out['hybrid'])
