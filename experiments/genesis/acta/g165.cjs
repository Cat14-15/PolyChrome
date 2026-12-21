const {desktop}=require('../../../app/screenAgent')
const chrome=require('../../../app/chromeForm')
const fs=require('fs'),http=require('http'),path=require('path')
const fixture=fs.readFileSync(path.join(__dirname,'g150.cjs'),'utf8').split('fs.writeFileSync(html,`')[1].split('`)')[0].replace('${title}','Acta test')
const report={}
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture)})
server.listen(0,'127.0.0.1',async()=>{
 const url='http://127.0.0.1:'+server.address().port+'/'
 const question='크롬에서 '+url+' 열고 "Label"에 "Cobalt" 입력해, "Preview" 체크해, "Render" 클릭해 → "Ready"'
 const start=performance.now()
 try{
 const plan=require('../../../app/acta').formPlan(question.split(' 열고 ')[1])
 report.plan=plan.map(p=>p.action)
 const ctx={question,signal:AbortSignal.timeout(40000),status:()=>{},approve:async()=>true,
 model:async()=>{throw Error('unexpected fallback')}}
 report.result=await chrome.run(ctx,chrome.request(question),desktop);report.pass=report.result.text.includes("3개 동작")
 }catch(e){report.error=String(e)}
 finally{report.ms=performance.now()-start;server.close();fs.writeFileSync(path.join(__dirname,'g165.json'),JSON.stringify(report,null,1));console.log(report.pass,report.error,report.ms)}
})

