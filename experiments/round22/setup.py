"""Create only round22 fixtures; never run the old setup scripts."""
import ast
import hashlib
import json
import pathlib
import re
import shutil

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def materialize(cases):
    for c in cases:
        folder=HERE/'tasks'/c['id']/'Assets/Scripts'
        folder.mkdir(parents=True,exist_ok=True)
        for name,src in c['initial'].items():
            path=folder/name
            if not path.exists():path.write_text(src,encoding='utf8')
            elif path.read_text(encoding='utf8')!=src:raise ValueError('Task input already differs: '+str(path))


def main():
    if (HERE / 'cases.json').exists():
        raise SystemExit('Already initialized; refusing to overwrite experiment fixtures')
    cases = []
    # Read the literal fixture table without executing round21 setup.
    tree = ast.parse((ROOT/'experiments/round21/setup.py').read_text(encoding='utf8'))
    old = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
               and any(isinstance(t, ast.Name) and t.id == 'cases' for t in n.targets))
    for ident, cls, req, initial, reference, test in old:
        cases.append(dict(id=ident, group='old_single', request=req,
                          initial={cls+'.cs': initial}, reference={cls+'.cs': reference}, test=test))

    def add(ident, cls, req, initial, reference, test):
        cases.append(dict(id=ident, group='new_single', request=req,
                          initial={cls+'.cs': initial}, reference={cls+'.cs': reference}, test=test))

    add('spend', 'EnergyWallet', 'Fix EnergyWallet: initial Balance is at least zero. TrySpend rejects negative amounts and amounts above Balance without mutation; otherwise subtracts amount and returns true. Keep public API.',
        'public class EnergyWallet { public int Balance {get;private set;} public EnergyWallet(int value){Balance=value;} public bool TrySpend(int amount){Balance-=amount;return true;} }',
        'public class EnergyWallet { public int Balance {get;private set;} public EnergyWallet(int value){Balance=System.Math.Max(0,value);} public bool TrySpend(int amount){if(amount<0||amount>Balance)return false;Balance-=amount;return true;} }',
        'var t=Find("EnergyWallet");var x=Activator.CreateInstance(t,new object[]{5});var p=t.GetProperty("Balance");var m=t.GetMethod("TrySpend");Check(p.GetSetMethod()==null,"private setter");Check(!(bool)m.Invoke(x,new object[]{-2})&&(int)p.GetValue(x)==5,"negative amount");Check(!(bool)m.Invoke(x,new object[]{6})&&(int)p.GetValue(x)==5,"insufficient");Check((bool)m.Invoke(x,new object[]{5})&&(int)p.GetValue(x)==0,"exact spend");x=Activator.CreateInstance(t,new object[]{-2});Check((int)p.GetValue(x)==0,"initial clamp");')
    add('wrap', 'RingIndex', 'Fix RingIndex.Wrap(int index,int count): count <= 0 returns -1; otherwise return an index in [0,count) wrapping positive and negative indices. Preserve signature.',
        'public static class RingIndex {public static int Wrap(int index,int count){return index%count;}}',
        'public static class RingIndex {public static int Wrap(int index,int count){if(count<=0)return -1;int r=index%count;return r<0?r+count:r;}}',
        'var m=Find("RingIndex").GetMethod("Wrap");foreach(var pair in new[]{new[]{-1,4,3},new[]{8,4,0},new[]{-8,4,0},new[]{2,0,-1},new[]{2,-1,-1},new[]{int.MinValue,3,1}})Check((int)m.Invoke(null,new object[]{pair[0],pair[1]})==pair[2],"wrap "+pair[0]);')
    add('progress', 'ProgressRatio', 'Fix ProgressRatio.Value(current,total): total <= 0 returns 0; otherwise return floating point current/total clamped to [0,1]. Preserve signature.',
        'public static class ProgressRatio { public static float Value(int current,int total){return current/total;} }',
        'public static class ProgressRatio { public static float Value(int current,int total){if(total<=0)return 0f;return UnityEngine.Mathf.Clamp01((float)current/total);} }',
        'var m=Find("ProgressRatio").GetMethod("Value");Check(Mathf.Approximately((float)m.Invoke(null,new object[]{1,4}),0.25f),"fraction");Check((float)m.Invoke(null,new object[]{-2,4})==0f,"lower");Check((float)m.Invoke(null,new object[]{8,4})==1f,"upper");Check((float)m.Invoke(null,new object[]{2,0})==0f,"zero total");Check((float)m.Invoke(null,new object[]{2,-1})==0f,"negative total");')
    add('toggle', 'PauseSwitch', 'Fix PauseSwitch: starts unpaused; Toggle flips IsPaused on every call; Reset sets it false. Keep public API and no public setter.',
        'public class PauseSwitch {public bool IsPaused {get;private set;} public void Toggle(){IsPaused=true;} public void Reset(){} }',
        'public class PauseSwitch {public bool IsPaused {get;private set;} public void Toggle(){IsPaused=!IsPaused;} public void Reset(){IsPaused=false;} }',
        'var t=Find("PauseSwitch");var x=Activator.CreateInstance(t);var p=t.GetProperty("IsPaused");var m=t.GetMethod("Toggle");Check(p.GetSetMethod()==null&&!(bool)p.GetValue(x),"initial");m.Invoke(x,null);Check((bool)p.GetValue(x),"first toggle");m.Invoke(x,null);Check(!(bool)p.GetValue(x),"second toggle");m.Invoke(x,null);t.GetMethod("Reset").Invoke(x,null);Check(!(bool)p.GetValue(x),"reset");')
    add('approach', 'ScalarApproach', 'Fix ScalarApproach.Step(current,target,maxDelta): move toward target by at most maxDelta without overshooting. A nonpositive maxDelta leaves current unchanged. Preserve signature.',
        'public static class ScalarApproach {public static float Step(float current,float target,float maxDelta){return current+maxDelta;}}',
        'public static class ScalarApproach {public static float Step(float current,float target,float maxDelta){return maxDelta<=0?current:UnityEngine.Mathf.MoveTowards(current,target,maxDelta);}}',
        'var m=Find("ScalarApproach").GetMethod("Step");foreach(var p in new[]{new[]{0f,10f,2f,2f},new[]{10f,0f,2f,8f},new[]{0f,1f,3f,1f},new[]{2f,9f,-1f,2f},new[]{2f,9f,0f,2f},new[]{3f,3f,1f,3f}})Check(Mathf.Approximately((float)m.Invoke(null,new object[]{p[0],p[1],p[2]}),p[3]),"step");')
    add('average', 'SampleMean', 'Fix SampleMean.Mean(float[] values): null or empty returns zero, otherwise return the arithmetic mean. Preserve signature.',
        'public static class SampleMean { public static float Mean(float[] values){float sum=0;foreach(float v in values)sum+=v;return sum;} }',
        'public static class SampleMean { public static float Mean(float[] values){if(values==null||values.Length==0)return 0;float sum=0;foreach(float v in values)sum+=v;return sum/values.Length;} }',
        'var m=Find("SampleMean").GetMethod("Mean");Check((float)m.Invoke(null,new object[]{null})==0f,"null");Check((float)m.Invoke(null,new object[]{new float[0]})==0f,"empty");Check(Mathf.Approximately((float)m.Invoke(null,new object[]{new[]{2f,4f,9f}}),5f),"mean");Check((float)m.Invoke(null,new object[]{new[]{-3f}})==-3f,"single");')

    easy = [
        ('pair_call', 'Fix HitTarget.Apply: null dealer changes nothing; otherwise Total increases by dealer.GetDamage(). Preserve API.',
         {'HitDealer.cs':'public class HitDealer {public int GetDamage(){return 3;}}', 'HitTarget.cs':'public class HitTarget {public int Total {get;private set;} public void Apply(HitDealer dealer){Total+=dealer.Damage();}}'},
         {'HitDealer.cs':'public class HitDealer {public int GetDamage(){return 3;}}', 'HitTarget.cs':'public class HitTarget {public int Total {get;private set;} public void Apply(HitDealer dealer){if(dealer!=null)Total+=dealer.GetDamage();}}'},
         'var t=Find("HitTarget");var x=Activator.CreateInstance(t);var m=t.GetMethod("Apply");var p=t.GetProperty("Total");m.Invoke(x,new object[]{null});Check((int)p.GetValue(x)==0,"null");var d=Activator.CreateInstance(Find("HitDealer"));m.Invoke(x,new[]{d});m.Invoke(x,new[]{d});Check((int)p.GetValue(x)==6,"damage calls");'),
        ('pair_event', 'Fix PulseSource.Send to raise Pulse once if subscribed. PulseCounter constructor subscribes its private OnPulse method to the supplied non-null source. Count increases once per send. Preserve API.',
         {'PulseSource.cs':'using System; public class PulseSource {public event Action Pulse;public void Send(){}}', 'PulseCounter.cs':'public class PulseCounter {public int Count {get;private set;} public PulseCounter(PulseSource source){source.Pulsed+=OnPulse;} private void OnPulse(){Count++;}}'},
         {'PulseSource.cs':'using System; public class PulseSource {public event Action Pulse;public void Send(){Pulse?.Invoke();}}', 'PulseCounter.cs':'public class PulseCounter {public int Count {get;private set;} public PulseCounter(PulseSource source){if(source!=null)source.Pulse+=OnPulse;} private void OnPulse(){Count++;}}'},
         'var s=Find("PulseSource");var c=Find("PulseCounter");var source=Activator.CreateInstance(s);s.GetMethod("Send").Invoke(source,null);Activator.CreateInstance(c,new object[]{null});var counter=Activator.CreateInstance(c,new[]{source});s.GetMethod("Send").Invoke(source,null);s.GetMethod("Send").Invoke(source,null);Check((int)c.GetProperty("Count").GetValue(counter)==2,"pulse count");'),
        ('pair_state', 'Fix FlagStore.Set to store its argument in Enabled. FlagView.Read returns false for a null store and otherwise its current Enabled state. Preserve API.',
         {'FlagStore.cs':'public class FlagStore {public bool Enabled {get;private set;} public void Set(bool value){}}', 'FlagView.cs':'public static class FlagView {public static bool Read(FlagStore store){return store.IsEnabled;}}'},
         {'FlagStore.cs':'public class FlagStore {public bool Enabled {get;private set;} public void Set(bool value){Enabled=value;}}', 'FlagView.cs':'public static class FlagView {public static bool Read(FlagStore store){return store!=null&&store.Enabled;}}'},
         'var s=Find("FlagStore");var x=Activator.CreateInstance(s);var read=Find("FlagView").GetMethod("Read");Check(!(bool)read.Invoke(null,new object[]{null}),"null");Check(!(bool)read.Invoke(null,new[]{x}),"initial");s.GetMethod("Set").Invoke(x,new object[]{true});Check((bool)read.Invoke(null,new[]{x}),"enabled");s.GetMethod("Set").Invoke(x,new object[]{false});Check(!(bool)read.Invoke(null,new[]{x}),"disabled");'),
        ('pair_scale', 'Fix ScaleConfig constructor to clamp Factor to at least zero. ScaleReader.Evaluate returns zero for null config, otherwise value multiplied by config.Factor. Preserve API.',
         {'ScaleConfig.cs':'public class ScaleConfig {public float Factor {get;private set;} public ScaleConfig(float factor){Factor=factor;}}', 'ScaleReader.cs':'public static class ScaleReader {public static float Evaluate(ScaleConfig config,float value){return value*config.factor;}}'},
         {'ScaleConfig.cs':'public class ScaleConfig {public float Factor {get;private set;} public ScaleConfig(float factor){Factor=UnityEngine.Mathf.Max(0f,factor);}}', 'ScaleReader.cs':'public static class ScaleReader {public static float Evaluate(ScaleConfig config,float value){return config==null?0f:value*config.Factor;}}'},
         'var s=Find("ScaleConfig");var m=Find("ScaleReader").GetMethod("Evaluate");Check((float)m.Invoke(null,new object[]{null,3f})==0f,"null");var x=Activator.CreateInstance(s,new object[]{2f});Check((float)m.Invoke(null,new object[]{x,3f})==6f,"scale");x=Activator.CreateInstance(s,new object[]{-2f});Check((float)m.Invoke(null,new object[]{x,3f})==0f,"clamp");')]
    for ident, req, initial, reference, test in easy:
        cases.append(dict(id=ident, group='new_pair', request=req, initial=initial, reference=reference, test=test))

    old_checks=(ROOT/'unity_holdout14/Assets/Editor/Round14HoldoutChecks.cs').read_text(encoding='utf8')
    bodies=dict(re.findall(r'Test\("(\w+)", \(\) => \{(.*?)\n        \}\);', old_checks, re.S))
    audit=[]
    for line in (ROOT/'experiments/round14/holdout.jsonl').read_text(encoding='utf8').splitlines():
        c=json.loads(line); req, raw=c['prompt'].split('\nFiles:\n',1); initial=json.loads(raw)
        for name, src in initial.items():
            if '\n' not in src and r'\n' in src:
                audit.append({'case':c['id'],'file':name,'literal_newlines':src.count(r'\n'),
                              'original_sha256':hashlib.sha256(src.encode()).hexdigest()})
                initial[name]=src.replace(r'\n','\n')
        reference={name:(ROOT/'experiments/round14/reference'/name).read_text(encoding='utf8') for name in initial}
        cases.append(dict(id=c['id'],group='old_multi',request=req,initial=initial,reference=reference,test=bodies[c['id']],source=c['source']))

    HERE.mkdir(exist_ok=True)
    (HERE/'cases.json').write_text(json.dumps(cases,indent=2),encoding='utf8')
    materialize(cases)
    (HERE/'input_audit.json').write_text(json.dumps(audit,indent=2),encoding='utf8')
    project=HERE/'project'
    for name in ['Packages','ProjectSettings']:
        shutil.copytree(ROOT/'experiments/round21/project'/name,project/name)
    (project/'Assets/Editor').mkdir(parents=True)
    tests='\n'.join('case '+json.dumps(c['id'])+': {'+c['test']+' break;}' for c in cases)
    code='''using System;using System.IO;using System.Linq;using System.Reflection;using UnityEngine;using UnityEditor;
public static class Round22Checks {
 static Assembly current;
 static Type Find(string name){return current.GetType(name)??throw new Exception("Missing "+name);}
 static void Check(bool ok,string why){if(!ok)throw new Exception(why);}
 public static void Run(){int failures=0;string manifest=Environment.GetEnvironmentVariable("R22_MANIFEST");
 foreach(string line in File.ReadAllLines(manifest)){var parts=line.Split('|');string id=parts[0];try{
 current=Assembly.LoadFrom(parts[1]);switch(id){'''+tests+'''}Debug.Log("R22_PASS "+id);
 }catch(Exception e){failures++;Debug.LogError("R22_FAIL "+id+": "+e);}}
 Debug.Log("R22_DONE "+failures);EditorApplication.Exit(failures==0?0:1);}}
'''
    (project/'Assets/Editor/Round22Checks.cs').write_text(code,encoding='utf8')
    print(json.dumps({'cases':len(cases),'input_repairs':audit}))


if __name__=='__main__':
    main()
