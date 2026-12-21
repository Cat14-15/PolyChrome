from phase71_74 import *
import re,struct,shutil
D=H/'phase84-keep256'
dst=[D/m.name.replace('keep272','keep256') for m in models]
E,M=272,256
rx=re.compile(r'blk\.(\d+)\.(ffn_(?:gate|up|down)_exps|ffn_gate_inp)\.weight$')
def cos(x):
    x=x.astype(np.float32).reshape(E,-1)
    x/=np.maximum(np.linalg.norm(x,axis=1,keepdims=True),1e-8)
    return x@x.T
def plan(r):
    counts=json.loads((H/'phase74-results.json').read_text())
    tensors={t.name:t for t in r.tensors}
    ops={}
    summary=[]
    dynamic=[]
    for l in range(48):
        a,b=[np.array(counts[k][str(l)]) for k in ('AB','CD')]
        assert a.sum()==b.sum()==1280
        router=cos(tensors[f'blk.{l}.ffn_gate_inp.weight'].data)
        t=tensors[f'blk.{l}.ffn_up_exps.weight']
        x=gguf.quants.dequantize(np.ascontiguousarray(t.data[:,::160,:]),t.tensor_type)
        up=cos(x)
        np.fill_diagonal(router,-2)
        j=router.argmax(1)
        summary.append([float(router.max(1).mean()),float(up[np.arange(E),j].mean()),int(((a+b)==0).sum())])
        pairs=[]
        score=router+up
        for i in np.argsort(-score.max(1)):
            if a[i]+b[i] or any(i in pair for pair in pairs):continue
            candidates=[int(v) for v in np.argsort(-score[i]) if not any(v in pair for pair in pairs)]
            if not candidates:continue
            pairs.append((int(i),candidates[0]))
            if len(pairs)==E-M:break
        assert len(pairs)==E-M,(l,len(pairs))
        keep=[i for i in range(E) if i not in {x for x,y in pairs}]
        ops[l]=dict(keep=keep,pairs=pairs)
        for domain,visits in enumerate((a,b)):
            static=sorted(keep,key=lambda i:-int(a[i]+b[i]))[:64]
            hot=sorted(keep,key=lambda i:-int(visits[i]))[:64]
            dynamic.append(dict(layer=l,domain=domain,hot=hot,static_hits=int(visits[static].sum()),hits=int(visits[hot].sum())))
    save(81,summary)
    save(82,ops)
    save(83,dynamic)
    print(np.mean(summary,axis=0),min(x[2] for x in summary),flush=True)
    return ops

def build(r,ops):
    D.mkdir()
    buf=bytearray(models[0].read_bytes())
    key=b'qwen4exp.expert_count'
    assert buf.count(key)==1
    p=buf.index(key)+len(key)
    assert struct.unpack_from('<II',buf,p)==(4,E)
    struct.pack_into('<I',buf,p+4,M)
    dst[0].write_bytes(buf)
    w=gguf.GGUFWriter(dst[1],'x',use_temp_file=False)
    w.kv_data[0].clear()
    for k,f in r.fields.items():
        if not k.startswith('GGUF.'):w.add_key_value(k,f.contents(),f.types[0])
    for t in r.tensors:
        shape=list(t.data.shape)
        n=int(t.n_bytes)
        if rx.fullmatch(t.name):
            assert shape[0]==E
            shape[0]=M
            n=n//E*M
        else:assert E not in t.shape
        w.add_tensor_info(t.name,shape,t.data.dtype,n,raw_dtype=t.tensor_type)
    w.write_header_to_file()
    w.write_kv_data_to_file()
    w.write_ti_data_to_file()
    for t in r.tensors:
        x=np.asarray(t.data)
        match=rx.fullmatch(t.name)
        if match:
            op=ops[int(match[1])]
            if match[2]=='ffn_gate_inp':
                x=x.copy()
                for i,j in op['pairs']:
                    x[j]=.875*x[j]+.125*x[i]
            x=x[op['keep']]
        w.write_tensor_data(np.ascontiguousarray(x))
    w.close()
    shutil.copyfile(models[2],dst[2])
    rr=gguf.GGUFReader(str(dst[1]))
    assert len(rr.tensors)==len(r.tensors)
    assert sum(bool(rx.fullmatch(t.name)) and t.data.shape[0]==M for t in rr.tensors)==192
    assert gguf.GGUFReader(str(dst[0])).fields['qwen4exp.expert_count'].contents()==M
    save(84,dict(original=sum(f.stat().st_size for f in models),modified=sum(f.stat().st_size for f in dst)))
if __name__=='__main__':
    r=gguf.GGUFReader(str(models[1]))
    build(r,plan(r))
