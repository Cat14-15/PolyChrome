"""Create a separate-project holdout from a licensed Unity source file."""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
original=(ROOT/'experiments/round15/eval_reference/AreaTransition.cs').read_text(encoding='utf-8')
old='areaTransitionName = newAreaTransitionName;'
if original.count(old) != 1: raise ValueError('Expected reference setter not found')
broken={
    'AreaTransition.cs':original.replace(old,'areaTransitionName = "1-1";',1),
    'TransitionCopier.cs':'public static class TransitionCopier { public static bool Copy(AreaTransition source, AreaTransition destination) { destination.SetAreaName(source.AreaTransitionName); return true; } }',
}
prompt=('Fix the Unity C# project. Preserve the existing public class names, methods, properties and default transition name. '
        'The setter must store the supplied name. TransitionCopier.Copy must return false for either null argument; '
        'otherwise copy the source transition name to the destination and return true. '
        'Return only one valid JSON object mapping each listed filename to complete corrected file contents. Do not use Markdown.\nFiles:\n'+json.dumps(broken,ensure_ascii=False))
row={'id':'transition','files':['AreaTransition.cs','TransitionCopier.cs'],'prompt':prompt,'source':'AreaTransition.cs adapted from thepaulcupido/unity-rpg-concept MIT commit 3a81ca8eb8c13fd8942495cbcb5f9a9b47a2af1e; artificial mutation; TransitionCopier authored for this test'}
p=ROOT/'experiments/round15/holdout.jsonl';p.write_text(json.dumps(row,ensure_ascii=False)+'\n',encoding='utf-8')
print('Independent real-source holdout cases: 1')

if __name__ == '__main__': pass
