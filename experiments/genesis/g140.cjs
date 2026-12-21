const {app,BrowserWindow}=require('electron')
const fs=require('fs'),path=require('path'),os=require('os')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'pc140-')))
const result={}
async function run(){
 for(let i=0;i<100;i++){
  await new Promise(r=>setTimeout(r,200))
  const w=BrowserWindow.getAllWindows().find(x=>x.webContents.getURL().includes('renderer/index.html'))
  if(!w||w.webContents.isLoading())continue
  const js=s=>w.webContents.executeJavaScript(s)
  if(!await js('!!window.PolyApp?.chatId()'))continue
  Object.assign(result,await js(`(async()=>{
    let aborted=0
    const A=window.PolyApp,V=window.PolyVoiceMode._test.V
    const original=A.pauseTasks
    A.pauseTasks=items=>{aborted++;return original(items)}
    V.later=['보류'];V.open=false
    const button=document.querySelector('#wave-interrupt')
    button.click()
    A.pauseTasks=original
    const held=A.pauseTasks([])
    return {button:!!button,aborted,held,phase:V.phase,waiting:V.waiting,pass:aborted===1&&held===1&&!V.waiting&&V.phase==='idle'}
  })()`))
  return
 }
 throw Error('timeout')
}
require('../../app/main.js')
app.whenReady().then(()=>run().catch(e=>result.error=String(e)).finally(()=>{
 fs.writeFileSync(path.join(__dirname,'g140.json'),JSON.stringify(result));app.quit()
}))
