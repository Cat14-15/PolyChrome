'use strict'
const {Worker,isMainThread,parentPort}=require('node:worker_threads')
const {setTimeout:pause}=require('node:timers/promises')
const {tileDeltas,locate}=require('./perception')

if(!isMainThread){
  let tracker,previous,source='baseline'
  try {
    tracker=require('../experiments/genesis/perception/stream/index.cjs').createTracker()
    source='tracker'
  } catch(e) { if(e.code!=='MODULE_NOT_FOUND') source='tracker-error' }
  parentPort.on('message',({pixels,width,height,t})=>{
    if(!previous){previous=pixels;parentPort.postMessage({source});return}
    const tiles=tileDeltas(previous,pixels,width,height)
    previous=pixels
    const result=locate(tiles,width,height)
    // Evaluate the learned path in parallel with the established decision rule.
    let trial
    if(tracker)try{
      trial=tracker.update({t,width,height,tiles})
    }catch{tracker=null;source='tracker-error'}
    parentPort.postMessage({...result,source,trial})
  })
}

function rect({x,y,w,h}){
  return {x,y,width:w,height:h}
}
function same(a,b){
  return a.x===b.x && a.y===b.y && a.w===b.w && a.h===b.h
}
function prepare(image,trial,regions,width,height){
  const predictions=trial?.predictions?.filter(p=>p.confidence>=0.75) || []
  const candidates=predictions.length?predictions:regions
  return candidates.slice(0,2).filter(p=>
    [p.x,p.y,p.w,p.h].every(Number.isInteger)&&p.x>=0&&p.y>=0&&p.w>0&&p.h>0&&
    p.x+p.w<=width&&p.y+p.h<=height&&p.w*p.h<=width*height/4
  ).map(p=>({p,image:image.crop(rect(p))}))
}

async function observe({capture,signal,duration=3000,interval=100,onChange=()=>{},onFrame=()=>{}}){
  const worker=new Worker(__filename)
  let failure
  worker.on('error',e=>{failure=e})
  worker.on('exit',()=>{failure??=new Error('화면 분석 작업이 종료되었습니다.')})
  function analyze(message){
    signal.throwIfAborted()
    if(failure)throw failure
    return new Promise((resolve,reject)=>{
      const finish=(err,value)=>{
        clearTimeout(timeout)
        signal.removeEventListener('abort',cancel)
        worker.off('error',finish)
        worker.off('exit',exit)
        worker.off('message',receive)
        if(err)reject(err)
        else resolve(value)
      }
      const cancel=()=>finish(signal.reason)
      const exit=()=>finish(failure)
      const receive=value=>finish(null,value)
      const timeout=setTimeout(()=>finish(new Error('화면 분석 응답 시간 초과')),3000)
      signal.addEventListener('abort',cancel,{once:true})
      worker.once('error',finish)
      worker.once('exit',exit)
      worker.once('message',receive)
      const {pixels}=message
      try{worker.postMessage(message,pixels.buffer.byteLength===pixels.length?[pixels.buffer]:[])}
      catch(e){finish(e)}
    })
  }
  const stats={frames:0,changes:0,hits:0,discarded:0,trialChanges:0,history:[]}
  let prev,best,cache=[],start,stamp
  try{
    do{
      signal.throwIfAborted()
      const tick=performance.now()
      const image=await capture()
      signal.throwIfAborted()
      if(!image||image.isEmpty())throw Error('화면 캡처 실패')
      const {width,height}=image.getSize()
      if(prev && (width!==prev.getSize().width||height!==prev.getSize().height))throw Error('화면 크기가 변경되었습니다.')
      const pixels=image.toBitmap()
      if(pixels.length!==width*height*4)throw Error('화면 크기와 픽셀 수가 다릅니다.')
      stamp=performance.now()
      start??=stamp
      const result=await analyze({pixels,width,height,t:stamp-start})
      signal.throwIfAborted()
      const {regions=[],score=0,trial,source}=result
      stats.source=source
      stats.frames++
      if(trial?.changed)stats.trialChanges++
      if(regions.length){
        stats.changes++
        onChange(regions,stamp-start)
        stats.history.push({t:Math.round(stamp-start),regions,tracks:trial?.tracks?.slice(0,4)||[]})
        if(!best||score>=best.score){
          const crops=[]
          for(const r of regions){
            const hit=cache.find(c=>same(c.p,r))
            if(hit) {stats.hits++;hit.used=true}
            crops.push(hit?.image||prev.crop(rect(r)),image.crop(rect(r)))
          }
          best={regions,score,crops,t:Math.round(stamp-start)}
        }
      }
      stats.discarded+=cache.filter(c=>!c.used).length
      cache=prepare(image,trial,regions,width,height)
      prev=image
      onFrame(stats.frames,regions,trial)
      const remaining=duration-(performance.now()-start)
      if(remaining<=0)break
      await pause(Math.max(0,Math.min(remaining,interval-(performance.now()-tick))),undefined,{signal})
    }while(performance.now()-start<duration)
    if(stats.frames<2)throw Error('비교할 화면이 부족합니다.')
    return {...(best||{regions:[],crops:[],score:0}),stats}
  }finally{await worker.terminate()}
}
module.exports={observe}
