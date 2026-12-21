import hashlib, json, pathlib, shutil

H = pathlib.Path(__file__).resolve().parent
ROOT = H.parents[1]
dal = ROOT / 'experiments/round34/project/Assets/DalmaruIntro/Scripts'
farm = pathlib.Path('C:/Users/user/Desktop/Data/Unity/Project/TinyHarvest/Assets/TinyHarvest/Scripts/FarmEconomy.cs')

def task(id, project, source, original, broken, request, wrapper, test):
    text = source.read_text(encoding='utf-8-sig')
    assert text.count(original) == 1, id
    return dict(id=id, project=project, source=str(source), source_sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                initial=wrapper.replace('METHOD', broken), reference=wrapper.replace('METHOD', original),
                original_method=original, broken_method=broken, request=request, test=test)

cases = [
 task('flush','Dalmaru',dal/'HangulComposer.cs',
 'public string Flush() { var s = Composing; l = -1; v = -1; t = 0; return s; }',
 'public string Flush() { var s = Composing; l = -1; v = -1; t = 0; return Composing; }',
 'Flush should return the current composition and reset all composition state. An empty state returns an empty string.',
 'public sealed class HangulComposer { int l=0,v=0,t=1; public string Composing {get {return l<0 && v<0 && t==0 ? "" : "active";}} METHOD }',
 'var x=Activator.CreateInstance(Find("HangulComposer"));var m=x.GetType().GetMethod("Flush");Check((string)m.Invoke(x,null)=="active","returns prior composition");Check((string)m.Invoke(x,null)=="","cleared state");'),
 task('pair','Dalmaru',dal/'HangulComposer.cs',
 "static char Pair(string[] table, char first, char second)\n    {\n        foreach (var p in table) if (p[1] == first && p[2] == second) return p[0];\n        return '\\0';\n    }",
 "static char Pair(string[] table, char first, char second) { foreach (var p in table) if (p[1] == second && p[2] == first) return p[0]; return '\\0'; }",
 'Pair looks up a compound in a table whose entries contain compound, first, second; return the compound only when first and second match in that order, or the null character when no entry matches.',
 'public static class PairTool { METHOD public static char Run(string[] t,char a,char b){return Pair(t,a,b);} }',
 'var m=Find("PairTool").GetMethod("Run");var t=new[]{"Xab","Yba"};Check((char)m.Invoke(null,new object[]{t,\'a\',\'b\'})==\'X\',"ordered");Check((char)m.Invoke(null,new object[]{t,\'b\',\'a\'})==\'Y\',"reverse");Check((char)m.Invoke(null,new object[]{t,\'z\',\'z\'})==\'\\0\',"missing");'),
 task('split','Dalmaru',dal/'HangulComposer.cs',
 'static string Split(string[] table, char compound)\n    {\n        foreach (var p in table) if (p[0] == compound) return p;\n        return null;\n    }',
 'static string Split(string[] table, char compound) { foreach (var p in table) if (p[1] == compound) return p; return null; }',
 'Split finds the table entry whose first character is the requested compound and returns the entire entry, or null if absent.',
 'public static class SplitTool { METHOD public static string Run(string[] t,char c){return Split(t,c);} }',
 'var m=Find("SplitTool").GetMethod("Run");var t=new[]{"Xab","Yba"};Check((string)m.Invoke(null,new object[]{t,\'X\'})=="Xab","match");Check(m.Invoke(null,new object[]{t,\'a\'})==null,"no match");'),
 task('mood_next','Dalmaru',dal/'GameSettings.cs',
 'public static int NextInMood(int mood, int from, int dir)\n    {\n        int n = BgmIds.Length, i = from;\n        for (int k = 0; k < n; k++) { i = (i + dir + n) % n; if (BgmMood[i] == mood) return i; }\n        return from;\n    }',
 'public static int NextInMood(int mood, int from, int dir) { int n=BgmIds.Length,i=from; for(int k=0;k<n;k++){i=(i+1+n)%n;if(BgmMood[i]==mood)return i;}return from; }',
 'NextInMood returns the next track in the requested mood, starting after from and wrapping; dir is either +1 or -1 and determines direction. If no track matches, return from.',
 'public static class MoodTool {static readonly string[] BgmIds={"a","b","c","d"};static readonly int[] BgmMood={1,0,1,0}; METHOD }',
 'var m=Find("MoodTool").GetMethod("NextInMood");Check((int)m.Invoke(null,new object[]{1,0,1})==2,"forward");Check((int)m.Invoke(null,new object[]{0,0,-1})==3,"back wrap");Check((int)m.Invoke(null,new object[]{5,2,-1})==2,"missing");'),
 task('mood_first','Dalmaru',dal/'GameSettings.cs',
 'public static int FirstInMood(int mood) { for (int i = 0; i < BgmMood.Length; i++) if (BgmMood[i] == mood) return i; return 0; }',
 'public static int FirstInMood(int mood) { for (int i=BgmMood.Length-1;i>=0;i--) if(BgmMood[i]==mood)return i; return 0; }',
 'FirstInMood returns the lowest index with the requested mood, or zero if there is no match.',
 'public static class FirstMoodTool {static readonly int[] BgmMood={1,0,1,0}; METHOD }',
 'var m=Find("FirstMoodTool").GetMethod("FirstInMood");Check((int)m.Invoke(null,new object[]{1})==0,"first");Check((int)m.Invoke(null,new object[]{0})==1,"second");Check((int)m.Invoke(null,new object[]{9})==0,"missing");'),
 task('bits','TinyHarvest',farm,
 'int Bits(long m) { int n = 0; while (m != 0) { n += (int)(m & 1); m >>= 1; } return n; }',
 'int Bits(long m) { int n=0; while(m!=0){ n++; m >>= 1; } return n; }',
 'Bits counts the number of set bits in a nonnegative long, including zero, and is used for achievement multipliers.',
 'public class BitsTool { METHOD public int Run(long x){return Bits(x);} }',
 'var x=Activator.CreateInstance(Find("BitsTool"));var m=x.GetType().GetMethod("Run");Check((int)m.Invoke(x,new object[]{0L})==0,"zero");Check((int)m.Invoke(x,new object[]{8L})==1,"single");Check((int)m.Invoke(x,new object[]{11L})==3,"mixed");Check((int)m.Invoke(x,new object[]{long.MaxValue})==63,"wide");')]

if (H/'cases.json').exists(): raise SystemExit('cases already frozen')
(H/'cases.json').write_text(json.dumps(cases,indent=2,ensure_ascii=False),encoding='utf8')
P=H/'project';(P/'Assets/Editor').mkdir(parents=True)
for name in ('Packages','ProjectSettings'): shutil.copytree(ROOT/'experiments/round29/project'/name,P/name)
old=(ROOT/'experiments/round29/project/Assets/Editor/Round22Checks.cs').read_text(encoding='utf8')
pre=old.split('switch(id){',1)[0]+'switch(id){';post='}Debug.Log("R22_PASS '+old.split('}Debug.Log("R22_PASS ',1)[1]
tests='\n'.join('case '+json.dumps(x['id'])+': {'+x['test']+'break;}' for x in cases)
(P/'Assets/Editor/Round22Checks.cs').write_text(pre+tests+post,encoding='utf8')
print('prepared',len(cases),'cases')
