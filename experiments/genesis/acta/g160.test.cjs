const assert=require('node:assert/strict'),test=require('node:test')
const model=require('./g152-replay.json'),baseline=require('./g154.cjs').create(model)
const {create}=require('./g157.cjs'),{arg}=require('./policy.cjs')
test('early exit and exact cache preserve selected class and threshold',()=>{
 const fast=create(model,{early:true,reuse:true})
 let seed=160
 const next=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0
 const words=Object.values(require('./g156.json')).flatMap(s=>s.split('|'))
 for(let i=0;i<1000;i++){
  const q=words[next()%words.length]+' '+words[next()%words.length]
  const p=baseline.infer(q),id=arg(p)
  assert.deepEqual(fast.decide(q),{id,confident:p[id]>=.8})
 }
 assert.ok(fast.stats.early>0)
})
test('no reuse across changes or reset',()=>{
 const cell=create(model,{reuse:true})
 cell.decide('click');cell.decide('click');cell.decide('do not click')
 cell.clear();cell.decide('click')
 assert.equal(cell.stats.hits,1)
})
test('preserve existing selection',()=>assert.deepEqual(baseline.plan('keep the selection as is'),[]))
