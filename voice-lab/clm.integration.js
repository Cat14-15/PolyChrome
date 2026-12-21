'use strict';
const { spawn } = require('child_process');
const path = require('path');
const net = require('net');
const assert = require('assert/strict');
const { prepareContext } = require('./clm');
const ROOT = path.resolve(__dirname, '..');
async function port() { const s=net.createServer(); await new Promise((r)=>s.listen(0,'127.0.0.1',r)); const n=s.address().port; await new Promise((r)=>s.close(r)); return n; }
async function main() {
  const n=await port(), base=`http://127.0.0.1:${n}`;
  const child=spawn(path.join(ROOT,'runtime','llama-server.exe'), ['-m',path.join(ROOT,'models','Qwen3.5-0.8B-Q4_K_M.gguf'),'--host','127.0.0.1','--port',String(n),'-c','2048','-ngl','0','--device','none','--no-webui','--reasoning','off'],{windowsHide:true,stdio:'ignore'});
  try {
    let ready=false;
    for(let i=0;i<120;i++) { if(child.exitCode!==null) throw new Error('server exited'); try { if((await fetch(base+'/health')).ok){ready=true;break;} } catch {} await new Promise(r=>setTimeout(r,500)); }
    if(!ready) throw new Error('server readiness timeout');
    const post=async (url,body)=>{const res=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); if(!res.ok)throw new Error(`${url}: ${res.status} ${await res.text()}`);return res.json();};
    const count=async (messages)=>{const {prompt}=await post('/apply-template',{messages,chat_template_kwargs:{enable_thinking:false}});return (await post('/tokenize',{content:prompt,add_special:false,parse_special:true})).tokens.length;};
    const source=[{role:'system',content:'Answer briefly.'},{role:'user',content:'Remember this exact initial requirement: use C#.'}];
    for(let i=0;i<12;i++)source.push({role:'assistant',content:'Earlier long response '.repeat(35)}, {role:'user',content:`Earlier task ${i} `+'extra text '.repeat(35)});
    source.push({role:'user',content:'Reply with OK.'});
    const before=JSON.stringify(source);const ctx=await prepareContext(source,count,{limit:2048,reserve:64,margin:128});
    assert.ok(ctx.omitted>0);assert.equal(JSON.stringify(source),before);assert.equal(ctx.messages.at(-1).content,'Reply with OK.');
    const reply=await post('/v1/chat/completions',{messages:ctx.messages,max_tokens:32,temperature:0,chat_template_kwargs:{enable_thinking:false}});
    assert.ok(reply.choices?.[0]?.message?.content);assert.equal(reply.usage.prompt_tokens,ctx.promptTokens);
    console.log(JSON.stringify({omitted:ctx.omitted,promptTokens:ctx.promptTokens,reportedPromptTokens:reply.usage.prompt_tokens,reply:reply.choices[0].message.content}));
  } finally { child.kill(); }
}
main().catch((e)=>{console.error(e);process.exitCode=1;});
