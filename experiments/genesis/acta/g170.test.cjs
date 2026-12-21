const test=require('node:test'),assert=require('node:assert/strict')
const {request,run}=require('../../../app/chromeForm'),{formPlan,load}=require('../../../app/acta')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {inspect}=require('../../../app/projectCheck')
test('URL and intent',()=>{
 assert.equal(request('크롬에서 https://example.org 열고 확인해'),'https://example.org/')
 for(const x of ['file:///test','https://u:p@example.org','javascript:abc'])assert.equal(request('크롬에서 '+x+' 열어줘'),null)
 assert.equal(request('크롬에서 https://example.org 열고 누르지 마'),null)
})
test('reject before browser launch',async()=>{
 const result=await run({signal:new AbortController().signal,approve:async()=>false},'https://example.org/',()=>assert.fail())
 assert.match(result.text,/취소/)
})
test('only explicit named actions can activate local plan',()=>{
 assert.equal(formPlan('"A" 체크해, 중단'),null)
 assert.equal(formPlan('"A" 클릭해'),null)
 assert.deepEqual(formPlan('"A" 체크해, "B" 클릭해 → "완료"').map(x=>x.action),['toggle','click'])
})
test('quantized policy matches original class and confidence gate',()=>{
 const options=require('./g152-replay.json'),model=load(),base=require('./g154.cjs').create(options)
 const texts=[...new Set([...Object.values(require('./g156.json')),...Object.values(require('./g151.json').holdout),...Object.values(require('./tasks.cjs')).flat()].flatMap(t=>t.split('|')))]
 assert.equal(texts.length,284)
 for(const t of texts){
  const a=base.infer(t),b=model.infer(t)
  assert.equal(options.labels[a.indexOf(Math.max(...a))],b.action)
  assert.equal(Math.max(...a)>=.8,b.confidence>=.8)
 }
})
test('Godot path verification',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc-godot-'))
 fs.writeFileSync(path.join(dir,'project.godot'),'[application]\nrun/main_scene="res://test.tscn"')
 assert.match(inspect(dir),/파일 미확인/)
 fs.writeFileSync(path.join(dir,'test.tscn'),'[gd_scene format=3]')
 assert.match(inspect(dir),/파일 확인/)
 fs.writeFileSync(path.join(dir,'project.godot'),'run/main_scene="res://../../outside"')
 assert.match(inspect(dir),/파일 미확인/)
})
