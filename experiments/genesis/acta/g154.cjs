'use strict'
const {grams,soft,arg}=require('./policy.cjs')
function create(model){
 const {labels,vocab,w}=model
 const index=new Map(vocab.map((g,i)=>[g,i]))
 function dense(x,m,b){
  const y=b.slice()
  for(let i=0;i<x.length;i++)for(let j=0;j<y.length;j++)y[j]+=x[i]*m[i][j]
  return y
 }
 function infer(text){
  const ids=grams(text).map(g=>index.get(g)).filter(i=>i!==undefined)
  const a=w[1].slice(),scale=1/Math.sqrt(Math.max(ids.length,1))
  for(const i of ids)for(let j=0;j<a.length;j++)a[j]+=scale*w[0][i][j]
  const b=dense(a.map(Math.tanh),w[2],w[3]).map(Math.tanh)
  return soft(dense(b,w[4],w[5]))
 }
 function plan(text){
  if(!text.trim()||text.length>400)return []
  const parts=text.split(/[,，;\n]/)
  if(parts.length>6)return []
  const result=[]
  for(const part of parts){
   const phrase=part.replace(/"[^"]+"|\binto\b/g,' ').trim()
   if(/\bkeep\b.*\bas\s+is\b|필요\s*없|안\s*(돼|되|해|할)|나중|기다|이따|말자|말고|없이|미루|금하|보류|\b(skip|wait|later|defer|refrain|avoid|delay|postpone|before|until|unless)\b/i.test(phrase))return []
   if(!phrase||/말아|말고|하지|않|지\s*마|금지|아니|취소|정지|중단|멈|그만|보류|그대로|중지|\b(stop|not|no|never|don't|avoid|cancel|abort|pause|without|leave|hold|unchanged)\b/i.test(phrase))return []
   const scores=infer(phrase),i=arg(scores)
   if(scores[i]<0.8||labels[i]==='blocked')return []
   result.push({action:labels[i],confidence:scores[i]})
  }
  return result
 }
 return {infer,plan}
}
module.exports={create}

