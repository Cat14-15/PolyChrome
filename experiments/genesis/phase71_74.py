from phase72_73 import *
import sys,tempfile
sys.path.insert(0,str(H.parent/'round43/moe_prune'))
from gg_import import gguf
import numpy as np
def inspect():
    r=gguf.GGUFReader(str(models[0]))
    d={k:v.contents() for k,v in r.fields.items() if k.endswith(('expert_count','expert_used_count','block_count','architecture','embedding_length'))}
    d['bytes']=[m.stat().st_size for m in models]
    tensors=gguf.GGUFReader(str(models[1])).tensors
    d['experts_bytes']=sum(int(t.n_bytes) for t in tensors if '_exps.' in t.name)
    d['routers']=sum('ffn_gate_inp.weight' in t.name for t in tensors)
    save(71,d)
    print(d,flush=True)
def profile():
    out={}
    for task in ('AB','CD'):
        with tempfile.TemporaryDirectory(dir=H) as tmp:
            src=Path(tmp)/'tasks.txt'
            dst=Path(tmp)/'counts.gguf'
            src.write_text(('\n'.join(x for x,y in cases if y in task)+'\n')*10,encoding='utf8')
            args='-c 128 --chunks 1 --no-ppl -ngl all --fit off -ncmoe 42 -t 8 -b 128 -ub 128 --lazy-mode on -ot per_layer_token_embd=CPU'.split()
            with open(H/f'phase74-{task}.log','w') as log:
                subprocess.run([R/'runtime_b12977_cuda/llama-imatrix.exe','-m',models[0],'-f',src,'-o',dst,*args],stdout=log,stderr=log,timeout=200,check=True)
            r=gguf.GGUFReader(str(dst))
            out[task]={t.name.split('.')[1]:t.data.flatten().astype(int).tolist() for t in r.tensors if t.name.endswith('ffn_down_exps.weight.counts')}
            del r
            print(task,len(out[task]),flush=True)
            save(74,out)
if __name__=='__main__':
    inspect()
    profile()
