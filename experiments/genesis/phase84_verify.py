from phase81_84 import *
def verify():
    plan=json.loads((H/'phase82-results.json').read_text())
    def tensors(path):
        return {t.name:t for t in gguf.GGUFReader(str(path)).tensors}
    old,new=tensors(models[1]),tensors(dst[1])
    assert old.keys()==new.keys()
    checks=0
    for name,t in old.items():
        match=rx.fullmatch(name)
        u=new[name]
        assert t.tensor_type==u.tensor_type
        if not match:
            assert np.array_equal(t.shape,u.shape)
            continue
        op=plan[match[1]]
        if match[2]=='ffn_gate_inp':
            expected=t.data.copy()
            for i,j in op['pairs']:
                expected[j]=.875*expected[j]+.125*expected[i]
            assert np.array_equal(expected[op['keep']],u.data)
        else:
            for idx in (0,127,255):
                assert np.array_equal(t.data[op['keep'][idx],0],u.data[idx,0])
        checks+=1
    assert checks==192
    print('verified',checks)
if __name__=='__main__': verify()
