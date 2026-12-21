'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('fs'),path=require('path');
const {route}=require('./taskRoute');
const {runProjectAgent}=require('./agent/projectagent');
const users=(...a)=>a.map(content=>({role:'user',content}));
test('Windows 경로와 노션 오선택 정정은 로컬 조사',()=>{
  const folder=String.raw`C:\Users\user\Desktop\Data\Project\PolyChrome`;
  const q=folder+' 이거 안에 구조 보고 뭐 있는지 확인해줘';
  assert.equal(route(users(q)).target,folder);
  assert.equal(route(users(q)).inspect,true);
  assert.equal(route(users(q,'에이전트 가져오라고 왜 노션과 피그마 말을 하냐?')).target,folder);
  for(const t of ['왜 amber만 읽어 이 폴더에 뭐 엄청 많을텐데?', '왜 노션을 봐? 지금 연결된 폴더 안에 구조와 내용을 보라니까?', 'tree 명령 출력 붙여넣기']){
    const r=route(users(t),folder);assert.ok(r.inspect&&!r.remote);
  }
  assert.equal(route(users('노션 워크스페이스 폴더 목록 확인해줘'),folder).local,false);
  assert.equal(route(users('app.js 수정해줘'),folder).inspect,false);
});
test('영상 후속 요청은 자료, 길이, 주제를 이어받고 새 질문은 분리',()=>{
  const turns=users('이것들로 소개영상좀 만들어줘.\n\n(첨부 영상 장면 12장)','너가 알아서 하고 음악도 알아서 만들어서 30초 짜리 만들어줘','사진들 보면 주제 안보이니? 공포 게임이잖아.','시작해');
  const r=route(turns,null,true);
  assert.ok(r.video&&r.follow);assert.match(r.request,/공포/);assert.match(r.request,/30초/);assert.doesNotMatch(r.request,/장면/);
  assert.equal(route([...turns,...users('취소해')]).video,false);
  assert.equal(route(users('영상 만드는 방법을 알려줘')).video,false);
});
test('읽기 에이전트는 실제 폴더를 탐색하고 명령 실행과 쓰기를 막는다',async t=>{
  const folder=fs.mkdtempSync(path.join(require('os').tmpdir(),'poly-read-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  fs.mkdirSync(path.join(folder,'amber'));fs.mkdirSync(path.join(folder,'web'));
  fs.writeFileSync(path.join(folder,'web','sample.txt'),'local example');
  const replies=[{tool:'run',args:{command:'echo test'}},{tool:'list',args:{dir:'web'}},{tool:'read',args:{path:'web/sample.txt'}},{final:'확인 완료'}];
  let ran=false;
  const result=await runProjectAgent({folder,readOnly:true,request:'구조를 확인해줘',runCommand(){ran=true},callModel:async()=>({text:JSON.stringify(replies.shift())})});
  assert.equal(ran,false);assert.deepEqual(result.changed,{});assert.match(result.msgs[0].content,/amber\/[\s\S]*web\//);
  assert.ok(result.msgs.some(m=>m.content.includes('local example')));
});

test('Chroma는 현재 Luma 한 개를 사용하고 선택지가 늘면 난도를 반영한다',()=>{
  const {selectModel}=require('./taskRoute');
  const {HEADS}=require('./heads');
  assert.ok(HEADS.luma.file);assert.equal(HEADS.chroma.file,null);
  assert.equal(selectModel('low'),'luma');assert.equal(selectModel('high'),'luma');
  assert.equal(selectModel('high',['luma','other']),'other');
});

test('후속 조사와 단순 설명을 구분하고 외부 서비스 오선택을 차단한다',async()=>{
  const {decide}=require('./taskRoute');
  const question='그 아래에는 뭐가 더 있어?';
  const options={messages:[...users('runtime을 확인해'),{role:'assistant',content:'하위 디렉터리가 있어요.'},...users(question)],question,folder:'project',signal:new AbortController().signal};
  const next=await decide({...options,model:async(_,input)=>{
    assert.equal(input.history.at(-1).role,'assistant');
    return {action:'READ'};
  }});
  assert.ok(next.inspect&&!next.remote);
  const chat=await decide({...options,question:'폴더 구조라는 말의 뜻은?',model:async()=>({action:'CHAT'})});
  assert.ok(!chat.inspect&&!chat.local);
  const blocked=await decide({...options,model:async()=>({action:'SERVICE'})});
  assert.ok(!blocked.remote);
});
test('도구 실패를 다음 판단에 전달하고 다른 도구로 복구한다',async t=>{
  const folder=fs.mkdtempSync(path.join(require('os').tmpdir(),'poly-replan-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  fs.writeFileSync(path.join(folder,'ok.txt'),'found');
  let n=0;
  const result=await runProjectAgent({folder,readOnly:true,request:'파일 조사',maxSteps:3,callModel:async msgs=>{
    const obs=msgs.at(-1).content;
    if(n===1)assert.match(obs,/failed[\s\S]*남은 단계 2/);
    if(n===2)assert.match(obs,/ok.txt[\s\S]*남은 단계 1/);
    return {text:JSON.stringify([{tool:'read',args:{path:'missing.txt'}},{tool:'list',args:{}},{final:'ok.txt'}][n++])};
  }});
  assert.equal(result.final,'ok.txt');
});
