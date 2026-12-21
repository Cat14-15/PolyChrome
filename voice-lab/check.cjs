const {app,dialog}=require('electron');
dialog.showErrorBox=(t,m)=>{console.error(t,m);app.exit(1)};
setTimeout(()=>app.exit(3),18000);
app.once('browser-window-created',(_,w)=>{
 w.webContents.on('console-message',(_,l,m)=>{if(l===3)console.error(m)});
 w.webContents.once('did-finish-load',async()=>{
 try{
 const result=await w.webContents.executeJavaScript(`(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms)), el=id=>document.getElementById('assist-'+id);
 await wait(1200); await PolyVoiceMode.open();await wait(1400);
 const v=PolyVoiceMode._test.V, head=PolyApp.head(), calls=[];
 PolyVoice.startRecording=async()=>({vad:()=>({speech:false}),level:()=>0,voiceLevel:()=>0,stop:async()=>{},spectrum:()=>[]});
 PolyApp.submit=(...args)=>{calls.push(args);return new Promise(()=>{})};
 el('wake').click();await wait(220);const listening=!!v.rec;
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));await wait(120);
 const stopped=!v.rec&&v.open;
 el('auto').click();el('look').click();await wait(100);
 const visible=['wake','look','auto','stop'].map(id=>{const r=el(id).getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el(id)});
 let approval=false;poly.on('agent:approve',e=>{approval=true;poly.agentApproval(e.id,false)});const answer=await poly.send({headId:'jade',voice:true,web:false,agentMode:'ask',messages:[{role:'user',content:calls[0][0]}]});return {approval,denied:answer.aborted,listening,stopped,visible,role:calls[0]?.[1],unchanged:head===PolyApp.head(),phase:v.phase}
 })()`);console.log(JSON.stringify(result));if(!result.approval||!result.denied||!result.listening||!result.stopped||!result.visible.every(Boolean)||result.role!=='jade'||!result.unchanged)process.exitCode=1
 }catch(e){console.error(e.message)}finally{app.quit()}
 })
});
require('./main.js')
