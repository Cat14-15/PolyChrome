const fs=require('node:fs'),assert=require('node:assert/strict')
for(const mode of ['base','new']){
 const rows=[1,2,3].map(i=>require('./g145-'+mode+i+'.json'))
 const all=[]
 for(const key of ['desktop','browser']){
  const times=rows.map(r=>{
   const a=r[key]
   assert.equal(a.pass,true)
   assert.deepEqual(a.actions,['type','toggle','click'])
   assert.ok(a.observations[1].match&&a.observations[2].checked&&a.observations[3].visible)
   return a.ms
  }).sort((a,b)=>a-b)
  all.push(...times)
  console.log(mode,key,times)
 }
 all.sort((a,b)=>a-b)
 console.log('median, p95, total', (all[2]+all[3])/2,all[5],all.reduce((a,b)=>a+b))
}
