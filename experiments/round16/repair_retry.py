"""Round 16 bounded repair prototype: copy inputs, return real diagnostics, propose retry."""
import json, pathlib, shutil, sys
ROOT=pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
import evaluate_baseline as runner
BASE=ROOT/'logs/baseline-20261116T154727Z'
WORK=ROOT/'experiments/round16/work'
CASES=[json.loads(x) for x in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf-8').splitlines() if x.strip()]

def prepare():
    WORK.mkdir(parents=True,exist_ok=True)
    results=json.loads((BASE/'unity_check_base/result.json').read_text(encoding='utf-8'))['cases']
    unity=(BASE/'unity_check_base/unity.log').read_text(encoding='utf-8',errors='replace')
    prompts={}
    for case in CASES:
        name=case['id']; folder=WORK/name; folder.mkdir(exist_ok=True)
        request,files_json=case['prompt'].split('\nFiles:\n',1)
        files=json.loads(files_json)
        if set(files)!=set(case['files']) or any(pathlib.Path(k).name!=k for k in files):raise ValueError('Unexpected filename')
        for filename,content in files.items():(folder/filename).write_text(content,encoding='utf-8')
        # Read files from the disposable task workspace, not the original game.
        current={filename:(folder/filename).read_text(encoding='utf-8') for filename in case['files']}
        previous=(BASE/'unity_check_base'/name/'answer.txt').read_text(encoding='utf-8')
        row=results[name]
        if row['standalone_compile_exit'] != 0:
            diagnostic=(BASE/'unity_check_base'/name/'compile.log').read_text(encoding='utf-8',errors='replace')
        else:
            diagnostic='\n'.join(line for line in unity.splitlines() if 'ROUND14_FAIL '+name+':' in line)
        if not diagnostic.strip():raise ValueError('Missing real diagnostic for '+name)
        (folder/'diagnostic.txt').write_text(diagnostic,encoding='utf-8')
        prompts[name]=(request+'\nFiles:\n'+json.dumps(current,ensure_ascii=False)+'\n\nYour previous attempted answer:\n'+previous+'\n\nThe actual compiler or test reported:\n'+diagnostic+'\nFix all reported errors and the requirements. Return ONLY the complete JSON object with exactly the requested filenames.')
    return prompts

if __name__=='__main__':
    runner.MODEL=ROOT/'models/Qwen3.5-9B-UD-IQ2_M.gguf'
    runner.MODEL_SHA256='a31b6b4c603ddd66b5496ee065c9dd13b2b6de77dce9e5d59609aef8d39868e7'
    runner.GPU_LAYERS='all';runner.FIT_MODE='off';runner.CASES=prepare();runner.main()
