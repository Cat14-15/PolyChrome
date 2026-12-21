const {app,BrowserWindow}=require('electron')
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('node:assert/strict')
const policy=require('../../app/perception')
const {execFileSync}=require('node:child_process')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc130-'))
app.setPath('userData',dir)
const report={}
const wait=n=>new Promise(r=>setTimeout(r,n))
async function run(){
 const win=new BrowserWindow({show:false,useContentSize:true,width:960,height:540,webPreferences:{backgroundThrottling:false}})
 await win.loadURL('data:text/html,<style>body{margin:0;background:black}div{width:96px;height:64px;position:absolute;left:320px;top:160px}</style><div></div>')
 const capture=async color=>{
  await win.webContents.executeJavaScript("document.querySelector('div').style.background='"+color+"'")
  await wait(150)
  return win.webContents.capturePage()
 }
 const a=await capture('black'), b=await capture('white')
 const t=performance.now()
 let diff
 for(let i=0;i<20;i++)diff=policy.changes(a,b)
 report.screen={size:a.getSize(),regions:diff.regions,ms:(performance.now()-t)/20,crops:diff.crops.length}
 assert.equal(diff.crops.length,2)
 assert.equal(policy.changes(a,a).regions.length,0)
 assert.equal(policy.changes(a,a.resize({width:300})),null)
 const [old,now]=diff.crops.map(im=>im.toBitmap())
 assert.ok(now.some((n,i)=>n-old[i]>200))
 const pair=diff.crops.map(img=>({type:'image_url',image_url:{url:'data:image/jpeg;base64,'+img.toJPEG(85).toString('base64')}}))
 win.destroy()
 let w
 for(let i=0;i<150;i++){
  w=BrowserWindow.getAllWindows().find(x=>x.webContents.getURL().includes('renderer/index.html'))
  if(w&&!w.webContents.isLoading())break
  await wait(100)
 }
 const js=s=>w.webContents.executeJavaScript(s)
 const code=fs.readFileSync(path.join(__dirname,'../../app/renderer/app.js'),'utf8')
 const fn=code.slice(code.indexOf('  function videoFrames(file)'),code.indexOf('  async function addVideo('))
 for(const [name,filter] of [['still','color=black:s=160x90:r=10:d=6'],['cuts',"nullsrc=s=160x90:r=10:d=6,geq=lum='if(mod(floor(N/10),2),235,16)':cb=128:cr=128"]]){
  const target=path.join(dir,name+'.webm');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',filter,'-c:v','libvpx','-f','webm',target],{windowsHide:true});const data=fs.readFileSync(target)
  const result=await js(`(async()=>{const videoFrameCount=()=>6; ${fn}
   const file=new File([Uint8Array.from(atob('${data.toString('base64')}'),x=>x.charCodeAt(0))],'test.webm',{type:'video/webm'})
   const t=performance.now(), v=await videoFrames(file)
   return {times:v.frames.map(x=>x.t),ms:performance.now()-t}
  })()`)
  report[name]=result
  assert.equal(result.times.length,name==='cuts'?6:1)
  if(name==='cuts')assert.deepEqual(result.times.map(Math.floor),[0,1,2,3,4,5])
 }
 report.links=await js("window.poly.videoTimeline({times:[0.4,2,5],captions:[{start:300,end:500,text:'A'}],segments:[{t0:1,t1:2.1,text:'B'}]})")
 assert.equal(report.links,'장면 1 (400ms) 자막 A\n장면 2 (2000ms) 발화 B')
 if(process.argv.includes('--check-model')){
  const base='http://127.0.0.1:18990'
  const props=await (await fetch(base+'/props')).json()
  assert.ok(props.modalities.vision&&props.model_path.includes('keep272'))
  const start=performance.now()
  const response=await fetch(base+'/v1/chat/completions',{method:'POST',signal:AbortSignal.timeout(120000),
   headers:{'Content-Type':'application/json'},body:JSON.stringify({temperature:0,max_tokens:32,chat_template_kwargs:{enable_thinking:false},
   messages:[{role:'user',content:[{type:'text',text:'Name the dominant color of each image in order. Two English words only.'},...pair]}]})})
  const data=await response.json()
  report.model={answer:data.choices?.[0].message.content,ms:performance.now()-start,error:data.error?.message}
  assert.match(report.model.answer,/black[\s\S]*white/i)
 }
 report.pass=true
}
require('../../app/main.js')
app.whenReady().then(()=>run().catch(e=>report.error=e.stack).finally(()=>{
 fs.writeFileSync(path.join(__dirname,'g130.json'),JSON.stringify(report,null,2));app.quit()
}))

