"""Ground command strings in observed state changes, then compose unseen requests.

The learner gets raw utterances, a resettable state and a final-state oracle.
The language fixtures and reference programs are confined to the benchmark.
Run: python -B experiments/genesis/phase2.py
"""
from collections import Counter
from itertools import permutations, product
from random import Random
import re
from unicodedata import normalize


def key(text):
    return ''.join(normalize('NFC', text).casefold().split())


def apply(tables, state, actions):
    for a in actions:
        state = tables[a][state]
    return state


def compose(order, left, right):
    return tuple(a for i in order for a in (left, right)[i])


def distinguish(candidates, probes, simulate, observe, policy):
    """Do not guess when the observation cannot separate two hypotheses."""
    remaining = list(probes)
    options = list(candidates)
    count = 0
    while len(options) > 1 and remaining and count < policy:
        def cost(q):
            sizes = Counter(simulate(c, q) for c in options)
            return sum(n*n for n in sizes.values())
        q = min(remaining, key=cost)
        if cost(q) == len(options)**2:
            break
        remaining.remove(q)
        result = observe(q)
        count += 1
        options = [c for c in options if simulate(c, q) == result]
    return (options[0] if len(options)==1 else None), count


class Core:
    def __init__(self, words, states, observe):
        # Assign opaque action IDs by observed behavior, not by dictionary order.
        self.states = states
        self.tables, self.words, self.rules = [], {}, {}
        for word in words:
            table = tuple(observe(word, s) for s in states)
            if table not in self.tables:
                self.tables.append(table)
            self.words[key(word)] = self.tables.index(table)
        self.programs = tuple(p for n in range(3) for p in product(range(2), repeat=n))

    def learn_words(self, words, observe, budget):
        calls = 0
        for text in words:
            action, used = distinguish(range(len(self.tables)), self.states,
                lambda a,s:self.tables[a][s], lambda s:observe(text,s), budget)
            calls += used
            if action is not None:
                self.words[key(text)] = action
        return calls

    def learn_rule(self, examples, observe, budget, source=False):
        # Vary the initial state and the two action labels. Only the end
        # state, never the desired action order, is visible to the learner.
        probes = []
        frames = set()
        for text in examples:
            frame, pair = self.parse_pair(text)
            if frame is None:
                continue
            frames.add(frame)
            probes.extend((text,pair,s) for s in self.states)
        if len(frames)!=1:
            return 0
        choices = self.programs if source else sorted(set(self.rules.values()))
        rule, used = distinguish(choices,probes,
            lambda p,q:apply(self.tables,q[2],tuple(q[1][i] for i in p)),
            lambda q:observe(q[0],q[2]),budget)
        if rule is not None:
            self.rules[frames.pop()] = rule
        return used

    def parse_pair(self, text):
        matches = list(re.finditer(r'【([^【】]+)】', key(text)))
        if len(matches)!=2 or any(m[1] not in self.words for m in matches):
            return None, None
        frame = re.sub(r'【[^【】]+】','◇',key(text))
        return frame, tuple(self.words[m[1]] for m in matches)

    def predict(self, text):
        # Brackets mark action names; parentheses supply grouping, not order.
        chunks = []
        def reduce_part(part):
            slots = []
            def replace(m):
                if m[1] is not None:
                    atom = self.words.get(key(m[1]))
                    slots.append(None if atom is None else (atom,))
                else:
                    slots.append(chunks[int(m[2])])
                return '◇'
            frame = re.sub(r'【([^【】]+)】|#([0-9]+)#',replace,part)
            if len(slots)!=2 or None in slots or frame not in self.rules:
                return None
            return compose(self.rules[frame],*slots)
        text = key(text)
        if '#' in text or '◇' in text:
            return None
        while (m:=re.search(r'\(([^()]*)\)',text)):
            chunks.append(reduce_part(m[1]))
            text = text[:m.start()]+'#'+str(len(chunks)-1)+'#'+text[m.end():]
        return reduce_part(text)

    def predict_plain(self, text):
        # Restore action boundaries using only the observed words. No order
        # hints are inserted. Preserve parentheses for explicit scope.
        if any(c in text for c in '【】#◇'):
            return None
        known = sorted(self.words, key=len, reverse=True)
        tagged = re.sub('|'.join(map(re.escape,known)),lambda m:'【'+m[0]+'】',key(text))
        return self.predict(tagged)


# Evaluation fixtures. The learner never receives these aligned columns.
WORDS = {
    'ko': ('왼쪽 이동','오른쪽 이동','위로 이동','아래로 이동','축 교환','원점 복귀'),
    'en': ('move left','move right','move up','move down','swap axes','reset to origin'),
    'ja': ('左に移動','右に移動','上に移動','下に移動','軸を入れ替える','原点に戻る'),
    'zh': ('左移','右移','上移','下移','交换坐标轴','回到原点'),
}
FORMS = {
    'ko': ('{} 다음 {}','{} 전에 {}','{} 대신 {}','{}만 실행하고 {}는 무시','{}와 {} 모두 취소'),
    'en': ('{} then {}','before {}, do {}','instead of {}, do {}','do {} but skip {}','skip both {} and {}'),
    'ja': ('{}の後に{}','{}の前に{}','{}の代わりに{}','{}だけ実行し{}を無視','{}も{}も取り消す'),
    'zh': ('先{}再{}','在{}之前先{}','不做{}改做{}','只做{}跳过{}','取消{}和{}'),
}
ORDERS = ((0,1),(1,0),(1,),(0,),())
CAL = ((0,1),(2,3),(4,5),(0,4),(4,0),(0,5))


def tables(n):
    rows = []
    for s in range(n*n):
        x,y = s%n,s//n
        rows.append((max(0,x-1)+n*y,min(n-1,x+1)+n*y,x+n*max(0,y-1),
                     x+n*min(n-1,y+1),y+n*x,0))
    return list(zip(*rows))


def atom(lang,i):
    return '【'+WORDS[lang][i]+'】'


def train(source, budget, lexical_only=False):
    env = tables(4)
    reference = {}
    for lang,words in WORDS.items():
        for i,w in enumerate(words):
            reference[w] = (i,)
        for form,order in zip(FORMS[lang],ORDERS):
            for a,b in CAL:
                reference[form.format(atom(lang,a),atom(lang,b))] = tuple((a,b)[i] for i in order)
    def observe(text,s):
        return apply(env,s,reference[text])
    rng = Random(719)
    core = Core(rng.sample(WORDS[source],6),range(16),observe)
    costs = {}
    for lang in [source]+[l for l in WORDS if l!=source]:
        src = lang==source
        wc = 96 if src else core.learn_words(rng.sample(WORDS[lang],6),observe,budget)
        rc = 0
        if src or not lexical_only:
            for form in rng.sample(FORMS[lang],5):
                examples = [form.format(atom(lang,a),atom(lang,b)) for a,b in CAL]
                rc += core.learn_rule(examples,observe,6 if src else budget,src)
        costs[lang] = (wc,rc)
    return core,costs,reference


def cases(lang):
    for a,b in permutations(range(6),2):
        if (a,b) in CAL:
            continue
        for form, order in zip(FORMS[lang],ORDERS):
            yield 'pair',form.format(atom(lang,a),atom(lang,b)),tuple((a,b)[i] for i in order)
    for a,b,c in permutations(range(6),3):
        # Keep both actions in the inner clause so reversal matters.
        inner = FORMS[lang][1].format(atom(lang,a),atom(lang,b))
        yield 'nested',FORMS[lang][0].format('('+inner+')',atom(lang,c)),(b,a,c)
        mixed = FORMS['ko'][2].format(atom('en',a),atom('ja',b))
        yield 'mixed',FORMS[lang][1].format('('+mixed+')',atom('zh',c)),(c,b)


def score(core, reference, langs, plain=False):
    # Align IDs for evaluation only, by comparing transition signatures.
    mapping = [tables(4).index(t) for t in core.tables]
    target = tables(7)
    groups = {}
    for lang in langs:
        for group,text,expected in cases(lang):
            assert text not in reference
            d = groups.setdefault(group,Counter())
            d['n'] += 1
            y = (core.predict_plain(text.replace('【','').replace('】',''))
                 if plain else core.predict(text))
            if y is None:
                d['abstain'] += 1
                continue
            got = tuple(mapping[i] for i in y)
            d['exact'] += got==expected
            d['world'] += all(apply(target,s,got)==apply(target,s,expected) for s in range(49))
    return {g:tuple(d[k] for k in ('n','exact','world','abstain')) for g,d in groups.items()}


def run():
    print('group = total, exact program, all 49 states, abstain')
    for name,budget,lexical in [('zero',0,False),('words',6,True),('one',1,False),('active',6,False)]:
        core,costs,reference = train('ko',budget,lexical)
        print(name,costs,score(core,reference,['en','ja','zh']))
    for src in WORDS:
        core,costs,reference = train(src,6)
        print('source',src,score(core,reference,[l for l in WORDS if l!=src]))
    core,_,reference = train('ko',6)
    print('no action markers',score(core,reference,['en','ja','zh'],plain=True))
    # Never used to select probes. Verbs are known, connectors are new.
    alternate = {'ko':'{} 이후에 {}','en':'{} followed by {}',
                 'ja':'{}をしてから{}','zh':'{}然后{}'}
    unseen = {alt.format(WORDS[lang][a],WORDS[lang][b]):(a,b)
              for lang,alt in alternate.items() for a,b in permutations(range(6),2)}
    print('unseen connectors abstain',sum(core.predict_plain(t) is None for t in unseen),len(unseen))
    observed = set()
    def show(text,s):
        plain = text.replace('【','').replace('】','')
        observed.add(plain)
        return apply(tables(4),s,unseen[plain])
    for lang,alt in alternate.items():
        examples = [alt.format(atom(lang,a),atom(lang,b)) for a,b in CAL]
        core.learn_rule(examples,show,1)
    heldout = set(unseen)-observed
    mapping = [tables(4).index(t) for t in core.tables]
    correct = sum(tuple(mapping[i] for i in (core.predict_plain(t) or ())) == unseen[t]
                  for t in heldout)
    print('new examples',len(observed),'remaining correct',correct,len(heldout))
    assert correct==len(heldout) and len(observed)==4
    # Contrast choosing an informative state with always using the origin.
    blind = Counter(table[0] for table in core.tables)
    print('origin-only uniquely identifiable words',sum(n==1 for n in blind.values()),6)
    for request in ['before move left, do swap axes',
                    'before (【move left】 then 【move up】), do 【swap axes】',
                    'before (【move left】 대신 【上に移動】), do 【交换坐标轴】']:
        actions = core.predict(request) if '【' in request else core.predict_plain(request)
        print(request, '=>', [WORDS['ko'][tables(4).index(core.tables[a])] for a in actions])
    for s in ['【왼쪽 이동】 말고 【축 교환】','【왼쪽 이동】 다음 【달리기】','【왼쪽 이동】 다음']:
        assert core.predict(s) is None


if __name__ == '__main__':
    run()
