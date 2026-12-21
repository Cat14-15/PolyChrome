const r=require('./g117.json'),{train,val}=require('./g118.json'),cases=require('./g116data.cjs')
function stats(a){
 const t=a.map(x=>x.ms).sort((a,b)=>a-b)
 return [a.length,a.filter(x=>x.ok).length,t.reduce((s,x)=>s+x,0),t[Math.ceil(t.length/2)-1],t[Math.ceil(.95*t.length)-1],a.reduce((s,x)=>s+x.tokens,0)]
}
const base=r.filter(x=>x.stage===116),q=r.filter(x=>x.m==='q'&&x.stage===117)
console.log('base',stats(base),'q',stats(q),'load',q[0].load,'train',train.map(x=>x.m),'val',val)
console.log('vbase',stats(base.slice(8)),'vpred',stats(val.map(({i,pred})=>(pred==='q'?q:base)[i])))
console.log('retry',r.filter(x=>String(x.stage).startsWith('119')).map(x=>[x.i,x.ms,x.ok,q[x.i].ms]))
const test=r.filter(x=>x.stage===120),b=[],p=[]
for(let i=12;i<20;i++){
 const [a,c,d]=test.filter(x=>x.i===i)
 if(!a)continue
 b.push(a);p.push(d?{...d,ms:c.ms+d.ms,tokens:c.tokens+d.tokens}:c||a)
}
console.log('test',stats(b),stats(p),test.map(x=>x.i+x.m+Number(x.ok)))
console.log('mem',r.at(-1).memory,'failed',r.filter(x=>!x.ok).map(x=>[x.i,x.m,x.text]))
