"""Create a project-separated two-file Unity functional development task."""
import hashlib,json,pathlib,shutil
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
src=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project/Paradox/Assets/Scripts/Game')
names=['GalleryPuzzle.cs','RelicPuzzle.cs'];reference={n:(src/n).read_text(encoding='utf-8-sig') for n in names}
initial=dict(reference)
def replace_once(name,before,after):
 if initial[name].count(before)!=1:raise ValueError('mutation not unique')
 initial[name]=initial[name].replace(before,after,1)
replace_once('GalleryPuzzle.cs','return x >= SafeTime;','return x > SafeTime;')
replace_once('GalleryPuzzle.cs','lane == answer[stage] || lane == decoy[stage]','lane == answer[stage] && lane == decoy[stage]')
replace_once('RelicPuzzle.cs','s == fake','s != fake')
case={'id':'paradox_gallery_relic','initial':initial,'reference':reference,
 'request':'Fix both puzzle files. Gallery: a spark is on from exactly SafeTime until the end of each period, including correct negative-time wrap; connected lanes include both the answer and the decoy. Relic: accept a placement only when every pedestal has a valid non-fake slot with the required era. Preserve unrelated behavior and public APIs.',
 'allowed':['GalleryPuzzle.cs|GalleryPuzzle.SparkOn','GalleryPuzzle.cs|GalleryPuzzle.Connected','RelicPuzzle.cs|RelicPuzzle.Check'],
 'source_project':'Paradox','source_hashes':{n:hashlib.sha256((src/n).read_bytes()).hexdigest() for n in names}}
(H/'benchmark_case.json').write_text(json.dumps(case,indent=2,ensure_ascii=False),encoding='utf8')
P=H/'benchmark_project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False);(P/'Assets/Game').mkdir()
for part in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round35/project'/part,P/part)
for n,s in reference.items():(P/'Assets/Game'/n).write_text(s,encoding='utf8')
test=r'''using System; using UnityEditor; using UnityEngine; using Paradox.Game;
public static class Round42Checks {
 static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
 public static void Run(){try{
  var g=new GalleryPuzzle();g.offset[0]=0;g.answer[0]=0;g.decoy[0]=2;
  Check(!g.SparkOn(0,0f),"spark zero");Check(!g.SparkOn(0,1.99f),"spark before boundary");
  Check(g.SparkOn(0,2f),"spark exact boundary");Check(!g.SparkOn(0,4f),"spark wraps");Check(g.SparkOn(0,-1f),"negative time wrap");
  Check(g.Connected(0,0)&&g.Connected(0,2)&&!g.Connected(0,1),"connected lanes");
  Check(g.Closed(0,2)&&!g.Closed(0,0)&&g.OpenLaneCount(0)==1,"lane interaction");
  var r=new RelicPuzzle();r.fake=4;r.eraOf=new[]{0,1,2,3,0};r.pedestalEra=new[]{0,1,2,3};
  Check(r.Check(new[]{0,1,2,3}),"valid relic placement");Check(!r.Check(new[]{4,1,2,3}),"reject fake");
  Check(!r.Check(new[]{-1,1,2,3})&&!r.Check(new[]{0,1,2,9}),"reject bounds");
  Check(!r.Check(new[]{0,2,1,3})&&!r.Check(null)&&!r.Check(new[]{0,1}),"reject wrong or incomplete");
  Check(r.RealSlotFor(0)==0,"real-slot interaction");Debug.Log("R42_PASS");EditorApplication.Exit(0);
 }catch(Exception e){Debug.LogError("R42_FAIL "+e);EditorApplication.Exit(1);}}
}'''
test=test.replace('public static void Run()', (H/'regression_checks.cs.txt').read_text(encoding='utf8')+' public static void Run()')
test=test.replace('Debug.Log("R42_PASS")','Regression();Debug.Log("R42_PASS")')
(P/'Assets/Editor/Round42Checks.cs').write_text(test,encoding='utf8');print('created independent-project two-file functional benchmark')
