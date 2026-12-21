const fs=require('fs'),path=require('path'),os=require('os'),assert=require('node:assert/strict')
const agent=require('../../app/agent/projectagent'),tools=require('../../app/agent/tools'),route=require('../../app/taskRoute')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc-file-'))
async function run(){
 for(const q of ['test.txt 파일로 저장해줘','test.txt 수정해줘','위 답변을 파일로 저장해줘'])assert.ok(route.fileEdit(q))
 for(const q of ['수정 방법 알려줘','test.txt 수정하지 마','영상 파일로 저장해줘','왜 test.txt 수정해?'])assert.ok(!route.fileEdit(q))
 async function apply(request,reply){
  let prompt,step=0
  const r=await agent.runProjectAgent({folder:dir,request,maxSteps:3,callModel:async m=>{
    prompt=m[0].content
    return {text:step++?'{"final":"완료"}':reply}
  }})
  assert.deepEqual(Object.keys(r.changed),['test.txt'])
  agent.writeProjectFiles(dir,r.changed)
  return prompt
 }
 await apply('test.txt 파일로 저장해줘','NEWFILE: test.txt\n<<<<<<< CONTENT\nalpha\n>>>>>>> END')
 assert.equal(fs.readFileSync(path.join(dir,'test.txt'),'utf8').trim(),'alpha')
 for(let i=0;i<8;i++)fs.writeFileSync(path.join(dir,'other'+i+'.js'),'const unused = 123;\n'.repeat(180))
 const request='test.txt 수정해줘'
 const {files}=agent.readTextProject(dir)
 const sel=tools.selectFiles(files,request,{nTargets:4,ctxTokens:4500})
 const old=[...sel.targets,...sel.context].slice(0,8).map(f=>'// '+f+'\n'+files[f].slice(0,6000)).join('\n\n')
 const prompt=await apply(request,'FILE: test.txt\n<<<<<<< SEARCH\nalpha\n=======\nbeta\n>>>>>>> REPLACE')
 assert.equal(fs.readFileSync(path.join(dir,'test.txt'),'utf8').trim(),'beta')
 assert.ok(!prompt.includes('const unused'))
 const before=prompt.replace('// test.txt\nalpha\n',old)
 console.log('create/edit OK, chars',before.length,prompt.length)
 if(process.argv.includes('--tokens')){
 for(const content of [before,prompt]){
 const t=require('child_process').spawnSync('runtime_b12977_cuda/llama-tokenize.exe',['-m','models/qwen38_22g/Qwen3.8-keep272-00001-of-00003.gguf','--stdin','--ids','--show-count','--offline'],{input:content,encoding:'utf8',windowsHide:true})
 assert.equal(t.status,0,t.stderr.slice(-150))
 console.log(t.stdout.slice(-42),t.stderr.slice(-45))
 }}
}
run()
