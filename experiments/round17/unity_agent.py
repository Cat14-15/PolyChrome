"""Unity-specific repair prototype. Generated C# must be reviewed before Unity executes it."""
import argparse, hashlib, json, pathlib, re, subprocess, time
ROOT=pathlib.Path(__file__).resolve().parents[2]
PROJECT=ROOT/'experiments/round17/project'
RUN=ROOT/'experiments/round17/run'; RUN.mkdir(exist_ok=True)
UNITY=r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor\Unity.exe'
CLI=ROOT/'runtime/llama-cli.exe'; MODEL=ROOT/'models/Qwen3.5-9B-UD-IQ2_M.gguf'
REQUEST=('In this Unity project, AreaTransition.SetAreaTransitionName must store its supplied name. '
'TransitionCopier.Copy must return false if either argument is null; otherwise copy the source name into the destination and return true. '
'Preserve existing public API and default transition name.')

def digest(text): return hashlib.sha256(text.encode('utf-8')).hexdigest()
def locate():
    # Candidate files are discovered from names in the request; Editor tests are never edited.
    terms=set(re.findall(r'\b[A-Z][A-Za-z0-9_]+\b',REQUEST))
    hits=[p for p in (PROJECT/'Assets').rglob('*.cs') if 'Editor' not in p.relative_to(PROJECT/'Assets').parts and (p.stem in terms or any(t in p.read_text(encoding='utf-8') for t in terms if len(t)>8))]
    if not hits or len(hits)>8 or len({p.name for p in hits})!=len(hits): raise ValueError('Ambiguous or missing relevant files')
    return sorted(hits)

def propose(retry=False):
    files=locate(); originals={p.name:p.read_text(encoding='utf-8') for p in files}
    prompt=('Fix the Unity C# project. '+REQUEST+' Return exactly one JSON object mapping each filename to its complete corrected file contents; no Markdown.\nFiles:\n'+json.dumps(originals,ensure_ascii=False))
    if retry:
        diag=(RUN/'diagnostic.txt').read_text(encoding='utf-8')
        candidate=(RUN/'answer.txt').read_text(encoding='utf-8')
        prompt+='\nPrevious attempted answer:\n'+candidate+'\nActual compiler or Unity test output:\n'+diag+'\nRepair the reported error. Return the complete JSON object.'
    cmd=[str(CLI),'-m',str(MODEL),'-p',prompt,'-n','2048','-c','4096','--temp','0','--seed','42','-ngl','all','--device','Vulkan1','--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--perf','--fit','off']
    start=time.perf_counter(); proc=subprocess.run(cmd,capture_output=True,timeout=180)
    raw=proc.stdout.decode('utf-8','replace'); (RUN/'raw.txt').write_text(raw,encoding='utf-8'); (RUN/'runtime.log').write_bytes(proc.stderr)
    (RUN/'prompt.txt').write_text(prompt,encoding='utf-8')
    if proc.returncode: raise RuntimeError('Model process failed: '+str(proc.returncode))
    marker='(truncated)' if '(truncated)' in raw else prompt.splitlines()[-1]
    answer=raw.split(marker,1)[1].split('[ Prompt:',1)[0].strip()
    (RUN/'answer.txt').write_text(answer,encoding='utf-8')
    try: parsed=json.loads(answer); normalized=False
    except json.JSONDecodeError:
        parsed,end=json.JSONDecoder().raw_decode(answer)
        tail=answer[end:].strip()
        if tail != '}': raise ValueError('Malformed JSON, cannot safely normalize')
        normalized=True
    if not isinstance(parsed,dict) or set(parsed)!=set(originals) or any(not isinstance(v,str) for v in parsed.values()): raise ValueError('Unexpected files in model response')
    proposal={'paths':{p.name:str(p.relative_to(PROJECT)) for p in files},'original_hashes':{k:digest(v) for k,v in originals.items()},'contents':parsed,'normalized_extra_brace':normalized,'inference_seconds':round(time.perf_counter()-start,3),'retry':retry}
    (RUN/'proposal.json').write_text(json.dumps(proposal,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'proposal':str(RUN/'proposal.json'),'files':list(parsed),'normalized_extra_brace':normalized,'inference_seconds':proposal['inference_seconds']}))

def verify(reviewed):
    if not reviewed: raise ValueError('Review proposal.json before running generated code; use --reviewed after review')
    data=json.loads((RUN/'proposal.json').read_text(encoding='utf-8')); originals={}
    for name,rel in data['paths'].items():
        path=(PROJECT/rel).resolve()
        if not path.is_relative_to((PROJECT/'Assets').resolve()) or path.name!=name: raise ValueError('Invalid path')
        original=path.read_text(encoding='utf-8')
        if digest(original)!=data['original_hashes'][name]:raise ValueError('Input changed after proposal')
        originals[path]=original
    started=time.perf_counter(); success=False
    try:
        for name,rel in data['paths'].items(): (PROJECT/rel).write_text(data['contents'][name],encoding='utf-8')
        log=RUN/'unity.log'; log.unlink(missing_ok=True); cmd=[UNITY,'-batchmode','-nographics','-projectPath',str(PROJECT),'-executeMethod','Round15HoldoutChecks.Run','-logFile',str(log)]
        proc=subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        text=log.read_text(encoding='utf-8',errors='replace') if log.exists() else ''
        success=proc.returncode==0 and 'ROUND15_HOLDOUT_PASSED' in text
        diagnostic='\n'.join(x for x in text.splitlines() if ('error CS' in x or 'Exception:' in x or 'error:' in x))[-8000:]
        if not success and not diagnostic: diagnostic='Unity failed without a recognized diagnostic; inspect unity.log.'
        (RUN/'diagnostic.txt').write_text(diagnostic,encoding='utf-8')
        result={'pass':success,'unity_exit':proc.returncode,'elapsed_seconds':round(time.perf_counter()-started,3),'normalized_extra_brace':data['normalized_extra_brace'],'retry':data['retry']}
        (RUN/'result.json').write_text(json.dumps(result,indent=2),encoding='utf-8'); print(json.dumps(result))
    finally:
        if not success:
            for path,content in originals.items(): path.write_text(content,encoding='utf-8')

if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('action',choices=['propose','retry','verify']); p.add_argument('--reviewed',action='store_true'); p.add_argument('--request',help='Unity C# repair request for this isolated test project'); args=p.parse_args()
    if args.request: REQUEST=args.request
    if args.action=='verify': verify(args.reviewed)
    else: propose(args.action=='retry')
