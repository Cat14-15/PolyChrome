const {execFile}=require('child_process'),path=require('path')
function controls(request,signal) {
  return new Promise((resolve,reject)=>{
    const child=execFile('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'../../app/desktopControls.ps1')],
      {windowsHide:true,signal,timeout:12000,maxBuffer:512*1024},(err,out)=>{
        if(err) return reject(Error('창이 바뀌었거나 Windows에서 조작을 허용하지 않았어요. 현재 상태를 확인해 주세요.'));
        try {resolve(JSON.parse(out.trim()));} catch {reject(Error('창 정보를 읽을 수 없어요.'));}
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(Buffer.from(JSON.stringify({...request,own:process.pid})).toString('base64')+'\n');
  });
}
module.exports=controls
