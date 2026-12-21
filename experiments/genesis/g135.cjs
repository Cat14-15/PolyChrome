const {desktop}=require('../../app/screenAgent')
const fs=require('fs'),os=require('os'),path=require('path'),cp=require('child_process')
const {pathToFileURL}=require('url')
const wait=require('timers/promises').setTimeout
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc135-'))
const title=path.basename(dir)
const report={};const trial=process.argv[2];const read=trial?.startsWith('base')?require('./g141baseline.cjs'):undefined
const save=()=>fs.writeFileSync(path.join(__dirname,trial?'g145-'+trial+'.json':'g135.json'),JSON.stringify(report,null,2))
async function exercise(kind,proc){
 const log=report[kind]={actions:[],observations:[]}
 await wait(kind==='browser'?3500:1200)
 const start=Date.now()
 const signal=AbortSignal.timeout(55000)
 try{
 const result=await desktop({read,signal,question:'테스트 창에서 Alpha 입력, 옵션 켜기, 결과 표시',status:()=>{},
  approve:async(title_,body)=>title_==='열려 있는 창 찾기'||body.includes(title),
  model:async(_,data)=>{
   if(data.windows){
    const index=data.windows.findIndex(([app,name])=>name.startsWith(title)&&app.toLowerCase()===(kind==='browser'?'chrome':'fixture'))
    if(index<0)throw Error('test window unavailable '+data.windows.filter(([app,name])=>name.startsWith(title)||app==='Fixture').map(x=>x[0]))
    return {index}
   }
   const s=data.screen
   const step=data.history.length
   const [action,role]=[['type','Edit'],['toggle','CheckBox'],['click','Button']][step]||[]
   log.observations.push({step,match:s.some(x=>x[3]?.matches),checked:s.some(x=>x[3]?.toggle==='On'),visible:s.some(x=>x[1]==='Verified')})
   if(!action)return {action:'done',summary:'Verified'}
   if(kind==='browser'&&!s.some(x=>x[1]==='Apply'))throw Error('local fixture not visible');const index=s.findIndex(([r,n,ops])=>r===role&&ops.includes(action)&&(role!=='Button'||n==='Apply'))
   if(index<0)throw Error('missing '+role+' '+s.map(x=>x[0]).join(',').slice(0,180))
   log.actions.push(action)
   return {index,action,text:'Alpha',expect:'Verified'}
  }})
 log.pass=log.observations.at(-1)?.visible===true&&log.observations[1]?.match&&log.observations[2]?.checked
 if(!log.pass)log.error=result.text
 }catch(e){log.error=e.message}
 finally{log.ms=Date.now()-start;save();if(proc.exitCode===null)proc.kill()}
}
async function run(){
 const exe=path.join(dir,'Fixture.exe'),src=path.join(dir,'Fixture.cs')
 fs.writeFileSync(src,`using System; using System.Windows; using System.Windows.Controls;
 class Fixture {
 [STAThread] static void Main(){
 var form=new Window{Title="${title}",Width=380,Height=260};
 var panel=new StackPanel();
 var edit=new TextBox{Height=40};
 var check=new CheckBox{Content="Option"};
 var btn=new Button{Content="Apply"};
 var result=new TextBlock{Text="Waiting"};
 btn.Click+=(s,e)=>{if(check.IsChecked==true && edit.Text=="Alpha")result.Text="Verified";};
 panel.Children.Add(edit);panel.Children.Add(check);panel.Children.Add(btn);panel.Children.Add(result);
 form.Content=panel;
 new Application().Run(form);
 }}`)
 cp.execFileSync(path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/target:winexe','/r:System.Xaml.dll',...['WindowsBase','PresentationCore','PresentationFramework'].map(n=>'/r:'+path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/WPF',n+'.dll')),'/out:'+exe,src],{windowsHide:true})
 await exercise('desktop',cp.spawn(exe,[],{windowsHide:false}))
 const html=path.join(dir,'fixture.html')
 fs.writeFileSync(html,`<title>${title}</title><input aria-label="Field" id="field"><label><input type="checkbox" id="option">Option</label><button onclick="if(document.getElementById('field').value==='Alpha'&&document.getElementById('option').checked)document.getElementById('result').textContent='Verified'">Apply</button><p id="result">Waiting</p>`)
 await exercise('browser',cp.spawn(path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),['--user-data-dir='+path.join(dir,'profile'),'--no-first-run','--disable-background-networking','--force-renderer-accessibility','--app='+pathToFileURL(html).href],{windowsHide:false,stdio:'ignore'}))
}
run().catch(e=>{report.error=e.stdout?.toString()||e.message;save();process.exitCode=1})




