"""Qwen3.8(3조각) 전문가 덜어내기. python slim38.py IMATRIX.gguf M OUTDIR
조각1 = expert_count 만 고친 복사본, 조각2 = 전문가·라우터를 자른 새 파일, 조각3(글자 표) = 하드링크(용량 안 씀). 한 텐서씩 써서 메모리를 적게 씀."""
import sys,os,re,json,struct,shutil,numpy as np
sys.path.insert(0,'../round43/moe_prune')
from gg_import import gguf
from gguf import GGUFReader,GGUFWriter,GGUFValueType
im,M,od=sys.argv[1],int(sys.argv[2]),sys.argv[3]
S='../../models/qwen38/'; N='Qwen3.8-Flash-Next-UD-IQ1_S-0000%d-of-00003.gguf'; O=od+'/Qwen3.8-keep%d-0000%%d-of-00003.gguf'%M
os.makedirs(od,exist_ok=True); E=512
it={t.name:np.asarray(t.data).astype(np.float64) for t in GGUFReader(im).tensors if '_exps' in t.name}
keep={}; cov=[]; per={}
for l in range(48):
    c=it[f'blk.{l}.ffn_down_exps.weight.counts'].reshape(-1); s=it[f'blk.{l}.ffn_down_exps.weight.in_sum2'].reshape(E,-1).sum(1)
    assert len(c)==E; per[l]=(c,s)
allp=np.concatenate([s/np.maximum(c,1) for c,s in per.values()]); th=np.quantile(allp,0.998); g=0
for l,(c,s) in per.items():
    sc=c/c.sum()+s/s.sum()
    must=np.where((s/np.maximum(c,1)>=th)&(c>=5))[0]; g+=len(must); sc[must]+=1e3   # 값이 유난히 큰 전문가 보호
    k=np.sort(np.argsort(-sc,kind='stable')[:M]); keep[l]=k; cov.append(c[k].sum()/c.sum())
print('keep',M,'guard',g,'usage covered mean %.3f min %.3f (layer %d)'%(np.mean(cov),min(cov),int(np.argmin(cov))),'unused experts per layer',np.mean([(c==0).sum() for c,_ in per.values()]))
json.dump({l:[int(x) for x in k] for l,k in keep.items()},open(od+'/keep.json','w'))
if len(sys.argv)>4: sys.exit()
b=bytearray(open(S+N%1,'rb').read()); key=b'qwen4exp.expert_count'; assert b.count(key)==1
p=b.index(key)+len(key); assert struct.unpack_from('<II',b,p)==(4,E); struct.pack_into('<I',b,p+4,M); open(O%1,'wb').write(b)
if os.path.exists(O%3): os.remove(O%3)
os.link(S+N%3,O%3)
r=GGUFReader(S+N%2); w=GGUFWriter(O%2,'x',use_temp_file=False); w.kv_data[0].clear()
for k,f in r.fields.items():
    if not k.startswith('GGUF.'): w.add_key_value(k,f.contents(),f.types[0])
def sel(t):
    m=re.match(r'blk\.(\d+)\.(ffn_(?:gate|up|down)_exps|ffn_gate_inp)\.weight$',t.name); return keep[int(m.group(1))] if m else None
for t in r.tensors:
    k=sel(t); sh=list(t.data.shape); nb=t.n_bytes
    if k is not None: assert sh[0]==E; sh[0]=M; nb=nb//E*M
    w.add_tensor_info(t.name,sh,t.data.dtype,int(nb),raw_dtype=t.tensor_type)
w.write_header_to_file(); w.write_kv_data_to_file(); w.write_ti_data_to_file()
for t in r.tensors:
    k=sel(t); d=np.asarray(t.data); w.write_tensor_data(np.ascontiguousarray(d if k is None else d[k]))
w.close(); print('written',O%2,round(os.path.getsize(O%2)/1e9,2),'GB')
