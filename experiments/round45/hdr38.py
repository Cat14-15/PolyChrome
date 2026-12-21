import sys; sys.path.insert(0,'../round43/moe_prune')
from gg_import import gguf
import re,collections
for p in (1,2,3):
    r=gguf.GGUFReader(f'../../models/qwen38/Qwen3.8-Flash-Next-UD-IQ1_S-0000{p}-of-00003.gguf')
    print('PART',p,'tensors',len(r.tensors),'align',r.alignment)
    for k,f in r.fields.items():
        if not k.startswith('tokenizer') : 
            v=str(f.contents()); print(' ',k,[t.name for t in f.types],v[:80])
    c=collections.OrderedDict()
    for t in r.tensors:
        n=re.sub(r'blk\.\d+\.','blk.N.',t.name); c.setdefault(n,[]).append((tuple(int(x) for x in t.shape),t.tensor_type.name))
    for n,v in c.items(): print('   ',n,len(v),collections.Counter(v).most_common(3))
