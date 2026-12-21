const cases=require('./g116data.cjs'),fs=require('fs'),cp=require('child_process'),g=require('../../app/genesis')
const path=__dirname+'/g117.json', rows=fs.existsSync(path)?JSON.parse(fs.readFileSync(path)):[]
const save=()=>fs.writeFileSync(path,JSON.stringify(rows,null,1))
const url=m=>'http://127.0.0.1:'+(m==='q'?19617:18990)
let child,load
async function ask(...args){for(let n=0;;n++){try{return await once(...args)}catch(e){console.log(args,e.message);if(n>=3)throw e;await new Promise(r=>setTimeout(r,8000))}}}
async function once(i,m,stage){
const [content,y]=cases[i],t=Date.now()
let text,tokens=0
if(m==='calc'){
if(!g.quickRequest(content,{headId:'chroma'}))throw Error(content)
const [,a,o,b]=content.match(/(\d+)([+-])(\d+)/)
text=String(o==='+'?+a + +b:a-b)
}else{
const r=await fetch(url(m)+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'user',content}],temperature:0,max_tokens:24,chat_template_kwargs:{enable_thinking:false}}),signal:AbortSignal.timeout(120000)})
const a=await r.json()
if(!a.choices)throw Error(JSON.stringify(a.error))
text=a.choices[0].message.content?.trim()||''
tokens=a.usage.total_tokens
}
let ok=false
try{ok=y.startsWith('[')?JSON.stringify(JSON.parse(text))===y:text===y}catch{}
const memory=cp.execFileSync("powershell.exe",["-NoProfile","-Command","Get-Process llama-server | Select-Object Id,PeakWorkingSet64 | ConvertTo-Json -Compress"],{windowsHide:true}).toString().trim()
const row={memory,stage,i,m,text,ok,ms:Date.now()-t,tokens,load}
load=undefined
rows.push(row);save();return row
}
async function run(){
if(!(await (await fetch(url('p')+'/v1/models')).json()).data[0].id.includes('keep272'))throw Error('model')
for(let i=0;i<12;i++)if(!rows.some(x=>x.stage===116&&x.i===i))await ask(i,i?'p':'calc',116)
if(!rows.some(x=>x.stage===117&&x.m==='p'))await ask(0,'p',117)
const t=Date.now()
child=cp.spawn('runtime/llama-server.exe',['-m','models/Qwen3.5-0.8B-Q4_K_M.gguf','--port','19617','-ngl','0','--device','none','-c','2048','--reasoning','off','-t','4'],{windowsHide:true,stdio:'ignore'})
while(true){
if(child.exitCode!==null||Date.now()-t>60000)throw Error('load '+child.exitCode)
try{if((await fetch(url('q')+'/health')).ok)break}catch{}
await new Promise(r=>setTimeout(r,150))
}
load=Date.now()-t
for(let i=0;i<12;i++)if(!rows.some(x=>x.stage===117&&x.i===i&&x.m==='q'))await ask(i,'q',117)
require('./g118.cjs') && await require('./g118.cjs')(rows,ask,cases)
}
run().finally(()=>child?.kill())

