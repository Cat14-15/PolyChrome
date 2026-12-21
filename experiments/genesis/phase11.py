"""Genesis 11: learn a contact decision and when to request independent evidence."""
from pathlib import Path
from tempfile import TemporaryDirectory
from timeit import repeat
from statistics import median
import numpy as np
import phase10 as video


def dataset(seed, shifted=False, bounded=False):
    cases = []
    for kind, peak, sound, trace in video.generate(4, seed):
        if shifted:
            # Replace a hit with a shared illusion in alternate blocks.
            peak -= 5
            speed = 8 + peak % 2
            if kind == 'hit' and len(cases) % 16 == 0:
                kind = 'shared'
            gap = 0 if kind in ('hit', 'mute', 'hidden_hit') else 4
            trace = [(video.WALL-video.R-max(gap, abs(t-peak)*speed), y)
                     for t, (_, y) in enumerate(trace)]
            if bounded:
                trace = [(max(20, x), y) for x, y in trace]
        cases.append((kind, peak, sound, trace))
    with TemporaryDirectory() as tmp:
        frames, sounds = video.decode(video.render(cases, Path(tmp)), len(cases))
    features = []
    for clip, audio in zip(frames, sounds):
        hit, hidden, _ = video.analyze(clip, video.select(clip))
        features.append((hit is not None, audio.max() > 1000, hidden))
    labels = [k in ('hit', 'hidden_hit', 'mute') for k, *_ in cases]
    sensor = [any(x+video.R >= video.WALL for x, _ in tr) for *_, tr in cases]
    order = np.random.default_rng(seed).permutation(len(cases))
    return tuple(np.asarray(a)[order] for a in (features, labels, sensor,
                                                [k == 'shared' for k, *_ in cases]))


def heads(x):
    v, a, h = x.T
    return np.where(h, a, v), (h | (v ^ a)).astype(float)


def learn(x, y):
    rng = np.random.default_rng(11)
    w, b, u, c = [rng.normal(0, .3, s).astype('f') for s in [(3,4), 4, 4, 1]]
    def forward(z):
        hidden = np.tanh(z @ w + b)
        return hidden, 1 / (1 + np.exp(-(hidden @ u + c)))
    for _ in range(2500):
        h, p = forward(x)
        d = (p-y) / len(y)
        dh = d[:, None] * u * (1-h*h)
        w -= .5 * (x.T @ dh)
        b -= .5 * dh.sum(0)
        u -= .5 * (h.T @ d)
        c -= .5 * d.sum()
    def predict(z):
        _, p = forward(z)
        return p >= .5, -abs(p-.5)
    return predict


def search(x, y):
    # Deduplicate by truth table on all 8 inputs, including unseen states.
    domain = np.indices((2,2,2)).reshape(3,-1).T.astype(bool)
    pool = {}
    def add(name, fn):
        pool.setdefault(fn(domain).tobytes(), (name, fn))
    for i, name in enumerate('VAH'):
        add(name, lambda z, i=i: z[:, i])
    for _ in range(2):
        prev = list(pool.values())
        for n, f in prev:
            add('~'+n, lambda z, f=f: ~f(z))
            for m, g in prev:
                for symbol, op in zip('&|^', (np.bitwise_and, np.bitwise_or, np.bitwise_xor)):
                    add(f'({n}{symbol}{m})', lambda z, f=f,g=g,op=op: op(f(z),g(z)))
    # Minimize expected mistakes after querying a quarter of clips, random ties.
    candidates = [(name, fn, fn(x)) for name, fn in pool.values()]
    best = None
    for q, ask, priority in candidates:
        k = priority.sum()
        budget = len(y)//4
        weights = np.where(priority, 1-min(1,budget/max(k,1)),
                           1-max(0,budget-k)/max(1,len(y)-k))
        for n, fn, out in candidates:
            score = (round(float(weights @ (out != y)), 8), int((out != y).sum()), len(n)+len(q))
            if best is None or score < best:
                best, winner = score, (n, fn, q, ask)
    n, fn, q, ask = winner
    print('expressions', len(pool), 'predict', n, 'query', q)
    return lambda z: (fn(z), ask(z).astype(float))


def evaluate(data, models):
    x, y, sensor, shared = data
    assert np.array_equal(sensor, y)
    groups = np.unique(x, axis=0)
    floor = sum(min(np.bincount(y[(x==row).all(1)], minlength=2)) for row in groups)
    print('clips', len(y), 'minimum errors without sensor on this sample', floor)
    for name, model in models.items():
        pred, priority = model(x)
        us = median(repeat(lambda: model(x), number=1000, repeat=5))*1000
        print(name, 'us/batch', round(us,2), 'raw errors', sum(pred!=y))
        budget = len(y)//4
        # Exact expected inclusion probabilities under uniform tie breaking.
        cutoff = np.sort(priority)[-budget]
        tied = priority == cutoff
        read = (priority > cutoff).astype(float)
        read[tied] = (budget-read.sum())/tied.sum()
        assert np.isclose(read.sum(), budget)
        errors = (1-read)*(pred!=y) + read*(sensor!=y)
        print('reads', budget, 'errors/shared', round(errors.sum(),3),
              round(errors[shared].sum(),3), 'defer if no sensor', budget/len(y))


if __name__ == '__main__':
    x, y, *_ = dataset(1101)
    models = dict(heads=heads, mlp=learn(x,y), formula=search(x,y))
    for seed, shifted, bounded in [(1102,False,False), (1103,True,False), (1103,True,True)]:
        print('test', seed, 'bounded', bounded)
        evaluate(dataset(seed, shifted, bounded), models)
