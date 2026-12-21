const {app,BrowserWindow}=require('electron')
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'pc170-')))
const fixture=fs.readFileSync(path.join(__dirname,'g150.cjs'),'utf8').split('fs.writeFileSync(html,`')[1].split('`)')[0].replace('${title}','Acta')
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture)})
const report={}
require('../../../app/main.js')
async function run(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const q='크롬에서 http://127.0.0.1:'+server.address().port+'/ 열고 "Label"에 "Cobalt" 입력해, "Preview" 체크해, "Render" 클릭해 → "Ready"'
 for(let i=0;i<100;i++){
  await new Promise(r=>setTimeout(r,200))
  const w=BrowserWindow.getAllWindows().find(x=>x.webContents.getURL().includes('renderer/index.html'))
  if(!w||w.webContents.isLoading())continue
  const send=(content,folder)=>w.webContents.executeJavaScript('window.poly.send('+JSON.stringify({headId:'chroma',web:false,agentMode:'all',folder,messages:[{role:'user',content}]})+')')
  const result=await send(q)
  report.chrome={text:result.text,error:result.error,seconds:result.meta?.totalSeconds}
  for(const [key,folder] of [['unity',path.resolve(__dirname,'../../../demo/TinyAngler')],['unreal','C:/Program Files/Epic Games/UE_5.8/Templates/TP_Blank']]){
   const r=await send('프로젝트 시작 맵 확인해줘',folder)
   report[key]={text:r.text,error:r.error,seconds:r.meta?.totalSeconds}
  }
  return
 }
 throw Error('timeout')
}
app.whenReady().then(()=>Promise.race([run(),new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),40000))]).catch(e=>report.error=String(e)).finally(()=>{
 fs.writeFileSync(path.join(__dirname,'g170.json'),JSON.stringify(report,null,2));server.close();app.quit()
}))
