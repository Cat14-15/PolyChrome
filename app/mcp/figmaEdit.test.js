const {test}=require('node:test');
const assert=require('node:assert/strict');
const {combine,request}=require('./figmaEdit');
const {run}=require('../mcpChat');

test('Figma 단일 연결에서 페이지 확인 후 카드 생성과 기존 텍스트 수정',async()=>{
  const page={name:'Notino',children:[],loadAsync:async()=>{},appendChild(n){this.children.push(n);n.parent=this}};
  const figma={root:{children:[page]},loadFontAsync:async()=>{},listAvailableFontsAsync:async()=>[],
    createFrame:()=>({id:'1:1',children:[],type:'FRAME',appendChild:page.appendChild,resize(w){this.width=w}}),
    createText:()=>({id:'1:2',type:'TEXT',resize(){},getRangeAllFontNames:()=>[]}),
    getNodeByIdAsync:async()=>page.children[0].children[0]};
  const bridge={start:async()=>({tools:[{name:'figma_execute',inputSchema:{properties:{fileKey:{}}}}]}),
    async call(op,args){
      assert.equal(op,'figma_execute');assert.equal(args.fileKey,'ABC');
      const execute=new (Object.getPrototypeOf(async()=>{}).constructor)('figma',args.code);
      return {text:JSON.stringify(await execute(figma))};
    }};
  const c=combine({start:async()=>({tools:[{name:'get_figma_data'}]})},bridge);
  const {tools}=await c.start();
  assert.equal(tools.length,4);
  const mcp={tools:async()=>tools.map(t=>({...t,server:'f',serverName:'Figma'})),call:(_,name,args)=>c.call(name,args)};
  const question='https://figma.com/design/ABC/Example Notino 페이지에 카드 추가';
  const add=approve=>run({question,mcp,approve,model:async(_,ctx)=>({action:'call',tool:ctx.steps.length?'f|add_card':'f|inspect_canvas',args:{page:'Notino',title:'제목'}})});
  await add(async()=>false);assert.equal(page.children.length,0);
  assert.match((await add(async()=>true)).text,/추가했어요/);
  assert.equal(page.children.length,1);
  const args={fileKey:'ABC',page:'Notino',nodeId:'1:2',text:'새 제목'};
  await c.call('edit_layer',args);
  assert.equal(page.children[0].children[0].characters,'새 제목');
  await assert.rejects(c.call('add_card',{...args,page:'Notion'}));
  page.children[0].locked=true;
  await assert.rejects(c.call('edit_layer',args));
  assert.throws(()=>request('figma_execute',args));
});
test('편집 서버 시작 실패 시 파일 조회는 유지',async()=>{
  const c=combine({start:async()=>({tools:[{name:'get_figma_data'}]})},{start:async()=>{throw Error('offline')}});
  const info=await c.start();
  assert.equal(info.editorReady,false);assert.equal(info.tools.length,1);
});

test('Desktop Bridge 미연결과 다른 파일은 모델 실행 전에 안내하고 내부 오류는 숨긴다', async()=>{
  const question='https://figma.com/design/ABC/demo Notino 페이지에 카드 만들어줘';
  const mcp={tools:async()=>['inspect_canvas','add_card'].map(name=>({server:'f',serverName:'Figma',name,readOnly:name==='inspect_canvas'}))};
  for(const state of ['offline','other']){
    mcp.figmaBridge=async(id,key)=>{assert.equal(key,'ABC');return state};
    const r=await run({question,mcp});
    assert.match(r.text,state==='offline'?/데스크톱과 연결되지/:/다른 Figma 파일/);
  }
  mcp.figmaBridge=async()=>'connected';
  mcp.call=async()=>({isError:true,text:'{"_mcp":"figma-console-mcp","error":"Cannot connect to Figma Desktop"}'});
  const r=await run({question,mcp,model:async()=>({action:'call',tool:'f|inspect_canvas'})});
  assert.match(r.text,/Desktop Bridge/);assert.doesNotMatch(r.text,/_mcp|오류|Cannot connect/);
});
test('편집 도구가 있어도 대상 파일의 실제 연결 상태는 별도로 확인한다',async()=>{
  let files=[];
  const c=combine({start:async()=>({tools:[]})},{start:async()=>({tools:[{name:'figma_execute',inputSchema:{properties:{fileKey:{}}}}]}),call:async()=>({text:JSON.stringify({files})})});
  await c.start();
  assert.equal(await c.checkBridge('ABC'),'offline');
  files=[{fileKey:'DEF'}];assert.equal(await c.checkBridge('ABC'),'other');
  files.push({fileKey:'ABC'});assert.equal(await c.checkBridge('ABC'),'connected');
});
