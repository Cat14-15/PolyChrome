'use strict';
// One Figma connection. Keep REST reads available even when Desktop Bridge is offline.
const props = fields => ({type:'object',properties:Object.fromEntries(fields.map(k=>[k,{type:'string'}])),required:fields.slice(0,2)});
const tools = [
  {name:'inspect_canvas',readOnly:true,description:'링크한 Figma 파일의 페이지 목록과 지정한 페이지의 레이어 ID를 읽습니다.',inputSchema:{...props(['fileKey','page']),required:['fileKey']}},
  {name:'add_card',description:'기존 페이지에 제목과 본문이 있는 편집 가능한 새 카드를 추가합니다.',inputSchema:props(['fileKey','page','title','body'])},
  {name:'edit_layer',description:'조회한 페이지의 기존 레이어를 수정합니다. text는 텍스트, name은 레이어 이름, color는 #RRGGBB 채우기입니다.',inputSchema:{...props(['fileKey','page','nodeId','text','name','color']),required:['fileKey','page','nodeId']}}
];
// Only this fixed routine runs in Figma. All user and model values are JSON data.
async function canvas(op,a){
  const pages=figma.root.children;
  const matches=pages.filter(p=>p.name===a.page);
  if(matches.length!==1){
    if(op!=='inspect_canvas')throw Error('페이지 이름을 정확히 확인하세요.');
    return {pages:pages.map(p=>({id:p.id,name:p.name})),matches:matches.length};
  }
  const page=matches[0];
  await page.loadAsync();
  if(op==='inspect_canvas'){
    const nodes=[];
    function visit(parent){
      for(const n of parent.children){
        if(nodes.length>=120)return;
        nodes.push([n.id,n.name,n.type]);
        if('children' in n)visit(n);
      }
    }
    visit(page);
    return {page:page.name,nodes};
  }
  if(op==='edit_layer'){
    const n=await figma.getNodeByIdAsync(a.nodeId);
    let parent=n;
    while(parent&&parent!==page){if(parent.locked)throw Error('잠긴 레이어입니다.');parent=parent.parent;}
    if(!parent||n===page)throw Error('지정한 페이지에 레이어가 없습니다.');
    if(a.color && !('fills' in n))throw Error('채우기가 없는 레이어입니다.');
    if(a.text!==undefined){
      if(n.type!=='TEXT')throw Error('텍스트 레이어를 지정하세요.');
      const fonts=n.characters?n.getRangeAllFontNames(0,n.characters.length):[n.fontName];
      await Promise.all(fonts.map(f=>figma.loadFontAsync(f)));
      n.characters=a.text;
    }
    if(a.name)n.name=a.name;
    if(a.color)n.fills=[{type:'SOLID',color:figma.util.rgb(a.color)}];
    return {updated:n.id,page:page.name,name:n.name};
  }
  const fonts=await figma.listAvailableFontsAsync();
  const font=fonts.find(f=>/^(Noto Sans KR|Pretendard|Malgun Gothic)$/.test(f.fontName.family)&&f.fontName.style==='Regular');
  const face=font?font.fontName:{family:'Inter',style:'Regular'};
  await figma.loadFontAsync(face);
  const right=page.children.reduce((x,n)=>Math.max(x,n.x+n.width+48),0);
  const frame=figma.createFrame();
  try{
    page.appendChild(frame);
    frame.name=a.title||'카드';frame.resize(336,160);frame.x=right;frame.y=0;
    frame.cornerRadius=20;
    frame.fills=[{type:'SOLID',color:{r:.95,g:.96,b:1}}];
    frame.layoutMode='VERTICAL';frame.primaryAxisSizingMode='AUTO';frame.counterAxisSizingMode='FIXED';
    frame.paddingTop=frame.paddingBottom=frame.paddingLeft=frame.paddingRight=24;frame.itemSpacing=12;
    for(const [str,size] of [[frame.name,22],[a.body||'내용을 입력하세요',15]]){
      const text=figma.createText();frame.appendChild(text);text.fontName=face;text.fontSize=size;
      text.resize(288,24);text.textAutoResize='HEIGHT';text.characters=str;
      text.fills=[{type:'SOLID',color:size===22?{r:.1,g:.13,b:.23}:{r:.32,g:.36,b:.48}}];
    }
    return {created:frame.id,page:page.name,name:frame.name};
  }catch(e){frame.remove();throw e;}
}
function request(op,a){
  if(!tools.some(t=>t.name===op)||!a||typeof a.fileKey!=='string'||!/^[A-Za-z0-9]+$/.test(a.fileKey))throw Error('Figma 파일 키를 확인하세요.');
  if(Object.values(a).some(v=>typeof v!=='string')||JSON.stringify(a).length>4000)throw Error('입력값을 확인하세요.');
  if(op!=='inspect_canvas'&&!a.page)throw Error('페이지 이름이 필요합니다.');
  if(op==='edit_layer'&&(!a.nodeId||(!a.name&&!a.color&&a.text===undefined)||(a.color&&!/^#[a-f0-9]{6}$/i.test(a.color))))throw Error('레이어 ID와 수정값을 확인하세요.');
  return {fileKey:a.fileKey,code:'return await ('+canvas.toString()+')('+JSON.stringify(op)+','+JSON.stringify(a)+');'};
}
function combine(reader,editor){
  const info={tools:[]};
  let ready=false;
  async function checkBridge(fileKey){
    if(!ready)return 'unavailable';
    try{
      const r=await editor.call('figma_list_open_files',{});
      const data=JSON.parse(r.text);
      if(!Array.isArray(data.files))return 'unknown';
      if(!data.files.length)return 'offline';
      if(r.isError)return 'unknown';
      return !fileKey||data.files.some(f=>f.fileKey===fileKey)?'connected':'other';
    }catch{return 'unknown';}
  }
  async function start(){
    const [r,e]=await Promise.allSettled([reader.start(),editor.start()]);
    ready=e.status==='fulfilled'&&e.value.tools.some(t=>t.name==='figma_execute'&&t.inputSchema?.properties?.fileKey);
    if(!ready&&r.status==='rejected')throw r.reason;
    Object.assign(info,r.value||{}, {tools:[...(r.value?.tools||[]),...(ready?tools:[])],editorReady:ready});
    return info;
  }
  return {info,start,checkBridge,running:()=>reader.running()||editor.running(),stop(){reader.stop();editor.stop();},
    async call(name,args){
      if(!tools.some(t=>t.name===name))return reader.call(name,args);
      if(!ready)throw Error('Figma 편집 연결을 확인하세요.');
      return editor.call('figma_execute',request(name,args));
    }};
}
module.exports={combine,request};
