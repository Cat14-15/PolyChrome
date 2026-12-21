"""Create training-only artificial mutations from two separate local projects."""
import hashlib,json,pathlib,shutil
H=pathlib.Path(__file__).resolve().parent/'real_training';R=H.parents[2]
games=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project')
sources={'harvest':games/'TinyHarvest/Assets/TinyHarvest/Scripts/Data.cs','digger':games/'TinyDigger/Assets/TinyDigger/Scripts/Data.cs'}
raw={k:p.read_text(encoding='utf-8-sig') for k,p in sources.items()}
def method(project, signature):
 text=raw[project];start=text.index(signature);begin=text.index('{',start);depth=0
 for i in range(begin,len(text)):
  if text[i]=='{':depth+=1
  elif text[i]=='}':
   depth-=1
   if depth==0:return text[start:i+1]
 raise ValueError('unclosed method')
def expr(project,signature):
 text=raw[project];start=text.index(signature);return text[start:text.index(';',start)+1]
rows=[]
def family(project,name,source,wrapper,mutations,request,test):
 for n,(before,after) in enumerate(mutations):
  if source.count(before)!=1:raise ValueError(f'{name}/{n} mutation not unique: {before}')
  filename='GameSnippet.cs'
  rows.append({'id':f'{project}_{name}_{n+1:02d}','family':f'{project}_{name}','source_project':project,
   'source_file':str(sources[project]),'source_sha256':hashlib.sha256(sources[project].read_bytes()).hexdigest(),
   'request':request,'initial':{filename:wrapper.replace('METHOD',source.replace(before,after,1))},
   'reference':{filename:wrapper.replace('METHOD',source)},'allowed':[filename+'|Defs.'+name],
   'test':test,'mutation':{'from':before,'to':after}})

fields=['chickens','cows','sheep'];support='public class SaveData { public int chickens,cows,sheep; } public static class Defs { METHOD }'
cnt=expr('harvest','public static int AnimalCount(')
cnt_tests='var t=Find("SaveData");var x=Activator.CreateInstance(t);var ns=new[]{"chickens","cows","sheep"};for(int i=0;i<3;i++)t.GetField(ns[i]).SetValue(x,i+3);var m=Find("Defs").GetMethod("AnimalCount");for(int i=0;i<3;i++)Check((int)m.Invoke(null,new object[]{x,i})==i+3,"count "+i);'
family('harvest','AnimalCount',cnt,support,[(f's.{x}',f's.{fields[(i+1)%3]}') for i,x in enumerate(fields)],'Return chickens for index 0, cows for 1, and sheep for all other indices.',cnt_tests)
add=method('harvest','public static void AddAnimal(')
add_tests='var t=Find("SaveData");var ns=new[]{"chickens","cows","sheep"};var m=Find("Defs").GetMethod("AddAnimal");for(int i=0;i<3;i++){var x=Activator.CreateInstance(t);m.Invoke(null,new object[]{x,i});for(int j=0;j<3;j++)Check((int)t.GetField(ns[j]).GetValue(x)==(i==j?1:0),"animal "+i+"/"+j);}'
family('harvest','AddAnimal',add,support,[(f's.{x}++;',f's.{fields[(i+1)%3]}++;') for i,x in enumerate(fields)],'Increment only chickens for index 0, cows for 1, or sheep for other indices.',add_tests)
fmt=method('harvest','public static string Fmt(');fmtwrap='using System; public static class Defs { METHOD }'
fmt_tests='System.Threading.Thread.CurrentThread.CurrentCulture=System.Globalization.CultureInfo.InvariantCulture;var m=Find("Defs").GetMethod("Fmt");double[] x={double.NaN,double.PositiveInfinity,9.5,11.3,1000,10000,100000,-1500};string[] y={"∞","∞","9.5","11","1.00K","10.0K","100K","-1.50K"};for(int i=0;i<x.Length;i++)Check((string)m.Invoke(null,new object[]{x[i]})==y[i],"fmt "+i);'
fmt_mut=[('double.IsNaN(v) ||','double.IsNaN(v) &&'),('a >= 1000','a > 1000'),('v < 10','v < 9'),('a >= 100 ?','a > 100 ?'),('a >= 10 ?','a > 10 ?'),('v < 0 ? -a : a','v < 0 ? a : a')]
family('harvest','Fmt',fmt,fmtwrap,fmt_mut,'Format numbers with K/M/B suffixes, preserve sign and correct thresholds and precision; NaN and infinity display ∞.',fmt_tests)
stratum=method('digger','public static int StratumOf(');dw='using System; public static class Defs { public const int Zones=131,Strata=18; METHOD }'
str_tests='var m=Find("Defs").GetMethod("StratumOf");int[] bounds={24,54,94,134,174,200,240,280,330,385,445,520,600,680,770,850,930};for(int i=0;i<bounds.Length;i++){Check((int)m.Invoke(null,new object[]{bounds[i]})==i,"bound "+i);Check((int)m.Invoke(null,new object[]{bounds[i]+1})==i+1,"after "+i);}Check((int)m.Invoke(null,new object[]{1000})==17,"1000");Check((int)m.Invoke(null,new object[]{1001})==18,"1001");Check((int)m.Invoke(null,new object[]{1080})==18,"1080");Check((int)m.Invoke(null,new object[]{1081})==19,"1081");Check((int)m.Invoke(null,new object[]{1000000})==130,"cap");'
bounds=[24,54,94,134,174,200,240,280,330,385,445,520,600,680,770,850,930]
mut=[(f'y <= {n} ?',f'y < {n} ?') for n in bounds]+[('y > 1000','y >= 1000'),('y - 1001','y - 1000'),('Zones - 1','Zones - 2')]
family('digger','StratumOf',stratum,dw,mut,'Map depths to the existing strata using inclusive boundaries; after depth 1000 advance one zone per 80 rows and cap at the last zone.',str_tests)
sprite=expr('digger','public static int SpriteStratum(')
sprite_tests='var m=Find("Defs").GetMethod("SpriteStratum");int[] x={0,12,17,18,19,23,24,30};int[] y={0,12,17,12,13,17,12,12};for(int i=0;i<x.Length;i++)Check((int)m.Invoke(null,new object[]{x[i]})==y[i],"sprite "+x[i]);'
family('digger','SpriteStratum',sprite,dw,[('zone < Strata','zone <= Strata'),('12 +','13 +'),('zone - 18','zone - 17'),('% 6','% 5')],'Keep sprite indices below 18; for deeper zones cycle through sprite indices 12 through 17.',sprite_tests)
reward=method('digger','public static bool RewardOnly(')
rewardwrap='using System; public static class Defs { public sealed class StyleDef { public long cost; } METHOD }'
reward_tests='var t=Find("Defs+StyleDef");var m=Find("Defs").GetMethod("RewardOnly");long[] x={-5,-4,-3,-2,-1,0,1};bool[] y={true,true,true,false,true,false,false};for(int i=0;i<x.Length;i++){var d=Activator.CreateInstance(t);t.GetField("cost").SetValue(d,x[i]);Check((bool)m.Invoke(null,new object[]{d})==y[i],"reward "+x[i]);}'
family('digger','RewardOnly',reward,rewardwrap,[('== -1','== -2'),('<= -3','< -3'),(' || ',' && '),('<= -3','<= -2')],'Rewards have cost -1 or cost at most -3; cost -2 and nonnegative costs are not reward-only.',reward_tests)
assert len(rows)==40,len(rows)
H.mkdir(parents=True,exist_ok=True);out=H/'cases.json'
if out.exists():raise SystemExit('refusing to overwrite frozen training cases')
out.write_text(json.dumps(rows,indent=2,ensure_ascii=False),encoding='utf8')
P=H/'project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False)
for x in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round35/project'/x,P/x)
old=(R/'experiments/round35/project/Assets/Editor/Round22Checks.cs').read_text(encoding='utf8')
pre=old.split('switch(id){',1)[0]+'switch(id){';post='}Debug.Log("R22_PASS '+old.split('}Debug.Log("R22_PASS ',1)[1]
(P/'Assets/Editor/Round22Checks.cs').write_text(pre+'\n'.join('case '+json.dumps(x['id'])+': {'+x['test']+'break;}' for x in rows)+post,encoding='utf8')
print('prepared',len(rows),'variants from',len(set(x['family'] for x in rows)),'families')
