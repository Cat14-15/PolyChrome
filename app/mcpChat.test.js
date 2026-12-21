'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { run } = require('./mcpChat');

const tools = [{ server: 'n', serverName: 'Notion', name: 'search', description: '페이지 검색', inputSchema: { properties: { query: { type: 'string' } }, required: ['query'] } }];
const mk = (script) => { let i = 0; const seen = []; return { model: async (_s, d) => { seen.push(d); return script[i++] || { action: 'none' }; }, seen }; };

test('연결한 서비스: 도구가 필요 없으면 null(일반 대화로), 필요하면 승인 뒤 부르고 결과로 답한다', async () => {
  const calls = [];
  const mcp = { tools: async () => tools, call: async (s, n, a) => { calls.push([s, n, a]); return { text: '결과: 회의록 3개', isError: false }; } };
  const a = mk([{ action: 'none' }]); assert.strictEqual(await run({ question: '안녕', model: a.model, mcp, approve: async () => true }), null);
  const b = mk([{ action: 'call', tool: 'n|search', args: { query: '회의록' } }, { action: 'answer', text: '회의록이 3개 있어요.' }]);
  const asked = []; const r = await run({ question: '노션에서 회의록 찾아줘', model: b.model, mcp, approve: async (t, w) => { asked.push(t + '|' + w); return true; } });
  assert.strictEqual(r.text, '회의록이 3개 있어요.'); assert.deepStrictEqual(calls, [['n', 'search', { query: '회의록' }]]); assert.ok(asked[0].startsWith('Notion · search')); assert.ok(b.seen[1].steps[0].result.includes('회의록 3개'));
  const c = mk([{ action: 'call', tool: 'n|search', args: { query: 'x' } }]); calls.length = 0;
  assert.strictEqual((await run({ question: 'q', model: c.model, mcp, approve: async () => false })).text, '승인하지 않아 멈췄어요.'); assert.strictEqual(calls.length, 0);
  const d = mk([{ action: 'call', tool: 'n|nope', args: {} }, { action: 'answer', text: '없는 도구라 못 했어요' }]); assert.strictEqual((await run({ question: 'q', model: d.model, mcp, approve: async () => true })).text, '없는 도구라 못 했어요'); assert.strictEqual(calls.length, 0);
  assert.strictEqual(await run({ question: 'q', model: a.model, mcp: { tools: async () => [], call: async () => ({}) }, approve: async () => true }), null);
});

test('읽기 전용 도구는 승인 없이, 도구가 많으면 골라서 넘긴다', async () => {
  const { run } = require('./mcpChat');
  const tools = Array.from({ length: 60 }, (_, i) => ({ server: 's', serverName: 'S', name: 't' + i, description: 'd', inputSchema: {}, readOnly: i === 3 }));
  let asked = 0, seen = null, n = 0;
  const model = async (sys, data) => { if (data.tools[0] && data.tools[0].d !== undefined) { seen = data.tools.length; return { ids: ['s|t3', 's|t4'] }; } n++; return n === 1 ? { action: 'call', tool: 's|t3', args: {} } : { action: 'answer', text: '끝' }; };
  const r = await run({ question: 'q', model, mcp: { tools: async () => tools, call: async () => ({ text: 'ok' }) }, approve: async () => { asked++; return true; } });
  assert.strictEqual(r.text, '끝'); assert.strictEqual(asked, 0); assert.strictEqual(seen, 60);
});

test('Figma 링크 안의 Notino·Notion 페이지는 다른 서비스에 검색하지 않는다', async () => {
  const figma = { server:'f', serverName:'Figma', name:'get_figma_data', readOnly:true };
  const catalog = [...Array(65).fill(tools[0]), figma, {...figma,name:'create_frame',readOnly:false}];
  for (const page of ['Notino','Notion','노션']) {
    const calls = [];
    const r = await run({
      question:'https://www.figma.com/design/abc123/CELNUA?node-id=2-4 '+page+' 페이지에 카드 만들어줘',
      mcp:{tools:async()=>catalog, call:async (...args)=>{calls.push(args);return {text:page}}},
      model:async (_,ctx)=>{
        assert.deepStrictEqual(ctx.tools.map(t=>t.service),['Figma','Figma']);
        if(!ctx.steps.length)return {action:'call',tool:'n|search'};
        if(ctx.steps.length===1)return {action:'call',tool:'f|get_figma_data',args:{fileKey:ctx.figma.fileKey}};
        return {action:'answer',text:'조회만 가능'};
      }
    });
    assert.deepStrictEqual(calls,[['f','get_figma_data',{fileKey:'abc123'}]]);
    assert.strictEqual(r.text,'조회만 가능');
  }
});
test('Figma 미연결 시 노션으로 우회하지 않고 명시적인 서비스 간 이동은 허용한다',async()=>{
  const mcp={tools:async()=>tools};
  const question='https://figma.com/design/key/demo 페이지';
  assert.match((await run({question,mcp})).text,/Figma 연결/);
  assert.strictEqual(await run({question:question+'를 Notion으로 옮겨줘',mcp,model:async()=>({action:'none'})}),null);
});

test('조회 전용 Figma 연결은 편집 가능하다고 안내하지 않는다',async()=>{
  let note;
  const result=await run({question:'https://figma.com/design/abc/demo Notino 페이지에 카드 만들어줘',
    mcp:{tools:async()=>[{server:'f',serverName:'Figma',name:'get_figma_data'}]},
    onCatalog:n=>note=n});
  assert.match(note,/Figma.*get_figma_data/);
  assert.match(result.text,/현재 연결된 Figma/);
});
test('편집 도구가 있으면 첫 거절 뒤 파일 확인 및 승인 후 변경',async()=>{
  const calls=[];
  const items=['get_figma_data','create_frame'].map(name=>({name,server:'f',serverName:'Figma',readOnly:name==='get_figma_data'}));
  let n=0;
  await run({question:'https://figma.com/design/abc/demo Notino 페이지에 카드 만들어줘',
    mcp:{tools:async()=>items,call:async(s,name)=>{calls.push(name);return {text:'ok'}}},
    approve:async()=>{calls.push('approval');return true},
    model:async()=>[{action:'none'},{action:'call',tool:'f|get_figma_data'},{action:'call',tool:'f|create_frame'},{action:'answer',text:'완료'}][n++]});
  assert.deepStrictEqual(calls,['get_figma_data','approval','create_frame']);
});
