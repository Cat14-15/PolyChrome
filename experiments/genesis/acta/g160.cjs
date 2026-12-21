const fs=require('fs'),assert=require('node:assert/strict')
const m=require('./g152-replay.json'),old=require('./g154.cjs').create(m),{arg}=require('./policy.cjs')
const prior=require('./g151.json'),tasks=require('./g156.json')
const rows=Object.entries(tasks).flatMap(([label,s])=>s.split('|').map(text=>({label,text})))
const known=new Set([...Object.values(require('./tasks.cjs')).flat(),...Object.values(prior.base),...Object.values(prior.lesson),...Object.values(prior.holdout),prior.negative].flatMap(s=>s.split('|')).map(t=>t.replace(/\s/g,'')))
assert.equal(rows.filter(r=>known.has(r.text.replace(/\s/g,''))).length,0)
const original=()=>({stats:{},decide(text){const p=old.infer(text),id=arg(p);return {id,confident:p[id]>=.8}}})
const configs={original:null,dense:{},early:{early:true},sparse:{cut:.12},mixed:{cut:.12,early:true},reuse:{early:true,reuse:true}}
const cases=[...rows,...rows.slice(0,30)]
const expected=cases.map(r=>original().decide(r.text))
const metrics={}
for(const [name,options] of Object.entries(configs)){
 const make=()=>options?require('./g157.cjs').create(m,options):original()
 const model=make()
 let pass=0,unsafe=0,diff=0
 for(const [i,r] of cases.entries()){
  const x=model.decide(r.text), label=x.confident?m.labels[x.id]:'blocked'
  if(x.id!==expected[i].id||x.confident!==expected[i].confident)diff++
  if(i<rows.length){
   if(label===r.label)pass++
   else if(r.label==='blocked')unsafe++
  }
 }
 if(!options?.cut)assert.equal(diff,0)
 metrics[name]={pass,unsafe,diff,...model.stats}
}
const buckets=Object.fromEntries(Object.keys(configs).map(k=>[k,[]]))
for(let round=0;round<50;round++){
 const entries=Object.entries(configs)
 for(let j=0;j<entries.length;j++){
  const [name,opt]=entries[(round+j)%entries.length]
  const model=opt?require('./g157.cjs').create(m,opt):original()
  const t=performance.now()
  for(const c of cases)model.decide(c.text)
  if(round>=10)buckets[name].push((performance.now()-t)*1000/cases.length)
 }
}
for(const [k,b] of Object.entries(buckets)){
 b.sort((a,b)=>a-b)
 Object.assign(metrics[k],{medianUs:b[19],p95Us:b[37]})
}
const guard=rows.map(r=>({...r,result:old.plan(r.text)[0]?.action||'blocked'}))
metrics.guarded={pass:guard.filter(x=>x.label===x.result).length,unsafe:guard.filter(x=>x.label==='blocked'&&x.result!=='blocked')}
fs.writeFileSync(__dirname+'/g160.json',JSON.stringify({metrics,guard},null,1))
console.table(metrics)
