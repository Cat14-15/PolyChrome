"""Read tensor directories only. An index pass is not an inference pass."""
from pathlib import Path
import sys,json,re,subprocess,shutil
lab=Path(__file__).resolve().parent
root=lab.parent
sys.path.insert(0,str(lab/'engine/src'))
import qalt_index as q

def audit(files):
    info={'files':[f.name for f in files],'bytes':sum(f.stat().st_size for f in files)}
    if not files:
        return dict(info,error='missing GGUF')
    layers={}
    for i,f in enumerate(files):
        md,ts,offset=q.directory(f)
        if i==0:
            family=md['general.architecture']
            info.update(family=family,experts=md.get(family+'.expert_count'),active=md.get(family+'.expert_used_count'))
        if md.get('split.no',0)!=i or md.get('split.count',1)!=len(files):
            raise ValueError('shard order or count')
        for name,(_,_,start,size) in ts.items():
            if offset+start+size>f.stat().st_size: raise ValueError('truncated shard')
            match=re.fullmatch(r'blk\.(\d+)\.ffn_\w+_exps\.weight',name)
            if match:
                k=int(match[1])
                layers[k]=layers.get(k,0)+size
    info['layersMiB']=[round(layers.get(k,0)/2**20,2) for k in range(max(layers,default=-1)+1)]
    info['index']={}
    for arch in ['generic_gguf']+(['qwen_moe'] if family=='qwen4exp' else []):
        try:
            q.load({'arch':arch,'shards':[str(f) for f in files]})
            info['index'][arch]='index accepted'
        except (ValueError,KeyError,TypeError,IndexError) as e:
            info['index'][arch]=str(e)
    return info

if __name__=='__main__':
    report={'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=lab/'engine',text=True).strip(),
            'diskFreeGiB':round(shutil.disk_usage(root).free/2**30,1)}
    example=json.loads((lab/'engine/qalt.example.json').read_text(encoding='utf8'))
    report['examples']={}
    def inspect(node):
        if not isinstance(node,dict):return
        if 'shards' in node and 'gpu_mib' in node:
            report['examples'][node['shards'][0]]={k:node.get(k) for k in ('gpu_mib','ram_mib','arch')}
        for v in node.values():inspect(v)
    inspect(example)
    for name,pattern in [('qwen4','models/qwen4/*keep35agent*.gguf'),('qwen36','models/*keep35agent*.gguf'),('quartz','models/*0.8B*.gguf')]:
        report[name]=audit(sorted(root.glob(pattern)))
        m=report[name]
        print(name,m.get('index'),sum(m.get('layersMiB',[])[28:30]))
    (lab/'audit.json').write_text(json.dumps(report,indent=2),encoding='utf8')
