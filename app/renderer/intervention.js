'use strict'
;(()=>{
  function create(){
    const paused=new WeakMap()
    let scheduled=null
    function schedule(chat,item,submit){
      const ticket={chat,item}
      scheduled=ticket
      setTimeout(()=>{
        if(scheduled!==ticket)return
        scheduled=null
        submit(item.text,item.files)
      },0)
    }
    function pause(chat,queue,interrupt,later=[]){
      const items=[]
      if(scheduled?.chat===chat){items.push(scheduled.item);scheduled=null}
      if(interrupt)items.push(interrupt)
      items.push(...queue.splice(0),...later.map(text=>({text,files:[]})))
      if(items.length)paused.set(chat,[...(paused.get(chat)||[]),...items])
      return paused.get(chat)?.length||0
    }
    function resume(chat,queue){
      const items=paused.get(chat)
      if(!items)return null
      paused.delete(chat)
      queue.unshift(...items)
      return queue.shift()
    }
    return {schedule,pause,resume}
  }
  async function prepare(recording,app){
    const audio=recording.stop(false)
    const files=Promise.resolve().then(()=>app?.hasFolder?.()?app.files():[]).catch(()=>[])
    let timer
    try{
      const cutoff=new Promise(resolve=>{timer=setTimeout(()=>resolve([]),900)})
      return await Promise.all([audio,Promise.race([files,cutoff])])
    }finally{clearTimeout(timer)}
  }
  if(typeof module!=='undefined')module.exports={create,prepare}
  else window.PolyIntervention={create,prepare}
})()
