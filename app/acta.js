'use strict'
const fs=require('fs'),path=require('path'),zlib=require('zlib')
function load(file=path.join(__dirname,'acta1.bin')){
 const {labels,vocab,blocks}=JSON.parse(zlib.gunzipSync(fs.readFileSync(file)))
 const lookup=new Map(vocab.map((s,i)=>[s,i]))
 const [a,b,c,d,e,f]=blocks.map(({base,scale})=>{
  const buf=Buffer.from(base,'base64')
  return Float64Array.from(new Int8Array(buf.buffer,buf.byteOffset,buf.length),v=>v*scale)
 })
 const x=new Float64Array(48),y=new Float64Array(24),z=new Float64Array(7)
 function infer(text){
  const ids=new Set(),s=' '+text.toLowerCase().replace(/\s+/g,' ').trim()+' '
  for(let k=1;k<=3;k++)for(let i=0;i<=s.length-k;i++){
   const id=lookup.get(s.slice(i,i+k))
   if(id!==undefined)ids.add(id)
  }
  x.set(b);y.set(d);z.set(f)
  const scale=1/Math.sqrt(Math.max(1,ids.size))
  for(const id of ids)for(let i=0;i<48;i++)x[i]+=a[id*48+i]*scale
  for(let i=0;i<48;i++){
   const v=Math.tanh(x[i])
   for(let j=0;j<24;j++)y[j]+=v*c[i*24+j]
  }
  for(let j=0;j<24;j++){
   const v=Math.tanh(y[j])
   for(let k=0;k<7;k++)z[k]+=v*e[j*7+k]
  }
  let top=0,total=0
  for(let i=0;i<7;i++)if(z[i]>z[top])top=i
  for(let i=0;i<7;i++)total+=Math.exp(z[i]-z[top])
  return {action:labels[top],confidence:1/total}
 }
 return {infer}
}
let network
function formPlan(instruction){
 const steps=[]
 const clauses=instruction.replace(/^열고\s*/,'').split(/[,，]\s*/)
 if(clauses.length>6)return null
 for(const raw of clauses){
  const q=raw.trim()
  const type=q.match(/^"([^"]+)"에\s*"([^"]+)"\s*(입력해|입력해줘)$/)
  const toggle=q.match(/^"([^"]+)"\s*(체크해|체크해줘)$/)
  const click=q.match(/^"([^"]+)"\s*(클릭해|눌러줘)\s*→\s*"([^"]+)"$/)
  if(!type&&!toggle&&!click)return null
  const action=type?'type':toggle?'toggle':'click'
  const pred=(network??=load()).infer(type?.[3]||toggle?.[2]||click[2])
  if(pred.action!==action||pred.confidence<.95)return null
  steps.push({action,name:(type||toggle||click)[1],text:type?.[2],expect:click?.[3]})
 }
 return steps
}
module.exports={load,formPlan}
