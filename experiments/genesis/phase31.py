"""Learn minimal discriminating character spans from whole-clause outcomes."""
from phase26 import EVENTS,ACTIONS,norm,save,np
from phase27 import dev,code
from phase29 import OTHER
from collections import defaultdict,Counter


def examples():
    for lang,events in enumerate(EVENTS):
        for e,variants in enumerate(events):
            for a,verbs in enumerate(ACTIONS[lang]+[list(OTHER[:10] if lang==0 else OTHER[10:])]):
                for i,event in enumerate(variants):
                    for j,verb in enumerate(verbs):
                        if (i+j+e+a)%3==0:
                            continue
                        yield norm(event+' '+verb if (i+j)%2 else verb+' '+event),e,a


def spans(s):
    return {s[i:j] for i in range(len(s)) for j in range(i+1,min(len(s),i+16)+1)
            if s[i]!=' ' and s[j-1]!=' '}


def learn(rows):
    # No lexicon, constituent boundaries or word order are supplied here.
    counts=defaultdict(lambda:np.zeros(10,np.int32))
    for s,e,a in rows:
        for unit in spans(s):
            hist=counts[unit]
            hist[e]+=1
            hist[4+a]+=1
    found={}
    for axis,(lo,hi) in enumerate(((0,4),(4,10))):
        pure={}
        for token,hist in counts.items():
            block=hist[lo:hi]
            if block.sum()>=5 and np.count_nonzero(block)==1:
                pure[token]=int(block.argmax())+lo
        for token,label in pure.items():
            if not any(pure.get(sub)==label for sub in spans(token) if sub!=token):
                found[token,label]=int(counts[token][label])
    return sorted((s,l,n) for (s,l),n in found.items())


def votes(units,text):
    s=norm(text)
    out=np.zeros(10)
    for u,l,n in units:
        if u in s:
            out[l]+=1
    return int(out[:4].argmax()) if out[:4].any() else -1,int(out[4:].argmax()) if out[4:].any() else -1


def check(units):
    correct=unknown=0
    for text,y in dev():
        e,a=votes(units,text)
        if e<0 or a<0 or a==5:
            unknown+=1
        else:
            correct+=code(e,a)==y
    return dict(units=len(units),correct=correct,unknown=unknown)


if __name__=='__main__':
    rows=list(examples())
    units=learn(rows)
    report=dict(training=len(rows),labels=dict(Counter(l for _,l,_ in units)),
                all=check(units),longer=check([u for u in units if len(u[0])>=2]),
                examples=sorted(units,key=lambda t:-t[2])[:24])
    save(31,report)
    print(report)
