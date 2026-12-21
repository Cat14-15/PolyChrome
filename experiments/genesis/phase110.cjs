const {app,BrowserWindow}=require('electron');
const path=require('path'),fs=require('fs'),os=require('os');
const user=fs.mkdtempSync(path.join(os.tmpdir(),'poly110-'));
app.setPath('userData',user);
const output=path.join(__dirname,'chroma-routing-results.json');
const report={};
function save(){fs.writeFileSync(output,JSON.stringify(report,null,2));}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
  let win;
  for(let i=0;i<100;i++){
    win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('renderer/index.html'));
    if(win&&!win.webContents.isLoading())break;
    await wait(200);
  }
  const js=s=>win.webContents.executeJavaScript(s);
  await wait(1500);
  report.menu=await js(`(()=>{
    document.querySelector('#model-btn').click();
    return [...document.querySelectorAll('#head-picker .menu-item')].map(b=>[b.innerText,b.disabled,b.offsetWidth,b.offsetHeight]);
  })()`);
  save();
  report.selection=await js(`({initial:window.PolyApp.head(),ids:window.PolyApp.heads().map(x=>x.id),manual:window.PolyApp.setHead('cyan')})`);
  if(report.menu.length!==2||report.menu[1][0]!=='Luma'||report.selection.initial!=='luma'||report.selection.manual||report.selection.ids.join(',')!=='chroma,luma')throw Error('model menu');
  for(const [id,text,expected] of [['luma','편집 분류: Keep the music and remove captions','Luma 100'],['chroma','편집 분류: 음악은 유지하고 자막만 제거해','Chroma · keep256']]){
    const selected=await js(`(()=>{
      const menu=document.querySelector('#head-picker');
      if(menu.hidden) document.querySelector('#model-btn').click();
      menu.querySelector('[data-h="${id}"]').closest('button').click();
      const input=document.querySelector('#input');
      input.value=${JSON.stringify(text)};
      input.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('#send').click();
      return document.documentElement.dataset.head;
    })()`);
    if(selected!==id)throw Error('Selection: '+selected);
    for(let i=0;i<420;i++){
      await wait(500);
      const body=await js("document.querySelector('#messages').innerText");
      if(body.includes(expected)){report[expected]=body.slice(-180);save();break;}
      if(i===12||i%40===39){report.last=body.slice(-250);save();}
    }
    if(!report[expected])throw Error('No response: '+expected);
    await wait(700);
  }
  delete report.last;
  report.quick=await js(`window.poly.send({headId:'chroma',messages:[{role:'user',content:'17+25'}]})`);
  save();
  if(report.quick.meta?.engine!=='Qwen3.5 0.8B'||!report.quick.text.includes('42'))throw Error('light model');
  report.routing=await js(`(async()=>{
    const events=[];
    const off=window.poly.on('route',r=>events.push(r.to));
    const result=await window.poly.send({headId:'chroma',incognito:true,web:false,messages:[{role:'user',content:'Unity C#에서 Update 함수의 역할은? 한 문장으로만 답해.'}]});
    off();
    return {events,head:result.meta?.head,engine:result.meta?.engine,answer:result.text?.slice(0,180),error:result.error,selected:window.PolyApp.head()};
  })()`);
  if(!report.routing.events.includes('cyan')||!report.routing.answer||report.routing.selected!=='chroma')throw Error('automatic routing');
  report.pass=true;
}
require('../../app/main.js');
app.whenReady().then(()=>run().catch(e=>{report.error=String(e)}).finally(()=>{save();app.quit()}));

