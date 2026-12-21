const fs=require('fs'),path=require('path'),zlib=require('zlib')
const model=require('./g152-replay.json'),{labels,vocab,w}=model
const file=path.join(__dirname,'../../../app/acta1.bin')
const blocks=w.map(layer=>{
 const arr=layer.flat(),scale=Math.max(...arr.map(Math.abs))/127
 const q=Int8Array.from(arr,x=>Math.round(x/scale))
 return {scale,base:Buffer.from(q.buffer).toString('base64')}
})
fs.writeFileSync(file,zlib.gzipSync(JSON.stringify({labels,vocab,blocks})))
const fast=require('../../../app/acta').load(file),original=require('./g154.cjs').create(model)
const old=text=>{const p=original.infer(text),max=Math.max(...p);return {action:labels[p.indexOf(max)],confidence:max}}
const texts=[...new Set([...Object.values(require('./g156.json')),...Object.values(require('./g151.json').holdout),...Object.values(require('./tasks.cjs')).flat()].flatMap(t=>t.split('|')))]
const data={bytes:[fs.statSync(require.resolve('./g152-replay.json')).size,fs.statSync(file).size],n:texts.length,changes:[]}
for(const t of texts){
 const a=old(t),b=fast.infer(t)
 if(a.action!==b.action||(a.confidence>=.8)!==(b.confidence>=.8))data.changes.push(t)
}
const times=[[],[]]
for(let r=0;r<48;r++)for(let i=0;i<2;i++){
 const j=(i+r)%2,fn=[old,fast.infer][j],start=performance.now()
 for(const t of texts)fn(t)
 if(r>=8)times[j].push((performance.now()-start)*1000/texts.length)
}
data.us=times.map(ts=>{ts.sort((a,b)=>a-b);return [ts[19],ts[37]]})
fs.writeFileSync(path.join(__dirname,'g161.json'),JSON.stringify(data,null,2))
console.log(data)
