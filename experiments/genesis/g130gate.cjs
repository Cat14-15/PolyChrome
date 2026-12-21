const {app,BrowserWindow,desktopCapturer}=require('electron')
const fs=require('fs'),path=require('path'),os=require('os')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'pc130gate-')))
const report={captures:0}
desktopCapturer.getSources=async()=>{report.captures++;throw Error('No desktop in test')}
require('../../app/main.js')
async function test(){
 for(let i=0;i<100;i++){
  await new Promise(r=>setTimeout(r,200))
  const w=BrowserWindow.getAllWindows().find(x=>x.webContents.getURL().includes('renderer/index.html'))
  if(!w||w.webContents.isLoading())continue
  const js=s=>w.webContents.executeJavaScript(s)
  if(!await js('!!window.PolyApp?.chatId()'))continue
  const res=await js(`(async()=>{
   const a=[]
   const off=window.poly.on('agent:approve',r=>{a.push([r.title,r.why]);window.poly.agentApproval(r.id,false)})
   const result=await window.poly.send({headId:'chroma',agentMode:'ask',web:false,messages:[{role:'user',content:'화면 변화 연속 분석해줘'}]})
   off();return {a,aborted:result.aborted,error:result.error}
  })()`)
  Object.assign(report,res)
  report.pass=report.captures===0&&res.aborted&&res.a[0]?.[1]?.includes('3초')
  return
 }
 throw Error('renderer timeout')
}
app.whenReady().then(()=>Promise.race([test(),new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),30000))]).catch(e=>report.error=String(e)).finally(()=>{
 fs.writeFileSync(path.join(__dirname,'g130gate.json'),JSON.stringify(report,null,2));app.quit()
}))
