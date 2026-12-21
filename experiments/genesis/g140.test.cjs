const test=require('node:test'),assert=require('node:assert/strict')
const {create,prepare}=require('../../app/renderer/intervention')
const wait=require('timers/promises').setTimeout
test('stop cancels scheduled send, preserves order and chat boundary',async()=>{
 const c=create(),chat={},q=[{text:'third',files:['a']}],sent=[]
 c.schedule(chat,{text:'first',files:[]},s=>sent.push(s))
 assert.equal(c.pause(chat,q,{text:'second',files:[]},['fourth']),4)
 await wait(10)
 assert.deepEqual(sent,[])
 assert.equal(c.resume({},q),null)
 assert.equal(c.resume(chat,q).text,'first')
 assert.deepEqual(q.map(x=>x.text),['second','third','fourth'])
 assert.deepEqual(q[1].files,['a'])
 assert.equal(c.resume(chat,q),null)
})
test('parallel input preparation',async()=>{
 let started=false
 const audio={stop:async()=>{await wait(40);assert.ok(started);return 'wav'}}
 const app={hasFolder:()=>true,files:async()=>{started=true;await wait(60);return ['main.js']}}
 const t=performance.now()
 assert.deepEqual(await prepare(audio,app),['wav',['main.js']])
 console.log('parallel ms',Math.round(performance.now()-t))
})
test('file lookup failure keeps recording',async()=>{
 assert.deepEqual(await prepare({stop:()=>42},{hasFolder:()=>true,files:()=>{throw Error()}}),[42,[]])
})
test('stalled lookup cannot block transcription',async()=>{
 assert.deepEqual(await prepare({stop:()=>42},{hasFolder:()=>true,files:()=>new Promise(()=>{})}),[42,[]])
})
test('normal queue sends once',async()=>{
 const c=create(),out=[]
 c.schedule({},{text:'yes',files:[]},x=>out.push(x))
 await wait(10)
 assert.deepEqual(out,['yes'])
})
