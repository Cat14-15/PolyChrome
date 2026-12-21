const {desktop}=require('../../../app/screenAgent')
const fs=require('fs'),os=require('os'),path=require('path'),cp=require('child_process')
const {pathToFileURL}=require('url')
const wait=require('timers/promises').setTimeout
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc150-'))
const title=path.basename(dir),report={}
const mode=process.argv[2]
if(!['soft','seed','hard','g152-replay'].includes(mode))throw Error('model')
const save=()=>fs.writeFileSync(path.join(__dirname,'run-'+mode+'.json'),JSON.stringify(report,null,2))
const commands={
 desktop:'"Preview" 체크해 주세요, "Label"에 "Cobalt" 입력해 주세요, "Render" 눌러줘',
 browser:'enter "Cobalt" into "Label", enable "Preview", click "Render"'
}
async function exercise(kind,proc){
 const log=report[kind]={actions:[],inferenceMs:0,question:commands[kind]}
 await wait(kind==='browser'?(mode==='g152-replay'?7000:3500):1200)
 const start=performance.now()
 try{
  const {arg,infer}=require('./policy.cjs')
  const m=JSON.parse(fs.readFileSync(path.join(__dirname,mode+'.json')))
  const network=mode==='g152-replay'?require('./g154.cjs').create(m):null
  log.loadMs=performance.now()-start
  const planning=performance.now()
  const plan=network?.plan(log.question)
  if(network){
   log.inferenceMs=performance.now()-planning
   if(!plan.length)throw Error('blocked by plan check')
  }
  const result=await desktop({question:log.question,signal:AbortSignal.timeout(45000),status:()=>{},
   approve:async(t,b)=>{log.stage=t;return t==='열려 있는 창 찾기'||b.includes(title)},
   model:async(_,data)=>{
    if(data.windows)return {index:data.windows.findIndex(([app,n])=>n.startsWith(title)&&app.toLowerCase()===(kind==='browser'?'chrome':'fixture'))}
    const s=data.screen
    const line=data.question.split(',')[data.history.length]
    if(!line){
     log.pass=s.some(x=>x[1]==='Ready')&&s.some(x=>x[1]==='Preview'&&x[3].toggle==='On')
     return {action:log.pass?'done':'blocked',summary:'fixture'}
    }
    const t=performance.now()
    const names=[...line.matchAll(/"([^"]+)"/g)].map(m=>m[1])
    const phrase=line.replace(/"[^"]+"|\binto\b/g,' ').trim()
    const scores=network?[plan[data.history.length].confidence]:infer(m,phrase)
    const action=network?plan[data.history.length].action:m.labels[arg(scores)]
    const targets=s.map((x,i)=>({x,i})).filter(({x})=>names.includes(x[1])&&x[2].includes(action))
    const ms=performance.now()-t
    log.inferenceMs+=ms
    const obs=s.filter(x=>['Label','Preview','Render','Other','Ready'].includes(x[1]))
    log.actions.push({line,obs,action,ms,confidence:Math.max(...scores),confirmed:data.history.length})
    if(targets.length!==1||!s.some(x=>x[1]==='Render'))return {action:'blocked'}
    return {index:targets[0].i,action,text:names.find(n=>n!==targets[0].x[1]),expect:'Ready'}
   }})
  if(!log.pass)log.error=result.text
  }catch(e){
  log.error=e.message
  log.control=e.control
  log.exitCode=proc.exitCode
  if(kind==='browser'&&mode==='g152-replay'){
   const query=`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
   $ae=[Windows.Automation.AutomationElement]
   $scope=[Windows.Automation.TreeScope]
   $win=$ae::RootElement.FindAll($scope::Children,[Windows.Automation.Condition]::TrueCondition) | Where-Object {$_.Current.Name -like '${title}*'}
   foreach($w in $win){
    $list=$w.FindAll($scope::Descendants,[Windows.Automation.Condition]::TrueCondition)
    $list | Group-Object {$_.Current.ControlType.ProgrammaticName} | Select-Object Name,Count | ConvertTo-Json -Compress
    $list | Where-Object {$_.Current.ClassName -match "Chrome_Render|RootWebArea" -or $_.Current.Name -in "Label","Render","Preview"} | ForEach-Object { $_.Current.ClassName + "/" + $_.Current.ControlType.ProgrammaticName }
    $docs=$w.FindAll($scope::Descendants,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Document))
    foreach($d in $docs){[pscustomobject]@{visible=!$d.Current.IsOffscreen;enabled=$d.Current.IsEnabled;fixture=$d.Current.Name.StartsWith('${title}')} | ConvertTo-Json -Compress}
   }`
   log.diagnostic=cp.execFileSync('powershell.exe',['-NoProfile','-Command',query],{windowsHide:true,encoding:'utf8'}).trim()
  }
 }
 finally{log.ms=performance.now()-start;save();if(proc.exitCode===null)proc.kill()}
}
async function run(){
 const exe=path.join(dir,'Fixture.exe'),src=path.join(dir,'Fixture.cs')
 fs.writeFileSync(src,`using System; using System.Windows; using System.Windows.Controls;
 class Fixture {
 [STAThread] static void Main(){
 var form=new Window{Title="${title}",Width=380,Height=260};
 var panel=new StackPanel();
 var edit=new TextBox{Height=40};
 var check=new CheckBox{Content="Preview"};
 var btn=new Button{Content="Render"};
 var result=new TextBlock{Text="Waiting"};
 btn.Click+=(s,e)=>{if(check.IsChecked==true && edit.Text=="Cobalt")result.Text="Ready";};
 System.Windows.Automation.AutomationProperties.SetName(edit,"Label");panel.Children.Add(edit);panel.Children.Add(check);panel.Children.Add(new Button{Content="Other"});panel.Children.Add(btn);panel.Children.Add(result);
 form.Content=panel;
 new Application().Run(form);
 }}`)
 cp.execFileSync(path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/target:winexe','/r:System.Xaml.dll',...['WindowsBase','PresentationCore','PresentationFramework'].map(n=>'/r:'+path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/WPF',n+'.dll')),'/out:'+exe,src],{windowsHide:true})
 if(!process.argv.includes('--browser-only'))await exercise('desktop',cp.spawn(exe,[],{windowsHide:false}))
 const html=path.join(dir,'fixture.html')
 fs.writeFileSync(html,`<title>${title}</title><input aria-label="Label" id="field"><label><input type="checkbox" id="option">Preview</label><button>Other</button><button onclick="if(document.getElementById('field').value==='Cobalt'&&document.getElementById('option').checked)document.getElementById('result').textContent='Ready'">Render</button><p id="result">Waiting</p>`)
 await exercise('browser',cp.spawn(path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),['--user-data-dir='+path.join(dir,'profile'),'--no-first-run','--disable-background-networking','--force-renderer-accessibility','--disable-features=UiaProvider','--app='+pathToFileURL(html).href],{windowsHide:false,stdio:'ignore'}))
}
run().catch(e=>{report.error=e.stdout?.toString()||e.message;save();process.exitCode=1})











