'use strict'
const {grams,soft,arg,infer}=require('./policy.cjs'),tasks=require('./tasks.cjs')
const fs=require('fs'),assert=require('node:assert/strict')
const labels=Object.keys(tasks),save=(name,obj)=>fs.writeFileSync(__dirname+'/'+name+'.json',JSON.stringify(obj))
const split=[0,1,2,3].map(i=>labels.flatMap((label,y)=>tasks[label][i].split('|').map(text=>({text,y}))))
const [seed,val,pool,test]=split
const flat=split.flat()
assert.equal(new Set(flat.map(o=>o.text.replace(/\s/g,''))).size,flat.length)
const one=y=>labels.map((_,i)=>+(i===y))
// 147: independent nearest-example and multinomial NB teachers, trained locally.
const prototypes=seed.map(o=>({...o,x:new Set(grams(o.text))}))
function nearest(text){
 const x=grams(text),z=one(-1)
 for(const {x:t,y} of prototypes)z[y]=Math.max(z[y],x.filter(g=>t.has(g)).length/Math.sqrt(x.length*t.size))
 return soft(z.map(v=>v*12))
}
const freq=labels.map(()=>new Map()),tot=one(-1),vocab=new Set()
for(const {text,y} of seed)for(const g of grams(text,2)){
 vocab.add(g);tot[y]++;freq[y].set(g,(freq[y].get(g)||0)+1)
}
function bayes(text){
 const x=grams(text,2).filter(g=>vocab.has(g))
 return soft(freq.map((f,i)=>x.reduce((s,g)=>s+Math.log(((f.get(g)||0)+0.2)/(tot[i]+vocab.size*0.2)),0)))
}
const logs=[]
function timed(fn,text){
 const t=performance.now(),p=fn(text)
 return {p,ms:performance.now()-t}
}
// 148: independent transition oracle. Reject even agreement if it misses the expected state.
function execute(i){
 return [{value:'K'}, {checked:true}, {visible:'OK'}, {selected:'K'}, {scroll:0}, {scroll:100}, {}][i]
}
const seedRows=seed.map(o=>({...o,p:one(o.y)})),examples=[]
for(const {text,y} of pool){
 const a=timed(nearest,text),b=timed(bayes,text),ia=arg(a.p),ib=arg(b.p)
 const expected=execute(y), obs={value:'',checked:false,visible:'',selected:null,scroll:50}
 const attempts=[...new Set([ia,ib])].map(i=>{
  const actual={...obs}
  switch(labels[i]){
   case 'type':actual.value='K';break
   case 'toggle':actual.checked=!actual.checked;break
   case 'click':actual.visible='OK';break
   case 'select':actual.selected='K';break
   case 'up':actual.scroll=Math.max(0,actual.scroll-50);break
   case 'down':actual.scroll=Math.min(100,actual.scroll+50);break
  }
  const ok=require('node:util').isDeepStrictEqual(actual,{...obs,...expected})
  assert.equal(ok,i===y)
  return {action:labels[i],actual,ok}
 })
 const correct=attempts.filter(a=>a.ok)
 const row={goal:text,obs,expected:{...obs,...expected},teachers:{nearest:a,bayes:b},attempts,accepted:!!correct.length,correction:correct[0]?.action||null}
 logs.push(row)
 if(!correct.length)continue
 const softTarget=ia===ib?a.p.map((p,j)=>(p+b.p[j])/2):ia===y?a.p:b.p
 examples.push({text,y,p:softTarget.map((v,j)=>0.7*v+0.3*+(j===y))})
}
save('accepted',logs.filter(r=>r.accepted));save('rejected',logs.filter(r=>!r.accepted))
// 149: same linear softmax student and optimizer; epochs chosen using validation only.
function train(rows){
 const m={labels,weights:{}}
 let best,loss=Infinity
 for(let epoch=0;epoch<35;epoch++){
  for(const {text,p} of rows){
   const pred=infer(m,text)
   for(const g of grams(text,2)){
    const w=m.weights[g]??=one(-1)
    for(let i=0;i<w.length;i++)w[i]+=0.16*(p[i]-pred[i])
   }
  }
  const l=val.reduce((sum,o)=>sum-Math.log(infer(m,o.text)[o.y]),0)
  if(l<loss){loss=l;best=structuredClone(m)}
 }
 for(const w of Object.values(best.weights))for(let i=0;i<w.length;i++)w[i]=+w[i].toFixed(5)
 return best
}
const models={seed:train(seedRows),hard:train(seedRows.concat(examples.map(o=>({...o,p:one(o.y)})))),soft:train(seedRows.concat(examples))}
const report={sizes:split.map(s=>s.length),disagree:logs.filter(r=>r.attempts.length>1).length,accepted:examples.length,teachers:{}}
for(const k of ['nearest','bayes'])report.teachers[k]=logs.reduce((n,r)=>n+r.teachers[k].ms,0)
for(const [k,m] of Object.entries(models)){
 save(k,m)
 const failures=test.filter(o=>arg(infer(m,o.text))!==o.y)
 report[k]={pass:test.length-failures.length,failures:failures.map(o=>o.text),bytes:JSON.stringify(m).length}
}
save('metrics',report);console.log(JSON.stringify(report))
