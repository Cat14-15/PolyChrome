const test=require('node:test'),assert=require('node:assert/strict')
const {desktop}=require('../../app/screenAgent')
async function scenario(action,options={}){
 const signal=new AbortController()
 let actions=0,reads=0,plans=0
 const result=await desktop({question:'Alpha',signal:signal.signal,status:()=>{},
  approve:async title=>!(options.deny&&title==='PC 조작 확인'),
  model:async data=>plans++===0?{index:0}:actions?{action:'done',summary:'OK'}:{index:0,action,text:options.text||'Alpha',expect:'Done'},
  read:async req=>{
   if(!req.window)return [{app:options.browser?'chrome':'Fixture',title:'Test',id:'w'}]
   if(req.action){actions++;if(options.abort)signal.abort();return {ok:true}}
   reads++
   const changed=actions>0&&reads>(options.delay||0)
   const state={matches:changed,scroll:changed?options.scroll:50,toggle:changed?'On':'Off',selected:changed}
   const row={id:options.stale&&changed?'stale':'id',role:'Edit',name:'Field',ops:[action],state}
   return (options.present||changed)?[row,{name:'Done'}]:[row]
  }})
 return {actions,reads,ok:result.text.includes('OK')}
}
test('deny before input',async()=>assert.equal((await scenario('type',{deny:true})).actions,0))
test('no invented text',async()=>assert.equal((await scenario('type',{text:'Other'})).actions,0))
test('no click when result already present',async()=>assert.equal((await scenario('click',{present:true})).actions,0))
test('no browser action outside document',async()=>assert.equal((await scenario('type',{browser:true})).actions,0))
test('delayed result, no second action',async()=>assert.deepEqual(await scenario('click',{delay:2}),{actions:1,reads:3,ok:true}))
test('changed ID cannot confirm input',async()=>assert.deepEqual(await scenario('type',{stale:true}),{actions:1,reads:4,ok:false}))
test('scroll must move in requested direction',async()=>assert.equal((await scenario('down',{scroll:20})).ok,false))
test('scroll up',async()=>assert.equal((await scenario('up',{scroll:20})).ok,true))
test('selection',async()=>assert.equal((await scenario('select')).ok,true))
test('abort during execution',async()=>assert.rejects(scenario('click',{abort:true}),{name:'AbortError'}))
