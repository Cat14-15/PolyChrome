const {app,BrowserWindow}=require('electron')
const {observe}=require('../../app/screenStream')
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'pc130stream-')))
const report={}
async function run(){
 const w=new BrowserWindow({show:false,width:800,height:450,useContentSize:true,webPreferences:{backgroundThrottling:false}})
 await w.loadURL('data:text/html,<style>body{margin:0;background:black}div{width:96px;height:64px;position:absolute;left:128px;top:96px}</style><div></div>')
 const wc=w.webContents
 const capture=()=>wc.capturePage()
 const ratio=await wc.executeJavaScript('devicePixelRatio')
 await new Promise(r=>setTimeout(r,300))
 const expected=[],latencies=[]
 let pending,wrong=0,first,step=0,timer,draw
 const issue=()=>{
  const x=step<6?128:step<10?352:192
  const color=step%2?'black':'white'
  pending={x:(x+48)*ratio,y:128*ratio,at:performance.now()}
  expected.push(pending)
  draw=wc.executeJavaScript("document.querySelector('div').style.cssText='left:"+x+"px;background:"+color+"'")
  step++
 }
 const controller=new AbortController()
 const diff=await observe({capture,signal:controller.signal,duration:3600,
  onFrame(n){
   if(n===1){first=performance.now();timer=setTimeout(issue,46)}
  },
  onChange(regions){
   if(!pending||!regions.some(r=>pending.x>=r.x&&pending.x<r.x+r.w&&pending.y>=r.y&&pending.y<r.y+r.h)){wrong++;return}
   latencies.push(performance.now()-pending.at)
   pending=null
   if(step<12)timer=setTimeout(issue,30+(step*37)%120)
  }
 })
 clearTimeout(timer)
 await draw
 const times=latencies.slice().sort((a,b)=>a-b)
 const {history,...stats}=diff.stats
 report.run={...stats,ratio,issued:expected.length,correct:times.length,wrong,latencies,p50:times[Math.ceil(times.length/2)-1],p95:times[Math.ceil(.95*times.length)-1],under200:times.filter(x=>x<=200).length,elapsed:performance.now()-first}
 assert.equal(times.length,12);assert.equal(wrong,0)
 assert.equal(history.length,12)
 const end=diff.crops[1].toBitmap();assert.ok(diff.crops[0].toBitmap().some((x,i)=>i%4!==3&&x!==end[i]))
 const still=await observe({capture,signal:controller.signal,duration:550})
 report.still=still.stats.changes
 assert.equal(report.still,0)
 const positions=[128,160,192,224,256,288,320,320,288,256,224,192]
 let detected=0,extra=0
 const motion=await observe({capture,signal:controller.signal,duration:3200,onFrame(n,regions){
  if(n%2===1 && positions[(n-1)/2]!==undefined){
   const left=positions[(n-1)/2]
   draw=wc.executeJavaScript("document.querySelector('div').style.cssText='left:"+left+"px;background:white'")
  }
  if(n%2===0 && n<=24){
   const i=n/2-1
   if(positions[i]!==positions[i-1]&&regions.length)detected++
   else if(regions.length)extra++
  }else if(regions.length)extra++
 }})
 await draw
 report.motion={detected,extra,expected:11,frames:motion.stats.frames,trackerFrames:motion.stats.history.filter(x=>x.tracks.length).length}
 assert.ok(motion.stats.frames>=24)
 assert.equal(detected,11)
 assert.equal(extra,0)
 let count=0
 await assert.rejects(observe({capture,signal:controller.signal,onFrame(){if(++count===2)controller.abort()}}),{name:'AbortError'})
 report.cancelledAt=count
 assert.equal(count,2)
 report.pass=true
}
app.whenReady().then(()=>run().catch(e=>report.error=e.stack).finally(()=>{
 fs.writeFileSync(path.join(__dirname,'g130stream.json'),JSON.stringify(report,null,2));app.quit()
}))

