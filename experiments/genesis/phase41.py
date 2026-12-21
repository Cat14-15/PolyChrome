"""Storage scaling with independent slots versus unpredictable exceptions."""
from itertools import product
from pathlib import Path
from random import Random
import json
import zlib

HERE=Path(__file__).resolve().parent


def vocab(n=8):
    return [
      [['충돌 순간','충돌 직전','충돌 직후','공이 빗나가면'],
       ['가로로','세로로'],['흔들어','점점 약하게 흔들어','이동해','서서히 이동해'],
       [f'{i}픽셀' for i in range(1,n+1)],[f'{i}프레임 동안' for i in range(2,n+5)]],
      [['at impact','before impact','after impact','on a miss'],
       ['horizontally','vertically'],['shake','shake with decay','move','move gradually'],
       [f'by {i} pixels' for i in range(1,n+1)],[f'for {i} frames' for i in range(2,n+5)]]]


def orders(lang):
    return (0,1,3,4,2) if lang==0 else (0,2,1,3,4)


def phrases(language,code):
    return [variants[x-offset] for variants,x,offset in zip(language,code,(0,0,0,1,2))]


def commands(n):
    for l,language in enumerate(vocab(n)):
        for c in product(range(4),range(2),range(4),range(1,n+1),range(2,n+5)):
            parts=phrases(language,c)
            yield ' '.join(parts[i] for i in orders(l)),c


def binary(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode()


def save(n,data):
    (HERE/f'phase{n}-results.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')


def measure(n):
    rng=Random(4101)
    direct=dict(commands(n))
    rules=binary([vocab(n),orders(0),orders(1)])
    raw=binary(direct)
    language_data,*layout=json.loads(rules)
    decoded={}
    for l,language in enumerate(language_data):
        dimensions=[range(start,start+len(v)) for start,v in zip((0,0,0,1,2),language)]
        for c in product(*dimensions):
            parts=phrases(language,c)
            decoded[' '.join(parts[i] for i in layout[l])]=c
    assert decoded==direct
    # Independent residuals: each exception selects a different output code.
    items=list(direct.items())
    rng.shuffle(items)
    exceptions=[]
    for s,c in items:
        r=(*c[:2],(c[2]+rng.randrange(1,4))%4,*c[3:])
        exceptions.append((s,r))
    result=dict(n=n,commands=len(direct),direct=len(raw),rules=len(rules),
                compressed_direct=len(zlib.compress(raw,9)),compressed_rules=len(zlib.compress(rules,9)))
    # Ordered keys are implicit in commands(n). Encode exception IDs and labels.
    lookup={s:i for i,s in enumerate(direct)}
    for percent in (1,10,50):
        take=exceptions[:len(items)*percent//100]
        by_id=sorted((lookup[s],v[2]) for s,v in take)
        patch=binary(by_id)
        result[f'compressed_rules_plus_{percent}pct']=len(zlib.compress(rules+b'\n'+patch,9))
        keys=list(decoded)
        restored={keys[i]:label for i,label in json.loads(patch)}
        assert restored=={s:v[2] for s,v in take}
    return result


if __name__=='__main__':
    report=[measure(n) for n in (2,4,8,16,32)]
    print(report[0],report[-1])
    save(41,report)
