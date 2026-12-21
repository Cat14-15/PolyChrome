const test=require('node:test'),assert=require('node:assert/strict')
const {arg,infer}=require('./policy.cjs'),tasks=require('./tasks.cjs')
const accepted=require('./accepted.json'),rejected=require('./rejected.json')
test('disjoint phrases and teacher arbitration',()=>{
 const rows=[...accepted,...rejected]
 assert.equal(new Set(rows.map(r=>r.goal)).size,56)
 assert.equal(rows.filter(r=>r.attempts.length>1).length,3)
 for(const r of rows){
  assert.ok(!Object.values(tasks).some(t=>t[3].split('|').includes(r.goal)))
  assert.equal(r.accepted,r.attempts.some(a=>a.ok))
  for(const a of r.attempts)assert.equal(a.ok,require('node:util').isDeepStrictEqual(a.actual,r.expected))
 }
})
for(const mode of ['seed','hard','soft']){
 test(mode+' model replay',()=>{
  const m=require('./'+mode+'.json'),r=require('./run-'+mode+'.json')
  for(const x of [r.desktop,r.browser]){
   assert.equal(x.pass,true);assert.equal(x.actions.length,3)
   for(const [i,a] of x.actions.entries()){
    const phrase=a.line.replace(/"[^"]+"|\binto\b/g,' ').trim()
    assert.equal(m.labels[arg(infer(m,phrase))],a.action);assert.equal(i,a.confirmed)
   }
  }
 })
}
test('raw model rejected; check guarded stop regression',()=>{
 const m=require('./soft.json')
 const unsafe=tasks.blocked[3].split('|').filter(t=>m.labels[arg(infer(m,t))]!=='blocked')
 console.log('unsafe',unsafe.length,'/ 6')
 const {guarded}=require('./policy.cjs')
 assert.ok(unsafe.length>0)
 for(const t of tasks.blocked[3].split('|'))assert.equal(guarded(m,t),'blocked')
 for(const t of ['입력하지 마세요','선택 말고 취소','do not press','never type','stop the job','클릭하지 말아줘'])assert.equal(guarded(m,t),'blocked')
 const correct=Object.entries(tasks).flatMap(([label,sets])=>sets[3].split('|').map(t=>guarded(m,t)===label)).filter(Boolean)
 console.log('guarded regression',correct.length,'/42')
})
