'use strict'
const {grams,soft,arg}=require('./policy.cjs')
// Exact-match reuse is local to a frozen model instance. No screen state or actions cached.
function create({w,vocab},options={}){
 const index=new Map(vocab.map((s,i)=>[s,i])),memo=new Map()
 const order=w[4].map((r,i)=>({i,span:Math.max(...r)-Math.min(...r)})).sort((a,b)=>b.span-a.span)
 const bound=order.map((_,i)=>order.slice(i+1).reduce((s,r)=>s+r.span,0))
 const stats={calls:0,hits:0,units:0,early:0,products:0}
 function decide(text){
  stats.calls++
  if(options.reuse&&memo.has(text)){stats.hits++;return memo.get(text)}
  const ids=grams(text).map(x=>index.get(x)).filter(i=>i!==undefined)
  const a=w[1].slice(),scale=1/Math.sqrt(Math.max(1,ids.length))
  for(const i of ids)for(let j=0;j<a.length;j++)a[j]+=scale*w[0][i][j]
  stats.products+=a.length*ids.length
  const use=[]
  for(let i=0;i<a.length;i++){
   a[i]=Math.tanh(a[i])
   if(Math.abs(a[i])>=(options.cut||0))use.push(i)
  }
  const z=w[5].slice()
  let answer
  for(let k=0;k<order.length;k++){
   const j=order[k].i
   let s=w[3][j]
   for(const i of use)s+=a[i]*w[2][i][j]
   s=Math.tanh(s)
   for(let c=0;c<z.length;c++)z[c]+=s*w[4][j][c]
   stats.products+=use.length+z.length
   stats.units++
   // tanh in [-1,1]: each uncomputed unit can close any logit gap by at most its weight span.
   if(options.early&&k<order.length-1&&(k+1)%4===0){
    const top=arg(z)
    let gap=Infinity
    for(let c=0;c<z.length;c++)if(c!==top)gap=Math.min(gap,z[top]-z[c])
    if(gap>bound[k]+Math.log(4*(z.length-1))+1e-9){
     stats.early++
     answer={id:top,confident:true}
     break
    }
   }
  }
  if(!answer){const p=soft(z),id=arg(p);answer={id,confident:p[id]>=0.8}}
  if(options.reuse){
   if(memo.size>=64)memo.delete(memo.keys().next().value)
   memo.set(text,Object.freeze(answer))
  }
  return answer
 }
 return {decide,stats,clear:()=>memo.clear()}
}
module.exports={create}
