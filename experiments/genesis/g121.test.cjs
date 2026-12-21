const {manage,record,context}=require('../../app/renderer/recall')
const store=new Map()
global.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}
const assert=require('node:assert/strict')
const chat={id:'one',folder:'C:/alpha',messages:[]}, next={...chat,id:'two',messages:[]}
const ask=(c=next,q='단풍 작업')=>context(c,[chat,next],q)
function turn(request,answer,error){
 chat.messages.push({role:'user',content:request},{role:'assistant',content:answer,error})
 record(chat)
}
manage(chat,'짧은 답변 꼭 기억해 줘')
turn('단풍 작업 원본 유지','수정 보류',true)
for(let i=0;i<500;i++){
 turn('기타 '+i,'결과'+'.'.repeat(400))
 if(i%50===0)chat.compact={upto:chat.messages.length}
}
assert.match(ask(chat),/단풍 작업 원본 유지/)
assert.match(ask(),/실패/)
assert.match(ask(),/짧은 답변/)
assert.equal(ask({...next,folder:'C:/beta'}),'')
assert.equal(ask({...next,temp:true}),'')
manage({...next,temp:true},'기억 삭제 1')
assert.match(ask(),/짧은 답변/)
manage(next,'기억 수정 1 한국어로')
assert.doesNotMatch(ask(),/짧은 답변/)
assert.match(ask(),/한국어로/)
manage(next,'기억 삭제 1')
assert.doesNotMatch(ask(),/한국어로/)
turn('단풍 비밀번호','민감')
assert.doesNotMatch(ask(),/민감/)
assert.match(manage(next,'기억해 API key = test'),/민감/)
assert.equal(ask(next,'다람쥐'),'')
assert.equal(context(next,[next],'단풍'),'')
assert.ok(chat.messages.at(-3).recall.result.length<=180)
console.log('14 checks passed')
