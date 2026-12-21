const {create}=require('./g154.cjs'),{arg,infer}=require('./policy.cjs'),data=require('./g151.json'),fs=require('fs')
const rows=Object.entries(data.holdout).flatMap(([k,v])=>v.split('|').map(s=>[s,k]))
const neg=data.negative.split('|'),result={}
const legacy=require('./soft.json')
result.legacy=rows.filter(([s,k])=>legacy.labels[arg(infer(legacy,s))]===k).length
for(const name of ['base','newOnly','replay']){
 const model=require('./g152-'+name+'.json'),{plan,infer}=create(model)
 const pred=s=>plan(s)[0]?.action||'blocked'
 const raw=s=>model.labels[arg(infer(s))]
 const fail=data.plans.filter(([s,y])=>JSON.stringify(plan(s).map(x=>x.action))!==JSON.stringify(y))
 const times=[]
 for(let j=0;j<10;j++)for(const [s] of rows){const t=performance.now();infer(s);times.push(performance.now()-t)}
 times.sort((a,b)=>a-b)
 const scores={raw:rows.filter(([s,k])=>raw(s)===k).length,guard:rows.filter(([s,k])=>pred(s)===k).length,stopErrors:rows.filter(([s,k])=>k==='blocked'&&pred(s)!==k).length,negativeErrors:neg.filter(s=>pred(s)!=='blocked').length,plans:12-fail.length,unsafePlans:fail.filter(x=>!x[1].length).length,fail,median:times[319],p95:times[607]}
 result[name]=scores
 console.log(name,scores.raw,scores.guard,scores.stopErrors,scores.negativeErrors,scores.plans,scores.unsafePlans,scores.p95)
}
console.log('legacy',result.legacy)
fs.writeFileSync(__dirname+'/g155.json',JSON.stringify(result,null,1))
