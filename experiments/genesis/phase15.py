"""Genesis 15. Read-only row reconstruction and separate bilingual grounding test."""
import json
import sys
from statistics import median
from timeit import repeat
import numpy as np
from phase14 import ROOT, HERE, files
from phase3 import FORMS, WORDS, ORDERS, tables, key, apply, fit, predict

sys.path.insert(0,str(ROOT/'tools/llama.cpp-b12428/gguf-py'))
import gguf


def nearest(x, centers):
    # Chunk distances to avoid allocating a rows x dictionary x dimensions array.
    result = np.empty(len(x), dtype=np.uint8)
    for start in range(0,len(x),512):
        part = x[start:start+512]
        dist = np.zeros((len(part),len(centers)),dtype=np.float32)
        for j in range(x.shape[1]):
            dist += (part[:,j,None]-centers[:,j])**2
        result[start:start+len(part)] = dist.argmin(1)
    return result


def learn(x, rng):
    sample = x[rng.choice(len(x),16384,replace=False)]
    centers = sample[:256].copy()
    for _ in range(12):
        ids = nearest(sample,centers)
        n = np.bincount(ids,minlength=256)
        for j in range(x.shape[1]):
            sums = np.bincount(ids,weights=sample[:,j],minlength=256)
            centers[n>0,j] = sums[n>0]/n[n>0]
    return centers.astype(np.float16)


def timing(fn):
    return round(median(repeat(fn,number=15,repeat=7))*1000/15,4)


def inventory_test():
    t = gguf.GGUFReader(str(files[2])).tensors[0]
    assert t.name=='per_layer_token_embd.weight' and t.data.shape[1]==90
    rng = np.random.default_rng(15001)
    # Disjoint 32-row neighborhoods, spread across the full file.
    blocks = rng.choice(len(t.data)//32,160,replace=False)
    raw = t.data[(blocks[:,None]*32+np.arange(32)).ravel()]
    x = gguf.quants.dequantize(raw,t.tensor_type)
    assert np.isfinite(x).all() and x.shape==(5120,160)
    train, test = x[:-1024], x[-1024:]
    original = raw[-1024:].copy()
    result = dict(rows=len(t.data),train=len(train),test=len(test),seed=15001,
                  original_bytes=original.nbytes,original_ms=timing(
                      lambda: gguf.quants.dequantize(original,t.tensor_type)))
    scale = np.linalg.norm(x,axis=1,keepdims=True).astype(np.float16)
    assert (scale>0).all()
    residual = x/scale.astype(np.float32)
    books, codes = [], []
    test_scale = scale[-1024:].copy()
    for stage in range(2):
        book = learn(residual[:-1024].reshape(-1,4),rng)
        ids = nearest(residual.reshape(-1,4),book.astype(np.float32)).reshape(len(x),40)
        residual -= book[ids].reshape(x.shape).astype(np.float32)
        books.append(book)
        codes.append(ids[-1024:].copy())
        def decode(parts,scales):
            z = books[0][parts[0]].reshape(-1,160).astype(np.float32)
            for b,c in zip(books[1:],parts[1:]):
                z += b[c].reshape(-1,160)
            return z*scales.astype(np.float32)
        recovered = decode(codes,test_scale)
        norm = np.linalg.norm(test,axis=1)
        cosine = (recovered*test).sum(1)/(norm*np.linalg.norm(recovered,axis=1))
        delta = np.linalg.norm(recovered-test,axis=1)/norm
        per_row = (sum(c.nbytes for c in codes)+test_scale.nbytes)//len(test)
        shared = sum(b.nbytes for b in books)
        result[f'stage{stage+1}'] = dict(bytes_per_row=per_row,shared_bytes=shared,
            projected_bytes=len(t.data)*per_row+shared,decode_ms=timing(lambda: decode(codes,test_scale)),
            mean_cosine=float(cosine.mean()),p05_cosine=float(np.percentile(cosine,5)),
            mean_relative_error=float(delta.mean()),within_10pct=int((delta<=.1).sum()))
    # Sequential batch format. No random-access index is charged or offered.
    keep = delta<=.1
    bits = np.packbits(keep)
    parts = [c[keep] for c in codes]
    scales = test_scale[keep]
    fallback = original[~keep]
    def mixed():
        mask = np.unpackbits(bits,count=len(test)).astype(bool)
        out = np.empty_like(test)
        out[mask] = decode(parts,scales)
        out[~mask] = gguf.quants.dequantize(fallback,t.tensor_type)
        return out
    hybrid = mixed()
    assert np.array_equal(hybrid[~keep],test[~keep])
    error = np.linalg.norm(hybrid-test,axis=1)/norm
    assert error.max()<=.1
    payload = bits.nbytes+scales.nbytes+fallback.nbytes+sum(c.nbytes for c in parts)
    result['hybrid'] = dict(fallback_rows=len(fallback),payload_bytes=payload,
        shared_bytes=shared,mean_relative_error=float(error.mean()),max_error=float(error.max()),
        decode_ms=timing(mixed),projected_bytes=len(t.data)*payload/len(test)+shared)
    return result


def bilingual():
    env = tables(4)
    train, pairs = [], []
    for a in range(6):
        for b in range(6):
            if a==b:
                continue
            for i,order in enumerate(ORDERS):
                program = tuple((a,b)[j] for j in order)
                texts = [key(FORMS[lang][i].format(WORDS[lang][a],WORDS[lang][b]))
                         for lang in ('ko','en')]
                if b==(a+1)%6:
                    pairs.append((texts,program))
                else:
                    effect = tuple(apply(env,s,program) for s in range(16))
                    train.extend((text,effect) for text in texts)
    assert not {t for t,_ in train}.intersection(t for texts,_ in pairs for t in texts)
    model = fit(train)
    ok = same = abstain = 0
    for texts,program in pairs:
        ko,en = [predict(model,t) for t in texts]
        abstain += ko is None or en is None
        same += ko is not None and ko==en
        ok += ko==en==tuple(env[j] for j in program)
    return dict(training_strings=len(train),pairs=len(pairs),same=same,
                both_correct=ok,abstained_pairs=abstain)


if __name__=='__main__':
    report = dict(lookup=inventory_test(),bilingual=bilingual())
    print(report)
    (HERE/'phase15-results.json').write_text(json.dumps(report,indent=2),encoding='utf8')
