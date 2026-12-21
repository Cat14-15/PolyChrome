const {app,BrowserWindow}=require('electron'),fs=require('fs'),os=require('os'),path=require('path')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'pc116-')))
const cases=require('./g116data.cjs')
const file=__dirname+'/g116.json', rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):[]
const save=()=>fs.writeFileSync(file,JSON.stringify(rows,null,1))
const wait=t=>new Promise(r=>setTimeout(r,t))
async function run(){
let w
for(let i=0;i<100;i++){w=BrowserWindow.getAllWindows().find(x=>x.webContents.getURL().includes('renderer/index.html'));if(w&&!w.webContents.isLoading())break;await wait(200)}
await wait(600)
for(const [stage,headId,start,end] of [[120,'chroma',12,13]]){
for(let i=start;i<end;i++){
if(rows.some(r=>r.stage===stage&&r.i===i&&r.headId===headId&&r.engine))continue
const [content,y]=cases[i], t=Date.now(),payload={headId,incognito:true,web:false,messages:[{role:'user',content}]}
let peak=0
const timer=setInterval(()=>peak=Math.max(peak,...app.getAppMetrics().map(x=>x.memory.peakWorkingSetSize)),300)
const a=await w.webContents.executeJavaScript('window.poly.send('+JSON.stringify(payload)+')')
clearInterval(timer)
const {engine,promptTokens,completionTokens,swapSeconds}=a.meta||{}
let ok=false
try{ok=y.startsWith('[')?JSON.stringify(JSON.parse(a.text))===y:a.text.trim()===y}catch{}
rows.push({stage,i,headId,content,y,engine,ms:Date.now()-t,peak,promptTokens,completionTokens,swapSeconds,ok,text:a.text?.slice(0,160),error:a.error});save()
if(!a.ok)break
}}
}
require('../../app/main.js')
app.whenReady().then(()=>run().catch(e=>fs.writeFileSync(__dirname+'/g116.err',String(e))).finally(()=>app.quit()))

