"""Bounded repair experiment. Generation/compile are automatic; execution requires review.

References/tests are never supplied to the model. Each iteration reads the last
candidate, not the original source. All files remain inside round22.
"""
import argparse
import datetime
import hashlib
import json
import os
import pathlib
import re
import subprocess
import time

HERE=pathlib.Path(__file__).resolve().parent
ROOT=HERE.parents[1]
UNITY=pathlib.Path(r'C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor')
CSC=r'C:\Program Files\dotnet\sdk\9.0.312\Roslyn\bincore\csc.dll'
MODEL=ROOT/'models/Qwen3.5-9B-UD-IQ2_M.gguf'
MODEL_SHA='a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'
FLAGS=getattr(subprocess,'CREATE_NO_WINDOW',0)

POLICY='''Repair the supplied Unity C# files with minimal changes. Preserve public APIs and unrelated data.
Before answering, silently check every existing member and every cross-file call against its declaration.
Replace existing implementations; do not append duplicate fields, properties, methods or classes.
Use fully qualified System or UnityEngine names unless their using directive is present.
Trace the requested normal, boundary and null cases. Keep event handler signatures consistent.
Return ONLY one valid JSON object mapping EVERY supplied filename to its COMPLETE corrected source string.
Do not return Markdown, explanations, patches, or extra keys. Use valid JSON string escaping.'''


def read(path):
    return json.loads(path.read_text(encoding='utf8'))


def write(path, value):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value,indent=2,ensure_ascii=False),encoding='utf8')


def cases():
    return read(HERE/'cases.json')


def task_files(c):
    folder=HERE/'tasks'/c['id']/'Assets/Scripts'
    if not folder.exists():return c['initial']  # Round22 runs started before materialization.
    paths=sorted(folder.glob('*.cs'))
    if {p.name for p in paths}!=set(c['initial']):raise ValueError('Task file inventory differs')
    files={p.name:p.read_text(encoding='utf8') for p in paths}
    if files!=c['initial']:raise ValueError('Frozen evaluation input changed')
    return files


def local(path):
    path=path.resolve()
    if not path.is_relative_to(HERE):
        raise ValueError('Output/input run folder must be inside round22')
    return path


def extract(raw, prompt):
    # llama-cli echoes the prompt despite --no-display-prompt in this runtime.
    # Use a unique final delimiter, so source-code braces cannot become an answer.
    marker='R22_OUTPUT_JSON:'
    if marker in raw:
        answer=raw.rsplit(marker,1)[1]
    elif '(truncated)' in raw:
        answer=raw.split('(truncated)',1)[1]
    else:
        raise ValueError('Missing response delimiter')
    return answer.split('[ Prompt:',1)[0].strip()


def parse_answer(answer, names):
    def unique(pairs):
        out={}
        for key,value in pairs:
            if key in out: raise ValueError('Duplicate JSON key: '+key)
            out[key]=value
        return out
    files=json.loads(answer,object_pairs_hook=unique)
    if not isinstance(files,dict) or set(files)!=set(names) or not all(isinstance(v,str) for v in files.values()):
        raise ValueError('Expected exactly all supplied filenames with string source contents')
    return files


def compile_files(c, files, sub):
    api=UNITY/'Data/MonoBleedingEdge/lib/mono/4.8-api'
    refs=list(api.glob('*.dll'))+list((api/'Facades').glob('*.dll'))
    refs+=list((UNITY/'Data/Managed/UnityEngine').glob('*.dll'))
    if not refs: raise RuntimeError('Compiler reference assemblies missing')
    sources=[]
    for name,src in files.items():
        if pathlib.Path(name).name!=name or not name.endswith('.cs'):raise ValueError('Invalid filename')
        path=sub/name;path.write_text(src,encoding='utf8');sources.append(path)
    dll=sub/(c['id']+'.dll')
    rsp=sub/'compile.rsp'
    rsp.write_text('\n'.join(['-nologo','-utf8output','-preferreduilang:en-US','-target:library','-nostdlib','-out:"'+str(dll)+'"']+
                            ['-r:"'+str(x)+'"' for x in refs]+['"'+str(x)+'"' for x in sources]),encoding='utf8')
    r=subprocess.run(['dotnet',CSC,'@'+str(rsp)],capture_output=True,timeout=60,creationflags=FLAGS)
    diag=(r.stdout+r.stderr).decode('utf8',errors='replace')
    (sub/'compile.log').write_text(diag,encoding='utf8')
    return dict(status='pending_review' if r.returncode==0 else 'compile_fail',compile_exit=r.returncode,
                diagnostic=diag,files=files,dll=str(dll))


def prepare(args):
    run=local(pathlib.Path(args.run));run.mkdir(parents=True,exist_ok=True)
    out=run/('attempt'+str(args.attempt))
    if out.exists():raise ValueError('Attempt already exists; refusing to overwrite')
    out.mkdir()
    allcases=cases(); previous=None
    if args.attempt:
        previous=read(run/('attempt'+str(args.attempt-1))/'result.json')
        if any(r['status']=='pending_review' for r in previous['cases'].values()):
            raise ValueError('Previous attempt still requires reviewed Unity checks')
    config=read(run/'config.json') if (run/'config.json').exists() else None
    if config is None:
        # Hash once per run and freeze generation policy before looking at new-case results.
        digest=hashlib.file_digest(MODEL.open('rb'),'sha256').hexdigest()
        if digest!=MODEL_SHA:raise ValueError('Model hash mismatch')
        config=dict(mode=args.mode,model_sha256=digest,policy=POLICY,seed=42,temp=0,
                    context=4096,max_tokens=2048,max_retries=3,device='Vulkan1')
        write(run/'config.json',config)
    if config['mode']!=args.mode or args.attempt>3:raise ValueError('Run configuration mismatch')
    report=dict(mode=args.mode,attempt=args.attempt,cases={})
    for c in allcases:
        name=c['id']
        if previous and name not in previous['cases']:continue
        prev=previous['cases'][name] if previous else None
        if prev and prev['status']=='pass':
            report['cases'][name]=dict(prev,carried=True);continue
        sub=out/name;sub.mkdir()
        files=prev.get('files',c['initial']) if prev else task_files(c)
        if args.mode in ('golden','initial'):
            files=c['reference'] if args.mode=='golden' else c['initial']
            row=compile_files(c,files,sub)
        else:
            answer=''
            runtime=''
            header=('Fix this Unity C# project. '+c['request']+
                    ' Return only one valid JSON object mapping the given filenames to their complete corrected content, without Markdown.')
            if args.mode=='improved':header=POLICY+'\nRequirements: '+c['request']
            prompt=header+'\nFiles:\n'+json.dumps(files,ensure_ascii=False)
            if prev:
                diag=prev['diagnostic']
                # Exact error lines only; no test source or reference solutions.
                lines=[s for s in diag.splitlines() if 'error CS' in s or 'R22_FAIL ' in s]
                prompt+='\nActual failed check:\n'+'\n'.join(lines or [diag])[:3500]
                if prev['status']=='format_fail':prompt+='\nPrevious invalid response:\n'+prev.get('answer','')[:5000]
                prompt+='\nCorrect this current candidate. Keep already correct behavior. Return the complete file map.'
            prompt+='\nR22_OUTPUT_JSON:'
            (sub/'prompt.txt').write_text(prompt,encoding='utf8')
            command=[str(ROOT/'runtime/llama-cli.exe'),'-m',str(MODEL),'-p',prompt,'-n','2048','-c','4096',
                     '--temp','0','--seed','42','-ngl','all','--fit','off','--device','Vulkan1',
                     '--single-turn','--simple-io','--no-display-prompt','--reasoning','off','--perf']
            start=time.perf_counter()
            try:
                r=subprocess.run(command,capture_output=True,timeout=180,creationflags=FLAGS)
                raw=r.stdout.decode('utf8',errors='replace'); runtime=r.stderr.decode('utf8',errors='replace')
                (sub/'raw.txt').write_text(raw,encoding='utf8');(sub/'runtime.log').write_text(runtime,encoding='utf8')
                if r.returncode:raise ValueError('Model process exit '+str(r.returncode))
                answer=extract(raw,prompt);(sub/'answer.txt').write_text(answer,encoding='utf8')
                files=parse_answer(answer,c['initial'])
                row=compile_files(c,files,sub)
                row['answer']=answer
            except (ValueError,subprocess.TimeoutExpired) as e:
                row=dict(status='format_fail' if isinstance(e,ValueError) else 'generation_timeout',
                         diagnostic=str(e),files=files,answer=answer)
            row['wall_seconds']=round(time.perf_counter()-start,3)
            row['tokens']=re.findall(r'(?:prompt eval time|eval time)\s*=.*',runtime)
        report['cases'][name]=row
        write(out/'result.json',report)
        print(name,row['status'],row.get('wall_seconds',''),flush=True)
    write(out/'result.json',report)
    print('REVIEW_REQUIRED',out,flush=True)


def check(args):
    if not args.reviewed:raise ValueError('Read all generated C# sources before --reviewed execution')
    out=local(pathlib.Path(args.folder));report=read(out/'result.json');manifest=[];hashes={}
    for name,row in report['cases'].items():
        if row['status']!='pending_review':continue
        dll=local(pathlib.Path(row['dll']))
        for filename,src in row['files'].items():
            if (dll.parent/filename).read_text(encoding='utf8')!=src:raise ValueError('Source changed after compilation')
        hashes[name]=hashlib.sha256(dll.read_bytes()).hexdigest()
        manifest.append(name+'|'+str(dll))
    if not manifest:
        print('No pending candidates');return
    manifest_path=out/'manifest.txt';manifest_path.write_text('\n'.join(manifest),encoding='utf8')
    log=out/'unity.log'
    env=dict(os.environ,R22_MANIFEST=str(manifest_path))
    start=time.perf_counter()
    r=subprocess.run([str(UNITY/'Unity.exe'),'-batchmode','-nographics','-projectPath',str(HERE/'project'),
                      '-executeMethod','Round22Checks.Run','-logFile',str(log)],
                     env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,creationflags=FLAGS)
    text=log.read_text(encoding='utf8',errors='replace') if log.exists() else ''
    for name in hashes:
        row=report['cases'][name]
        passed=bool(re.search(r'^R22_PASS '+re.escape(name)+r'\s*$',text,re.M))
        fail=[line for line in text.splitlines() if 'R22_FAIL '+name+':' in line]
        row.update(status='pass' if passed else ('test_fail' if fail else 'unity_not_run'),
                   diagnostic='\n'.join(fail) if fail else ('' if passed else 'Unity did not execute check; inspect unity.log'),
                   reviewed_dll_sha256=hashes[name])
    report.update(unity_exit=r.returncode,unity_seconds=round(time.perf_counter()-start,3))
    write(out/'result.json',report)
    print(json.dumps({n:r['status'] for n,r in report['cases'].items()}),flush=True)


def recompile(args):
    out=local(pathlib.Path(args.folder));report=read(out/'result.json')
    backup=out/'result.pre_unity_refs.json'
    if backup.exists():raise ValueError('Already recompiled')
    write(backup,report)
    index={c['id']:c for c in cases()}
    for name,row in report['cases'].items():
        if 'compile_exit' not in row:continue
        oldlog=out/name/'compile.log'
        if oldlog.exists():oldlog.rename(out/name/'compile.net9.log')
        row.update(compile_files(index[name],row['files'],out/name))
    write(out/'result.json',report)
    log=out/'unity.log'
    if log.exists():log.rename(out/'unity.pre_unity_refs.log')
    print('Recompiled unchanged candidates against Unity Mono reference assemblies')


def diagnostics(args):
    out=local(pathlib.Path(args.folder));report=read(out/'result.json')
    backup=out/'result.before_utf8_diagnostics.json'
    if backup.exists():raise ValueError('Diagnostics already refreshed')
    write(backup,report)
    index={c['id']:c for c in cases()}
    for name,row in report['cases'].items():
        if row['status']!='compile_fail':continue
        sub=out/name
        (sub/'compile.log').rename(sub/'compile.before_utf8.log')
        new=compile_files(index[name],row['files'],sub)
        if new['status']!='compile_fail':raise ValueError('Compilation status unexpectedly changed')
        row['diagnostic']=new['diagnostic'];row['diagnostic_encoding']='UTF-8 English; unchanged source recompiled'
    write(out/'result.json',report)
    print('Refreshed compiler diagnostics only; no candidate source or test status changed')


def main():
    p=argparse.ArgumentParser();s=p.add_subparsers(dest='action',required=True)
    a=s.add_parser('prepare');a.add_argument('--run',required=True);a.add_argument('--attempt',type=int,default=0)
    a.add_argument('--mode',choices=['baseline','improved','golden','initial'],required=True)
    a=s.add_parser('check');a.add_argument('--folder',required=True);a.add_argument('--reviewed',action='store_true')
    a=s.add_parser('recompile');a.add_argument('--folder',required=True)
    a=s.add_parser('diagnostics');a.add_argument('--folder',required=True)
    args=p.parse_args()
    {'prepare':prepare,'check':check,'recompile':recompile,'diagnostics':diagnostics}[args.action](args)


if __name__=='__main__':main()
