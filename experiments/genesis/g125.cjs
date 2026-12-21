const {app,BrowserWindow}=require('electron')
const fs=require('fs'),path=require('path'),os=require('os')
const profile=process.argv[2]
if(!profile||path.dirname(profile)!==path.resolve(os.tmpdir())||!/^pc125-/.test(path.basename(profile)))throw Error('test profile required')
app.setPath('userData',profile)
const step=Number(process.argv[3])
const checks=[
 [['꼭 기억해: 별빛은 파랑','저장'],['기억 목록','별빛은 파랑']],
 [['기억 목록','별빛은 파랑'],['기억 수정 1 별빛은 초록','수정'],['기억 목록','별빛은 초록'],['기억 삭제 1','삭제']],
 [['기억 목록','없습니다']]
]
async function run(){
 for(let i=0;i<100;i++){
  await new Promise(r=>setTimeout(r,200))
  const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('renderer/index.html'))
  if(!w||w.webContents.isLoading())continue
  const js=s=>w.webContents.executeJavaScript(s)
  if(!await js('!!window.PolyApp?.chatId()'))continue
  for(const [input,expected] of checks[step]){
   const result=await js('(async()=>{let got;window.alert=s=>got=s;await window.PolyApp.submit('+JSON.stringify(input)+');return got})()')
   if(!result?.includes(expected))throw Error(input+' failed: '+result)
  }
  const restored=await js(`(async()=>{
    const snap=await window.poly.loadChats()
    if(!${step}){
      const c={id:'pc125',title:'검증',folder:null,section:'general',created:Date.now(),updated:Date.now(),messages:[
        {role:'user',content:'단풍 검증'},{role:'assistant',content:'표본 완료'}]}
      window.PolyRecall.record(c)
      snap.chats.push(c)
      await window.poly.saveChats(snap)
    }
    const db=await window.poly.loadChats()
    return window.PolyRecall.context({id:'new',folder:null,section:'general',messages:[]},db.chats,'단풍').includes('표본 완료')
  })()`)
  if(!restored)throw Error('DB recall')
  return checks[step].length+1
 }
 throw Error('timeout')
}
require('../../app/main.js')
app.whenReady().then(()=>run().then(n=>({passed:n}),e=>({error:String(e)})).then(r=>{
 fs.writeFileSync(path.join(profile,'check'+step+'.json'),JSON.stringify(r));app.quit()
}))

