"""Genesis 1. Offline command representation benchmark, Python 3.11 stdlib."""
import json
import re
import statistics
import subprocess
from collections import Counter, defaultdict
from itertools import permutations
from pathlib import Path
from time import perf_counter
from unicodedata import normalize

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'runtime_b12977_cuda/llama-tokenize.exe'
MODEL = ROOT / 'models/qwen38_22g/Qwen3.8-keep272-00001-of-00003.gguf'

# Same demonstrations for all encoders. Each operation has two spellings.
DEMO = {
    'left': ('왼쪽으로 이동', '왼쪽으로 옮겨'),
    'right': ('오른쪽으로 이동', '오른쪽으로 옮겨'),
    'up': ('위로 이동', '위로 올려'),
    'down': ('아래로 이동', '아래로 내려'),
    'cw': ('오른쪽으로 회전', '시계 방향으로 돌려'),
    'ccw': ('왼쪽으로 회전', '시계 반대로 돌려'),
    'larger': ('크기를 키워', '크게 만들어'),
    'smaller': ('크기를 줄여', '작게 만들어'),
    'show': ('화면에 표시', '화면에 보여'),
    'hide': ('화면에서 숨겨', '화면에서 감춰'),
}
PHRASES = [(p, op) for op, names in DEMO.items() for p in names]


def corpus():
    train = [p for p, _ in PHRASES]
    tests = defaultdict(list)
    for i, j in permutations(range(len(DEMO)), 2):
        a, b = list(DEMO)[i], list(DEMO)[j]
        x, y = DEMO[a][j%2], DEMO[b][i%2]
        if (i+j)%3 == 0:
            train.append(x+' 다음 '+y)
            continue
        tests['new_pair'].append((x+' 다음 '+y, (a,b)))
        tests['context'].append(('먼저 '+x+' 그다음 '+y+' 부탁해', (a,b)))
        tests['spacing'].append((x.replace(' ','')+' 다음 '+y.replace(' ','  '), (a,b)))
        tests['jamo'].append((normalize('NFD',x)+' 다음 '+y, (a,b)))
        tests['negation'].append((x+' 대신 '+y, (b,)))
    for p, _ in PHRASES:
        tests['quote'].append(('“'+p+'” 문구를 설명해 줘', ()))
    for p, op in [('좌측으로 움직여','left'),('우측으로 움직여','right'),
                  ('축소해','smaller'),('확대해','larger'),('안 보이게 해','hide')]:
        tests['unseen'].append((p,(op,)))
    assert not set(train).intersection(t for group in tests.values() for t,_ in group)
    return train, tests


def qwen(texts):
    # All examples end in a Korean letter. LF (198) must be an independent token.
    assert all('\n' not in s and s and not s[-1].isspace() for s in texts)
    cmd = [str(CLI),'-m',str(MODEL),'--no-bos','--ids','--stdin','--log-disable']
    raw = subprocess.run(cmd, input='\n'.join(texts).encode(),
                         capture_output=True, check=True, timeout=90)
    rows = [[]]
    for token in json.loads(raw.stdout):
        if token == 198:
            rows.append([])
        else:
            rows[-1].append(token)
    if len(rows)!=len(texts) or not all(rows):
        raise ValueError('Qwen batch lost a row boundary')
    return [tuple(row) for row in rows]


def discover(train, limit=64):
    # Only raw training strings are visible here. Repeated pairs are merged
    # greedily, with no access to operation labels or test frequency.
    data = [list(s.encode()) for s in train]
    rules = []
    for _ in range(limit):
        counts = Counter(pair for row in data for pair in zip(row,row[1:]))
        if not counts:
            break
        (a,b), n = counts.most_common(1)[0]
        if n<3:
            break
        new = 256+len(rules)
        rules.append((a,b))
        for i,row in enumerate(data):
            data[i] = merge(row,a,b,new)
    return rules


def merge(row,a,b,new):
    out = []
    for token in row:
        if token==b and out and out[-1]==a:
            out[-1] = new
        else:
            out.append(token)
    return out


def learned(text,rules):
    row = list(text.encode())
    for idx,(a,b) in enumerate(rules,256):
        row = merge(row,a,b,idx)
    return tuple(row)


def morph(text, lexicon):
    # Known surface forms with the same demonstrated action share an ID.
    # Unmatched bytes remain literal. This representation is not reversible.
    data = text.encode()
    out = []
    i = 0
    while i<len(data):
        for p, token in lexicon:
            if data.startswith(p,i):
                out.append(token)
                i += len(p)
                break
        else:
            out.append(data[i])
            i += 1
    return tuple(out)


def surface(text):
    # The original is retained by the caller. Only the search key is normalized.
    return normalize('NFC',text).replace(' ','')


class ActionPatterns:
    """Infer which slots survive from demonstrations. Unknown frames abstain."""
    def __init__(self, examples, extra):
        self.actions = {}
        for text,op in PHRASES+[extra]:
            word = surface(text)
            if self.actions.setdefault(word,op)!=op:
                raise ValueError('ambiguous normalized alias')
        self.rx = re.compile('|'.join(map(re.escape,sorted(self.actions,key=len,reverse=True))))
        self.templates = {}
        for text, expected in examples:
            gaps, ops = self.split(text)
            if len(set(ops))!=len(ops) or not set(expected).issubset(ops):
                raise ValueError('training example needs unambiguous slots')
            keep = tuple(ops.index(op) for op in expected)
            if self.templates.setdefault(gaps,keep)!=keep:
                raise ValueError('contradictory demonstrations')

    def split(self, text):
        key = surface(text)
        gaps, ops, start = [], [], 0
        for match in self.rx.finditer(key):
            gaps.append(key[start:match.start()])
            ops.append(self.actions[match[0]])
            start = match.end()
        return tuple(gaps+[key[start:]]), ops

    def predict(self,text):
        gaps, ops = self.split(text)
        keep = self.templates.get(gaps)
        return None if keep is None else tuple(ops[i] for i in keep)


def experiment(inputs,labels):
    # Additional supervision: one sentence per construction, disjoint from test.
    demos = [
        ('왼쪽으로 이동 다음 아래로 이동',('left','down')),
        ('먼저 왼쪽으로 이동 그다음 아래로 이동 부탁해',('left','down')),
        ('왼쪽으로 이동 대신 아래로 이동',('down',)),
        ('“왼쪽 방향 이동” 문구를 설명해 줘',()),
    ]
    # Use an alias only seen in training for the quote, not a spacing variant.
    extra = ('왼쪽 방향 이동','left')
    assert not set(surface(s) for s,_ in demos).intersection(map(surface,inputs))
    model = ActionPatterns(demos, extra)
    times = []
    for _ in range(15):
        start = perf_counter()
        answers = [model.predict(t) for t in inputs]
        times.append(perf_counter()-start)
    print('slot rules',len(model.templates),'rules_JSON_B',
          size([model.actions,list(model.templates.items())]),
          'end_to_end_ms',round(statistics.median(times)*1000,3))
    for name in dict.fromkeys(g for g,_ in labels):
        group = [a for a,(g,_) in zip(answers,labels) if g==name]
        correct = sum(a==y for a,(g,y) in zip(answers,labels) if g==name)
        print(name, 'correct',correct,'abstain',group.count(None),'total',len(group))
    # New surface patterns, including requests whose mention order differs
    # from the requested order. Compare with the same normalized lexicon.
    def report(title, samples):
        answers = [model.predict(t) for t,_ in samples]
        print(title,len(samples),'normalized lexical matches',
              sum(tuple(model.split(t)[1])==y for t,y in samples),
              'slot matches',sum(a==y for a,(_,y) in zip(answers,samples)),
              'abstain',answers.count(None))
    report('original', [(t,y) for t,(_,y) in zip(inputs,labels)])
    fresh = []
    for a,b in permutations(DEMO,2):
        x,y = DEMO[a][0],DEMO[b][1]
        fresh.extend([(f'{x} 말고 {y}',(b,)),(f'{x} 전에 {y}',(b,a))])
    report('fresh',fresh)
    adaptation = [('왼쪽 방향 이동 말고 아래로 이동',('down',)),
                  ('왼쪽 방향 이동 전에 아래로 이동',('down','left'))]
    assert not set(surface(t) for t,_ in adaptation).intersection(surface(t) for t,_ in fresh)
    model = ActionPatterns(demos+adaptation, extra)
    report('fresh after two demos',fresh)
    assert model.predict('왼쪽으로 이동 대신 왼쪽으로 이동')==('left',)
    assert model.predict('오른쪽으로 이동하지 마') is None


def read(row,index):
    out = []
    i = 0
    while i<len(row):
        for key,op in index.get(row[i],()):
            if row[i:i+len(key)]==key:
                out.append(op)
                i += len(key)
                break
        else:
            i += 1
    return tuple(out)


def size(data):
    return len(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode())


def pack(rows):
    # Unsigned base-128 IDs and a length prefix for each row.
    return sum(max(1,(n.bit_length()+6)//7) for row in rows for n in (len(row),*row))


def evaluate(name, encode, dictionary, samples, labels):
    examples = PHRASES + [(' '+p,op) for p,op in PHRASES]
    samples = [p for p,_ in examples]+samples
    seconds, batches = [], []
    for _ in range(3 if name=='Qwen' else 7):
        start = perf_counter()
        rows = encode(samples)
        seconds.append(perf_counter()-start)
        batches.append(rows)
    assert all(rows==b for b in batches)
    test = rows[len(examples):]
    assert len(test)==len(labels)
    index = defaultdict(list)
    for i,(key,(_,op)) in enumerate(zip(rows,examples),1):
        if (key,op) not in index[key[0]]:
            index[key[0]].append((key,op))
        if i==len(PHRASES):
            for entries in index.values():
                entries.sort(key=lambda x:-len(x[0]))
            print(name,'raw pairs/context',*[sum(read(r,index)==y for r,(kind,y) in zip(test,labels)
                                                  if kind==g) for g in ('new_pair','context')])
    for entries in index.values():
        entries.sort(key=lambda x:-len(x[0]))
    times = []
    for _ in range(15):
        start = perf_counter()
        answers = [read(row,index) for row in test]
        times.append(perf_counter()-start)
    matched, totals = Counter(), Counter()
    for (group,expected),result in zip(labels,answers):
        totals[group]+=1
        matched[group]+=expected==result
    print(name,'units',sum(map(len,test)),'stream_B',pack(test),
          'rules+reader_JSON_B',size([dictionary,index]),
          'encode_ms',round(statistics.median(seconds)*1000,3),
          'read_ms',round(statistics.median(times)*1000,3))
    print(' '.join(f'{g}={matched[g]}/{n}' for g,n in totals.items()))
    return matched


def main():
    train, tests = corpus()
    labels = [(g,y) for g,group in tests.items() for _,y in group]
    inputs = [t for group in tests.values() for t,_ in group]
    rules = discover(train)
    ids = {op:i for i,op in enumerate(DEMO,256)}
    lex = sorted([(p.encode(),ids[op]) for p,op in PHRASES],key=lambda x:-len(x[0]))
    print('train',len(train),'test',len(labels),'learned merges',len(rules))
    evaluate('Qwen',qwen,'external tokenizer excluded',inputs,labels)
    evaluate('Byte',lambda ss:[tuple(s.encode()) for s in ss],[],inputs,labels)
    evaluate('Morph',lambda ss:[morph(s,lex) for s in ss],
             [(s.decode(),n) for s,n in lex],inputs,labels)
    evaluate('Learned',lambda ss:[learned(s,rules) for s in ss],rules,inputs,labels)
    experiment(inputs,labels)


if __name__=='__main__':
    main()
