'use strict'
const {spawn}=require('node:child_process')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {setTimeout:wait}=require('node:timers/promises')

function request(text){
 const m=String(text).match(/^(?:크롬|chrome)\s*(?:에서|으로)?\s+(https?:\/\/[^\s]+)\s+(.+)$/i)
 if(!m)return null
 if(/취소|중단|멈춰|하지\s*마|지\s*말|지\s*마|하지\s*않|금지|방법|어떻게|\b(?:not|stop|never|cancel|don't|skip)\b/i.test(m[2]))return null
 try{
  const u=new URL(m[1])
  if(u.username||u.password||!/(?:열어|열고|확인해|체크해|입력해|눌러|클릭해|\b(?:open|click|type|check)\b)/i.test(m[2]))return null
  return u.href
 }catch{return null}
}

// Runs only inside the isolated world of this task's new tab.
function form(req,origin){
 if(location.origin!==origin||window!==top)throw Error('origin')
 const mem=globalThis.__pcState??={ids:new WeakMap(),seq:0}
 const nodes=document.querySelectorAll('input,textarea,button,select,option,[role=button],h1,h2,p,output,[role=status]')
 const out=[]
 for(const e of nodes){
  if(out.length>=90)break
  const owner=e.tagName==='OPTION'?e.parentElement:e
  if(!owner?.getClientRects().length||owner.disabled||e.disabled||getComputedStyle(owner).visibility!=='visible'||e.closest('[hidden],[inert],[aria-hidden=true]'))continue
  const t=e.tagName,kind=e.type
  const name=(e.getAttribute('aria-label')||e.labels?.[0]?.innerText||e.innerText||e.placeholder||'').trim().slice(0,100)
  let role='Text',ops=[],state={}
  if(t==='INPUT'||t==='TEXTAREA'){
   if(kind==='checkbox'){role='CheckBox';ops=['toggle'];state.toggle=e.checked?'On':'Off'}
   else if(['text','search','textarea'].includes(kind)&&!e.readOnly&&!/password|card|otp|비밀번호|인증번호/i.test(name+' '+e.autocomplete)){
    role='Edit';ops=['type']
   }else continue
  }else if(t==='BUTTON'||e.getAttribute('role')==='button'){
   role='Button'
   if(!(e.form&&kind==='submit'))ops=['click']
  }else if(t==='OPTION'){role='ListItem';ops=['select'];state.selected=e.selected}
  if(!name)continue
  if(!mem.ids.has(e))mem.ids.set(e,String(++mem.seq))
  const id=mem.ids.get(e)
  if(req.verifyId===id&&role==='Edit')state.matches=e.value===req.expectedText
  if(req.action&&req.id===id){
   if(name!==req.name||role!==req.role||!ops.includes(req.action)||JSON.stringify(state)!==JSON.stringify(req.before))throw Error('changed')
   if(req.action==='type'){
    e.focus();e.value=req.text
    for(const type of ['input','change'])e.dispatchEvent(new Event(type,{bubbles:true}))
   }else if(req.action==='select'){
    e.selected=true;owner.dispatchEvent(new Event('change',{bubbles:true}))
   }else e.click()
   return {ok:true}
  }
  out.push({id,name,role,ops,state,document:req.document})
 }
 if(req.action)throw Error('stale')
 return out
}

async function run(ctx,url,desktop){
 const {signal,approve}=ctx
 const u=new URL(url)
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('웹 주소를 확인하세요.')
 if(!await approve('별도 Chrome 창 열기',url+' · 임시 프로필을 사용하며 작업이 끝나면 창을 닫습니다.'))return {text:'취소했어요.'}
 signal.throwIfAborted()
 const bin=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean).map(p=>path.join(p,'Google/Chrome/Application/chrome.exe')).find(p=>fs.existsSync(p))
 if(!bin)throw Error('Chrome을 찾지 못했어요.')
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc-chrome-'))
 const child=spawn(bin,['--user-data-dir='+dir,'--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-pipe','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']})
 const pending=new Map()
 let id=0,buf='',sessionId,ended=false
 function shutdown(){
  ended=true
  for(const p of pending.values())p.reject(Error('Chrome 연결이 종료됐어요.'))
  pending.clear()
 }
 child.once('error',shutdown);child.once('exit',shutdown)
 child.stdio[3].on('error',shutdown);child.stdio[4].on('error',shutdown)
 signal.addEventListener('abort',shutdown,{once:true})
 child.stdio[4].setEncoding('utf8').on('data',chunk=>{
  buf+=chunk
  const lines=buf.split('\0');buf=lines.pop()
  for(const line of lines){
   let msg
   try{msg=JSON.parse(line)}catch{shutdown();return}
   const p=pending.get(msg.id)
   if(!p)continue
   pending.delete(msg.id)
   if(msg.error)p.reject(Error(p.method+' · Chrome이 요청을 거절했습니다.'))
   else p.resolve(msg.result)
  }
 })
 function call(method,params={}){
  signal.throwIfAborted()
  if(ended)throw Error('Chrome 연결 종료')
  const key=++id
  let timer
  return new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error(method+' 시간 초과')),12000)
   pending.set(key,{method,resolve,reject})
   child.stdio[3].write(JSON.stringify({id:key,sessionId,method,params})+'\0')
  }).finally(()=>{clearTimeout(timer);pending.delete(key)})
 }
 try{
  const {targetId}=await call('Target.createTarget',{url:'about:blank'})
  sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
  const nav=await call('Page.navigate',{url:u.href})
  if(nav.errorText)throw Error('페이지를 열지 못했어요.')
  let frame
  for(let n=0;n<80;n++){
   frame=(await call('Page.getFrameTree')).frameTree.frame
   if(frame.loaderId===nav.loaderId&&frame.url!=='about:blank')break
   await wait(100,undefined,{signal})
  }
  if(frame.loaderId!==nav.loaderId||new URL(frame.url).origin!==u.origin)throw Error('대상 페이지가 변경되었습니다.')
  const {executionContextId:contextId}=await call('Page.createIsolatedWorld',{frameId:frame.id,worldName:'PolyChromeForm'})
  const read=async req=>{
   if(!req.window)return [{id:targetId,app:'chrome',title:u.href}]
   if(req.window!==targetId||req.document&&req.document!==frame.loaderId)throw Error('탭이 바뀌었습니다.')
   const expression='('+form.toString()+')('+JSON.stringify({...req,document:frame.loaderId})+','+JSON.stringify(u.origin)+')'
   const res=await call('Runtime.evaluate',{expression,contextId,returnByValue:true})
   if(res.exceptionDetails)throw Error('페이지 또는 요소가 바뀌어 중단했습니다.')
   return res.result.value
  }
  await wait(350,undefined,{signal})
  const steps=require('./acta').formPlan(ctx.question.replace(/^.*?https?:\/\/\S+\s+/i,''))
  const model=async(prompt,data)=>{
   if(data.windows)return {index:0}
   if(!steps)return ctx.model(prompt,data)
   const step=steps[data.history.length]
   if(!step)return {action:'done',summary:steps.length+'개 동작의 결과를 확인했습니다.'}
   const matches=data.screen.map(([role,name,ops,state],index)=>({name,ops,state,index}))
     .filter(el=>el.name===step.name&&el.ops.includes(step.action))
   if(matches.length!==1)return {action:'blocked',summary:'대상 항목을 하나로 특정할 수 없습니다.'}
   if(step.action==='toggle'&&matches[0].state.toggle!=='Off')return {action:'blocked',summary:'이미 체크된 항목입니다.'}
   return {...step,index:matches[0].index}
  }
  return await desktop({...ctx,read,model})
 }finally{
  signal.removeEventListener('abort',shutdown)
  if(!ended)child.stdio[3].write(JSON.stringify({id:++id,method:'Browser.close'})+'\0')
  shutdown()
  if(child.exitCode===null)await new Promise(resolve=>{const t=setTimeout(()=>{child.kill();resolve()},2000);child.once('exit',()=>{clearTimeout(t);resolve()})})
  if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('pc-chrome-'))fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
 }
}
module.exports={request,run}
