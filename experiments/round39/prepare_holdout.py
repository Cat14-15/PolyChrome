"""Freeze separate-project method-repair cases; no user project is modified."""
import hashlib,json,pathlib,shutil
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]
games=pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project')
sources={'angler':games/'TinyAngler/Assets/TinyAngler/Scripts/Data.cs','kitchen':games/'TinyKitchen/Assets/TinyKitchen/Scripts/Data.cs'}
raw={k:p.read_text(encoding='utf-8-sig') for k,p in sources.items()}

def method(project, signature):
 text=raw[project];start=text.index(signature);begin=text.index('{',start);semi=text.find(';',start,begin)
 if semi!=-1:return text[start:semi+1]
 depth=0
 for i in range(begin,len(text)):
  if text[i]=='{':depth+=1
  elif text[i]=='}':
   depth-=1
   if depth==0:return text[start:i+1]
 raise ValueError('unclosed method')

def expression(project, signature):
 text=raw[project];start=text.index(signature);end=text.index(';',start);return text[start:end+1]

rows=[]
def family(project,name,source,wrapper,mutations,requirement,test):
 original=source
 for n,(before,after) in enumerate(mutations):
  if original.count(before)!=1:raise ValueError(f'{name}/{n} mutation not unique: {before}')
  modified=original.replace(before,after,1)
  filename='GameSnippet.cs';ref=wrapper.replace('METHOD',original);initial=wrapper.replace('METHOD',modified)
  rows.append({'id':f'{project}_{name}_{n+1:02d}','family':f'{project}_{name}','source_project':project,
   'source_file':str(sources[project]),'source_sha256':hashlib.sha256(sources[project].read_bytes()).hexdigest(),
   'request':requirement,'initial':{filename:initial},'reference':{filename:ref},'allowed':[filename+'|Defs.'+name],
   'test':test,'mutation':{'from':before,'to':after}})

fields=['line','hook','reel','sink','lure','market']
support='public class SaveData { public int line,hook,reel,sink,lure,market; } public static class Defs { METHOD }'
level=method('angler','public static int Level(')
level_tests='var st=Find("SaveData");var names=new[]{"line","hook","reel","sink","lure","market"};var x=Activator.CreateInstance(st);for(int i=0;i<6;i++)st.GetField(names[i]).SetValue(x,i+11);var m=Find("Defs").GetMethod("Level");for(int i=0;i<6;i++)Check((int)m.Invoke(null,new object[]{x,i})==i+11,"level "+i);Check((int)m.Invoke(null,new object[]{x,-1})==16,"default");'
level_mut=[(f'return s.{name};',f'return s.{fields[(i+1)%6]};') for i,name in enumerate(fields)]
family('angler','Level',level,support,level_mut,'Return the upgrade value for index 0 line, 1 hook, 2 reel, 3 sink, 4 lure; all other indices use market. Preserve all other behavior.',level_tests)
add=method('angler','public static void AddLevel(')
add_tests='var st=Find("SaveData");var names=new[]{"line","hook","reel","sink","lure","market"};var m=Find("Defs").GetMethod("AddLevel");for(int i=0;i<6;i++){var x=Activator.CreateInstance(st);m.Invoke(null,new object[]{x,i});for(int j=0;j<6;j++)Check((int)st.GetField(names[j]).GetValue(x)==(i==j?1:0),"add "+i+"/"+j);}'
add_mut=[(f's.{name}++;',f's.{fields[(i+1)%6]}++;') for i,name in enumerate(fields)]
family('angler','AddLevel',add,support,add_mut,'Increase exactly one upgrade: index 0 line, 1 hook, 2 reel, 3 sink, 4 lure, otherwise market. Preserve all other fields.',add_tests)
reset=method('angler','public static void ResetLevels(')
reset_tests='var st=Find("SaveData");var names=new[]{"line","hook","reel","sink","lure","market"};var x=Activator.CreateInstance(st);foreach(var n in names)st.GetField(n).SetValue(x,7);Find("Defs").GetMethod("ResetLevels").Invoke(null,new object[]{x});foreach(var n in names)Check((int)st.GetField(n).GetValue(x)==0,"reset "+n);'
family('angler','ResetLevels',reset,support,[(f's.{name} = ','') for name in fields],'Reset line, hook, reel, sink, lure and market to zero.',reset_tests)

bitwrap='public class SaveData { public long owned; } public static class Defs { METHOD }'
hat=expression('kitchen','public static int HatBit(')
hat_tests='var m=Find("Defs").GetMethod("HatBit");int[] x={0,9,10,11,12,14};int[] y={0,9,10,21,22,24};for(int i=0;i<x.Length;i++)Check((int)m.Invoke(null,new object[]{x[i]})==y[i],"hat "+x[i]);'
family('kitchen','HatBit',hat,bitwrap,[('i < 11','i <= 11'),('i < 11','i < 10'),('21 +','20 +'),('i - 11','i - 10')],'Hat indices 0 through 10 map to bits 0 through 10; indices 11 through 14 map to bits 21 through 24.',hat_tests)
apron=expression('kitchen','public static int ApronBit(')
apron_tests='var m=Find("Defs").GetMethod("ApronBit");int[] x={0,8,9,10,11,13};int[] y={11,19,20,25,26,28};for(int i=0;i<x.Length;i++)Check((int)m.Invoke(null,new object[]{x[i]})==y[i],"apron "+x[i]);'
family('kitchen','ApronBit',apron,bitwrap,[('i < 10','i <= 10'),('i < 10','i < 9'),('11 + i','10 + i'),('25 +','24 +')],'Apron indices 0 through 9 map to bits 11 through 20; indices 10 through 13 map to bits 25 through 28.',apron_tests)
owns=expression('kitchen','public static bool Owns(')
owns_tests='var t=Find("SaveData");var x=Activator.CreateInstance(t);t.GetField("owned").SetValue(x, (1L<<35)|2L);var m=Find("Defs").GetMethod("Owns");Check((bool)m.Invoke(null,new object[]{x,35}),"large bit");Check((bool)m.Invoke(null,new object[]{x,1}),"set bit");Check(!(bool)m.Invoke(null,new object[]{x,3}),"unset bit");'
family('kitchen','Owns',owns,bitwrap,[('!= 0','== 0'),(' & ',' | '),('1L <<','1 <<'),(' << ',' >> ')],'Return whether the requested bit is set in the 64-bit owned mask; handle bit indices above 31.',owns_tests)
station=method('kitchen','public static Kind StationFor(')
stationwrap='public enum StepKind { Chop, Pan, Fry, Bake, Boil } public enum Kind { Counter, Crate, Board, Stove, Plates, Serve, Trash, Fryer, Oven, Belt, Pot } public static class Defs { METHOD }'
station_tests='var s=Find("StepKind");var m=Find("Defs").GetMethod("StationFor");int[] expect={2,3,7,8,10};for(int i=0;i<5;i++)Check(Convert.ToInt32(m.Invoke(null,new object[]{Enum.ToObject(s,i)}))==expect[i],"station "+i);'
family('kitchen','StationFor',station,stationwrap,[(f'return Kind.{a};',f'return Kind.{b};') for a,b in [('Board','Stove'),('Stove','Fryer'),('Fryer','Pot'),('Pot','Oven')]],'Map Chop to Board, Pan to Stove, Fry to Fryer, Boil to Pot and other steps to Oven.',station_tests)
crate=method('kitchen','public static char CrateChar(')
cratewrap='public enum Ing { Bun, Patty, Tomato, Pepper, Cheese, Egg, Potato, Sausage, Rice, Fish, Dough, Soda, Batter, Cream, Coffee, Carrot, Cabbage, Corn, Broccoli } public static class Defs { METHOD }'
crate_tests='var t=Find("Ing");var m=Find("Defs").GetMethod("CrateChar");char[] expected={\'b\',\'m\',\'t\',\'p\',\'c\',\'e\',\'o\',\'s\',\'r\',\'h\',\'d\',\'k\',\'w\',\'q\',\'f\',\'a\',\'g\',\'n\',\'j\'};for(int i=0;i<expected.Length;i++)Check((char)m.Invoke(null,new object[]{Enum.ToObject(t,i)})==expected[i],"crate "+i);'
crate_req='Keep the ingredient crate mapping: Bun b, Patty m, Tomato t, Pepper p, Cheese c, Egg e, Potato o, Sausage s, Rice r, Fish h, Dough d, Batter w, Cream q, Coffee f, Carrot a, Cabbage g, Corn n, Broccoli j, default k.'
family('kitchen','CrateChar',crate,cratewrap,[(f"return '{a}';",f"return '{b}';") for a,b in [('b','m'),('m','t'),('t','p'),('p','c'),('c','e'),('e','b')]],crate_req,crate_tests)

assert len(rows)==40,len(rows)
out=H/'holdout_cases.json'
if out.exists():raise SystemExit('refusing to overwrite frozen holdout')
out.write_text(json.dumps(rows,indent=2,ensure_ascii=False),encoding='utf8')
P=H/'project';(P/'Assets/Editor').mkdir(parents=True,exist_ok=False)
for x in ('Packages','ProjectSettings'):shutil.copytree(R/'experiments/round35/project'/x,P/x)
old=(R/'experiments/round35/project/Assets/Editor/Round22Checks.cs').read_text(encoding='utf8')
pre=old.split('switch(id){',1)[0]+'switch(id){';post='}Debug.Log("R22_PASS '+old.split('}Debug.Log("R22_PASS ',1)[1]
tests='\n'.join('case '+json.dumps(x['id'])+': {'+x['test']+'break;}' for x in rows)
(P/'Assets/Editor/Round22Checks.cs').write_text(pre+tests+post,encoding='utf8')
print('frozen',len(rows),'variants in',len(set(x['family'] for x in rows)),'families from',sorted(set(x['source_project'] for x in rows)))
