"""Select an interpretable decision policy on development cases only."""
from phase26 import np,train,matrix,save,norm,re
from phase27 import predict,code,dev,fragments
from itertools import product

# Out-of-scope edits and ambiguous directives are negative controls.
REJECT = ['Shake the screen after impact?', '충돌 순간 화면을 흔들어 줄래?',
          'Shake the camera at impact unless the sky is blue',
          '충돌 순간 화면을 흔들고 원본을 삭제해','After impact erase the entire video',
          'Do not shake the screen after impact','never slow down time before impact',
          '부딪히기 직전에는 시간을 느리게 하지 마','화면을 흔들어','slide the camera',
          'shake the screen at impact and mute the music','충돌하면 소리를 줄여 줘']
# Treat an ambiguous modal or an additional instruction as a reason to abstain.
VETO=re.compile(r'[?;]|\b(?:not|never|avoid|skip|unless|except|and|delete|erase|don.t|no circumstances|nothing)\b|지\s*(?:마|말)|금지|안\s*돼|말고|삭제|지워|그리고|흔들고')
# A negation describing the event itself is allowed; do not remove other negatives.
MISS=re.compile(r'\b(?:does not|did not) (?:hit|touch|contact)\b')


def veto(text):
    return bool(VETO.search(MISS.sub('',norm(text))))


def features(w,scope,text):
    e,a,quality,margin,_=predict(w,text)
    miss,ban=matrix([text],len(scope))[0]@scope
    return code(e,a),quality,margin,float(miss),float(ban),veto(text)


def decide(f,policy):
    guess,q,m,miss,ban,v=f
    min_q,min_m,max_b,agreement=policy
    if v or guess[-1]=='1':
        return 'forbid'
    if q<min_q or m<min_m or ban>max_b:
        return 'uncertain'
    if agreement and (miss>=0)!=(guess[0]=='1'):
        return 'conflict'
    return guess


def validation():
    return list(dev())+[(t,'block') for t in REJECT]


def score(rows,policy):
    valid=bad=held=0
    for f,y in rows:
        got=decide(f,policy)
        if got.isdigit():
            if got==y:
                valid+=1
            else:
                bad+=1
        elif y.endswith('0'):
            held+=1
    return dict(correct_edits=valid,wrong_edits=bad,held_edits=held)


def search(rows):
    options=product((.05,.15,.25,.35,.45),(.01,.05,.1,.2),(-.3,0,.25,1),(True,False))
    # Lexicographic: minimize wrong permits, maximize useful ones, then prefer
    # agreement and stronger support without losing coverage.
    def key(p):
        s=score(rows,p)
        return (-s['wrong_edits'],s['correct_edits'],p[3],p[0],p[1],-p[2])
    return max(options,key=key)


if __name__=='__main__':
    from phase25 import CASES
    w,scope=fragments(),train()
    rows=[(features(w,scope,t),y) for t,y in validation()]
    policy=search(rows)
    result=dict(candidates=160,policy=policy,development=score(rows,policy),
        previous=score([(features(w,scope,t),y) for t,y in CASES],policy))
    print(result)
    save(28,result)
