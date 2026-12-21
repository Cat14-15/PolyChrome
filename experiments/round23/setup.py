"""Freeze round23 fixtures without changing prior experiments."""
import json,pathlib,shutil
H=pathlib.Path(__file__).resolve().parent;R=H.parents[1]

def main():
 if (H/'cases.json').exists():raise SystemExit('Refusing to overwrite fixtures')
 cases=json.loads((R/'experiments/round22/cases.json').read_text(encoding='utf8'))
 for c in cases:c['group']='reused_'+c['group'];c['origin']='round22 development data'
 c=next(c for c in cases if c['id']=='pair_event');c['request']+=' A null constructor source must be safely ignored.'
 next(c for c in cases if c['id']=='cooldown')['test']+='var y=Activator.CreateInstance(t);Check((bool)m.Invoke(y,new object[]{0f}),"independent instance first call");'
 next(c for c in cases if c['id']=='vector')['test']+='v=(Vector3)m.Invoke(null,new object[]{Vector3.right,2f,-1f});Check(v==Vector3.zero,"negative delta");'
 def add(id,req,initial,gold,test):cases.append(dict(id=id,group='new_three',origin='new authored evaluation',request=req,initial=initial,reference=gold,test=test))
 add('shipment','Fix all three files preserving APIs. StockBin constructor clamps Available to zero minimum. Take(int amount) rejects nonpositive or excessive amounts without mutation; otherwise subtracts and returns true. OrderService.TryFill returns false for null bin, otherwise delegates to Take. ReceiptCounter.Record increments Completed once only when TryFill succeeds; null service is ignored.',
 {'StockBin.cs':'public class StockBin {public int Available {get;private set;} public StockBin(int count){Available=count;} public bool Take(int amount){Available-=amount;return true;}}',
  'OrderService.cs':'public class OrderService {public bool TryFill(StockBin bin,int amount){return bin.Remove(amount);}}',
  'ReceiptCounter.cs':'public class ReceiptCounter {public int Completed {get;private set;} public void Record(OrderService service,StockBin bin,int amount){service.TryFill(bin,amount);Completed++;}}'},
 {'StockBin.cs':'public class StockBin {public int Available {get;private set;} public StockBin(int count){Available=System.Math.Max(0,count);} public bool Take(int amount){if(amount<=0||amount>Available)return false;Available-=amount;return true;}}',
  'OrderService.cs':'public class OrderService {public bool TryFill(StockBin bin,int amount){return bin!=null&&bin.Take(amount);}}',
  'ReceiptCounter.cs':'public class ReceiptCounter {public int Completed {get;private set;} public void Record(OrderService service,StockBin bin,int amount){if(service!=null&&service.TryFill(bin,amount))Completed++;}}'},
 'var b=Find("StockBin");var s=Find("OrderService");var r=Find("ReceiptCounter");var bin=Activator.CreateInstance(b,new object[]{3});var service=Activator.CreateInstance(s);var receipt=Activator.CreateInstance(r);var record=r.GetMethod("Record");record.Invoke(receipt,new object[]{null,bin,1});record.Invoke(receipt,new object[]{service,null,1});record.Invoke(receipt,new object[]{service,bin,0});record.Invoke(receipt,new object[]{service,bin,4});Check((int)b.GetProperty("Available").GetValue(bin)==3,"rejected orders preserve stock");record.Invoke(receipt,new object[]{service,bin,2});Check((int)b.GetProperty("Available").GetValue(bin)==1&&(int)r.GetProperty("Completed").GetValue(receipt)==1,"successful shipment");var z=Activator.CreateInstance(b,new object[]{-1});Check((int)b.GetProperty("Available").GetValue(z)==0,"negative stock");')
 add('combat','Fix all three files preserving APIs. DamageRule.Amount clamps constructor amount to zero minimum. ShieldHealth starts at maximum clamped to zero minimum. Apply ignores nonpositive damage and clamps Current at zero. CombatBridge.Hit safely ignores null target or rule; otherwise applies rule.Amount to target.',
 {'DamageRule.cs':'public class DamageRule {public int Amount {get;private set;} public DamageRule(int amount){Amount=amount;}}',
  'ShieldHealth.cs':'public class ShieldHealth {public int Current {get;private set;} public ShieldHealth(int maximum){Current=maximum;} public void Apply(int damage){Current-=damage;}}',
  'CombatBridge.cs':'public static class CombatBridge {public static void Hit(ShieldHealth target,DamageRule rule){target.Apply(rule.Damage);}}'},
 {'DamageRule.cs':'public class DamageRule {public int Amount {get;private set;} public DamageRule(int amount){Amount=System.Math.Max(0,amount);}}',
  'ShieldHealth.cs':'public class ShieldHealth {public int Current {get;private set;} public ShieldHealth(int maximum){Current=System.Math.Max(0,maximum);} public void Apply(int damage){if(damage>0)Current=System.Math.Max(0,Current-damage);}}',
  'CombatBridge.cs':'public static class CombatBridge {public static void Hit(ShieldHealth target,DamageRule rule){if(target!=null&&rule!=null)target.Apply(rule.Amount);}}'},
 'var h=Find("ShieldHealth");var d=Find("DamageRule");var hit=Find("CombatBridge").GetMethod("Hit");var x=Activator.CreateInstance(h,new object[]{5});var rule=Activator.CreateInstance(d,new object[]{3});hit.Invoke(null,new object[]{null,rule});hit.Invoke(null,new object[]{x,null});hit.Invoke(null,new[]{x,rule});Check((int)h.GetProperty("Current").GetValue(x)==2,"damage");hit.Invoke(null,new[]{x,rule});Check((int)h.GetProperty("Current").GetValue(x)==0,"clamp health");var neg=Activator.CreateInstance(d,new object[]{-3});Check((int)d.GetProperty("Amount").GetValue(neg)==0,"clamp rule");x=Activator.CreateInstance(h,new object[]{-3});Check((int)h.GetProperty("Current").GetValue(x)==0,"initial clamp");h.GetMethod("Apply").Invoke(x,new object[]{-4});Check((int)h.GetProperty("Current").GetValue(x)==0,"ignore negative");')
 add('pricing','Fix all three files preserving APIs. PriceRule.Percent clamps to [0,100]. PriceCalculator.Compute returns nonnegative unitPrice multiplied by nonnegative quantity and (1-Percent/100f); null rule means zero discount. PriceReceipt constructor stores the computed value in Total, with no public setter.',
 {'PriceRule.cs':'public class PriceRule {public float Percent {get;private set;} public PriceRule(float percent){Percent=percent;}}',
  'PriceCalculator.cs':'public static class PriceCalculator {public static float Compute(float unitPrice,int quantity,PriceRule rule){return unitPrice*quantity*(1-rule.Discount);}}',
  'PriceReceipt.cs':'public class PriceReceipt {public float Total {get;private set;} public PriceReceipt(float price,int count,PriceRule rule){Total=price;}}'},
 {'PriceRule.cs':'public class PriceRule {public float Percent {get;private set;} public PriceRule(float percent){Percent=UnityEngine.Mathf.Clamp(percent,0f,100f);}}',
  'PriceCalculator.cs':'public static class PriceCalculator {public static float Compute(float unitPrice,int quantity,PriceRule rule){return UnityEngine.Mathf.Max(0f,unitPrice)*System.Math.Max(0,quantity)*(1f-(rule==null?0f:rule.Percent)/100f);}}',
  'PriceReceipt.cs':'public class PriceReceipt {public float Total {get;private set;} public PriceReceipt(float price,int count,PriceRule rule){Total=PriceCalculator.Compute(price,count,rule);}}'},
 'var r=Find("PriceRule");var p=Find("PriceReceipt");var compute=Find("PriceCalculator").GetMethod("Compute");var rule=Activator.CreateInstance(r,new object[]{25f});var receipt=Activator.CreateInstance(p,new object[]{10f,2,rule});Check(p.GetProperty("Total").GetSetMethod()==null&&Mathf.Approximately((float)p.GetProperty("Total").GetValue(receipt),15f),"receipt calculation");Check((float)compute.Invoke(null,new object[]{-2f,3,null})==0f,"negative price");Check((float)compute.Invoke(null,new object[]{2f,-3,null})==0f,"negative quantity");Check((float)compute.Invoke(null,new object[]{2f,3,null})==6f,"null discount");rule=Activator.CreateInstance(r,new object[]{200f});Check((float)compute.Invoke(null,new object[]{2f,3,rule})==0f,"maximum discount");rule=Activator.CreateInstance(r,new object[]{-2f});Check((float)r.GetProperty("Percent").GetValue(rule)==0f,"minimum discount");')
 add('forward','Fix all three files preserving APIs. ValueSource.Send raises Raised with the given integer once if subscribed. ValueSink.Accept adds only positive values to Total. ValueForwarder constructor subscribes its private OnValue handler to a non-null source and forwards values to a non-null sink; null source or sink is allowed and safely ignored.',
 {'ValueSource.cs':'using System;public class ValueSource {public event Action<int> Raised;public void Send(int value){}}',
  'ValueSink.cs':'public class ValueSink {public int Total {get;private set;} public void Accept(int value){Total+=value;}}',
  'ValueForwarder.cs':'public class ValueForwarder {private ValueSink sink;public ValueForwarder(ValueSource source,ValueSink sink){this.sink=sink;source.OnRaised+=OnValue;} private void OnValue(int value){sink.Add(value);}}'},
 {'ValueSource.cs':'using System;public class ValueSource {public event Action<int> Raised;public void Send(int value){Raised?.Invoke(value);}}',
  'ValueSink.cs':'public class ValueSink {public int Total {get;private set;} public void Accept(int value){if(value>0)Total+=value;}}',
  'ValueForwarder.cs':'public class ValueForwarder {private ValueSink sink;public ValueForwarder(ValueSource source,ValueSink sink){this.sink=sink;if(source!=null)source.Raised+=OnValue;} private void OnValue(int value){if(sink!=null)sink.Accept(value);}}'},
 'var s=Find("ValueSource");var t=Find("ValueSink");var f=Find("ValueForwarder");var source=Activator.CreateInstance(s);var sink=Activator.CreateInstance(t);var send=s.GetMethod("Send");send.Invoke(source,new object[]{1});Activator.CreateInstance(f,new object[]{null,sink});Activator.CreateInstance(f,new object[]{source,null});Activator.CreateInstance(f,new[]{source,sink});send.Invoke(source,new object[]{3});send.Invoke(source,new object[]{-4});send.Invoke(source,new object[]{2});Check((int)t.GetProperty("Total").GetValue(sink)==5,"forward positive values once");')
 ko={
 'health':'HealthPool을 고쳐라. 생성자는 최대 체력을 최소 1로 보정하고 Current를 그 값으로 시작시킨다. Damage는 0 이하의 피해를 무시하고 Current가 0 아래로 내려가지 않게 한다. 기존 공개 API를 유지하라.',
 'approach':'ScalarApproach.Step(current,target,maxDelta)을 고쳐라. target 쪽으로 최대 maxDelta만큼 이동하되 target을 넘지 않아야 한다. maxDelta가 0 이하면 current를 그대로 반환한다. 메서드 시그니처를 유지하라.',
 'pair_state':'FlagStore.Set은 인자를 Enabled에 저장하도록 고쳐라. FlagView.Read는 store가 null이면 false, 아니면 현재 Enabled 상태를 반환한다. 기존 공개 API를 유지하라.',
 'event':'공개 클래스 이름, 생성자와 메서드 시그니처를 유지하며 고쳐라. EventEmitter.Fire는 Fired 이벤트를 발생시킨다. EventObserver.Connect는 전달받은 emitter를 정확히 한 번 구독하고, 이전 emitter에서 새 emitter로 연결을 전환하며, null을 전달하면 연결을 해제한다. Disconnect는 반복 호출해도 안전하다. Count는 연결된 동안 이벤트당 정확히 한 번만 증가한다.'}
 for c in cases:
  if c['id'] in ko:c['request_ko']=ko[c['id']]
  folder=H/'tasks'/c['id']/'Assets/Scripts';folder.mkdir(parents=True)
  for name,src in c['initial'].items():(folder/name).write_text(src,encoding='utf8')
 (H/'cases.json').write_text(json.dumps(cases,indent=2,ensure_ascii=False),encoding='utf8')
 project=H/'project'
 for name in ['Packages','ProjectSettings']:shutil.copytree(R/'experiments/round22/project'/name,project/name)
 (project/'Assets/Editor').mkdir(parents=True)
 tests='\n'.join('case '+json.dumps(c['id'])+': {'+c['test']+'break;}' for c in cases)
 old=(R/'experiments/round22/project/Assets/Editor/Round22Checks.cs').read_text(encoding='utf8')
 prefix=old.split('switch(id){',1)[0]+'switch(id){'
 suffix='}Debug.Log("R22_PASS '+old.split('}Debug.Log("R22_PASS ',1)[1]
 (project/'Assets/Editor/Round22Checks.cs').write_text(prefix+tests+suffix,encoding='utf8')
 print('Frozen',len(cases),'cases, including 4 new three-file tasks and 4 paired language cases')

if __name__=='__main__':main()
