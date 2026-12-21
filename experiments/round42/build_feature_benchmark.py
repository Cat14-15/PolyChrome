"""Create a distinct two-file feature task in a copied Unity project."""
import hashlib,json,pathlib,shutil
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
src=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project/Paradox/Assets/Scripts/Game')
names=['GalleryPuzzle.cs','RelicPuzzle.cs'];initial={n:(src/n).read_text(encoding='utf-8-sig') for n in names};reference=dict(initial)
def change(name,before,after):
 if reference[name].count(before)!=1:raise ValueError('reference insertion not unique')
 reference[name]=reference[name].replace(before,after,1)
change('GalleryPuzzle.cs','            float x = (t + offset[stage]) % Period;','            if (stage < 0 || stage >= Stages) return false;\n            float x = (t + offset[stage]) % Period;')
change('RelicPuzzle.cs','                int s = placed[p];\n                if (s < 0 || s >= Slots || s == fake || eraOf[s] != pedestalEra[p]) return false;',
 '                int s = placed[p];\n                if (s < 0 || s >= Slots || s == fake || eraOf[s] != pedestalEra[p]) return false;\n                for (int previous = 0; previous < p; previous++) if (placed[previous] == s) return false;')
case={'id':'paradox_gallery_relic_feature','initial':initial,'reference':reference,
 'request':'Implement both requested changes. Gallery: SparkOn must return false for a stage index less than zero or at least Stages; valid stage timing must remain unchanged. Relic: Check must reject any placement that uses the same slot on more than one pedestal, even if the corresponding requested eras happen to match. Preserve valid placements, all other behavior, and public APIs.',
 'allowed':['GalleryPuzzle.cs|GalleryPuzzle.SparkOn','RelicPuzzle.cs|RelicPuzzle.Check'],
 'source_project':'Paradox','source_hashes':{n:hashlib.sha256((src/n).read_bytes()).hexdigest() for n in names}}
(H/'feature_case.json').write_text(json.dumps(case,indent=2,ensure_ascii=False),encoding='utf8')
P=H/'feature_project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False);(P/'Assets/Game').mkdir()
for part in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round35/project'/part,P/part)
for n,s in reference.items():(P/'Assets/Game'/n).write_text(s,encoding='utf8')
test=r'''using System;using UnityEditor;using UnityEngine;using Paradox.Game;
public static class Round42FeatureChecks {
 static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
 public static void Run(){try{
  var g=new GalleryPuzzle();g.offset[0]=0;
  Check(!g.SparkOn(-1,0f)&&!g.SparkOn(GalleryPuzzle.Stages,0f),"invalid stage must return false");
  Check(!g.SparkOn(0,0f)&&g.SparkOn(0,2f)&&g.SparkOn(0,-1f),"valid stage timing");
  var r=new RelicPuzzle();r.fake=4;r.eraOf=new[]{0,1,2,3,0};r.pedestalEra=new[]{0,1,2,3};
  Check(r.Check(new[]{0,1,2,3}),"valid placement");Check(!r.Check(new[]{4,1,2,3}),"fake placement");
  r.pedestalEra=new[]{0,0,2,3};Check(!r.Check(new[]{0,0,2,3}),"duplicate slot must fail");
  Check(!r.Check(null)&&!r.Check(new[]{-1,1,2,3}),"invalid placement");
  Debug.Log("R42F_PASS");EditorApplication.Exit(0);
 }catch(Exception e){Debug.LogError("R42F_FAIL "+e);EditorApplication.Exit(1);}}
}'''
test=test.replace('public static void Run()', (H/'regression_checks.cs.txt').read_text(encoding='utf8')+' public static void Run()')
test=test.replace('Debug.Log("R42F_PASS")','Regression();Debug.Log("R42F_PASS")')
(P/'Assets/Editor/Round42FeatureChecks.cs').write_text(test,encoding='utf8');print('created two-file feature development task')
