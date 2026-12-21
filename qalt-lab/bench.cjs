const {HEADS:{violet:h}}=require('../voice-lab/heads');
const {spawn,execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'), {once}=require('node:events');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const gpu=()=>Number(execFileSync('nvidia-smi',['-i','0','--query-gpu=memory.free','--format=csv,noheader,nounits'],{windowsHide:true}).toString().trim());
function colorFrame(rgb){
  const {crc32,deflateSync}=require('node:zlib');
  const u=x=>{const b=Buffer.alloc(4);b.writeUInt32BE(x);return b};
  function chunk(name,b){
    const data=Buffer.concat([Buffer.from(name),b]);
    return Buffer.concat([u(b.length),data,u(crc32(data))]);
  }
  const row=Buffer.concat([Buffer.from([0]),Buffer.alloc(384*3,Buffer.from(rgb))]);
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([u(384),u(384),Buffer.from([8,2,0,0,0])])),chunk('IDAT',deflateSync(Buffer.concat(Array(384).fill(row)))),chunk('IEND',Buffer.alloc(0))]);
  return {type:'image_url',image_url:{url:'data:image/png;base64,'+png.toString('base64')}};
}
async function run(n){
  if(!h.file.includes('Qwen4-35B')||![28,30,32,36].includes(n))throw Error('profile');
  const extra=h.extraArgs.slice();extra[extra.indexOf('-ncmoe')+1]=String(n);
  const cache=Number(process.env.EXPERT_CACHE||0);
  if(![0,256,512,768].includes(cache))throw Error('cache size');
  if(cache)extra.push('--moe-cache-mib',String(cache),'--moe-cache-cpu-share','0.5');
  const sleepTest=process.env.TEST_IDLE==='1';
  if(sleepTest)extra.push('--sleep-idle-seconds','8');
  const tag=n+(cache?'-cache'+cache:'')+(sleepTest?'-idle':'');
  const port=await new Promise((resolve,reject)=>{
    const s=require('net').createServer().on('error',reject);
    s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))});
  });
  const base='http://127.0.0.1:'+port;
  const before=gpu(),fd=fs.openSync(path.join(__dirname,'bench-'+tag+'.log'),'w');
  const start=Date.now();
  const p=spawn(h.server,['-m',h.file,'--host','127.0.0.1','--port',String(port),'-c','20480','-ngl','99','--fit','off','--no-webui','--reasoning','off',...extra,'-np','1','--device','CUDA0'],{windowsHide:true,stdio:['ignore',fd,fd]});
  fs.closeSync(fd);
  const done=once(p,'close');
  try{
    for(;;){
      if(p.exitCode!==null||Date.now()-start>150000)throw Error('startup '+n);
      if(await fetch(base+'/health',{signal:AbortSignal.timeout(1500)}).then(r=>r.ok).catch(()=>false))break;
      await pause(500);
    }
    const readyMs=Date.now()-start,free=gpu(),samples=[];
    for(const prompt of ['2+3=','Write a C# function to reverse a string.','List three Korean cities.','Explain what a stack is.']){
      const r=await fetch(base+'/completion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,temperature:0,n_predict:48,seed:42,cache_prompt:false}),signal:AbortSignal.timeout(90000)});
      const j=await r.json();
      if(!r.ok||!j.content||!j.timings?.predicted_per_second)throw Error(JSON.stringify(j).slice(0,160));
      samples.push({prompt,text:j.content,tps:j.timings.predicted_per_second});
    }
    const report={n,cache,readyMs,before,free,after:gpu(),samples};
    if(process.env.VISION==='1'){
      report.vision=[];
      for(const frames of [[[255,0,0]],[[0,0,255],[255,0,0]]]){
        const content=[...frames.map(colorFrame),{type:'text',text:'Name the solid color of each image in order, in English. Only give the color names.'}];
        const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'user',content}],temperature:0,max_tokens:96,chat_template_kwargs:{enable_thinking:false,reasoning_effort:'off'}}),signal:AbortSignal.timeout(90000)});
        const j=await r.json();
        if(!r.ok)throw Error(j.error?.message||String(r.status));
        report.vision.push(j.choices[0].message.content);
      }
      report.afterVision=gpu();
      console.log(report.vision,report.afterVision);
    }
    if(sleepTest){
      await pause(12500);
      report.asleep=gpu();
      const startWake=Date.now();
      const r=await fetch(base+'/completion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:'2+3=',temperature:0,n_predict:5}),signal:AbortSignal.timeout(120000)});
      const j=await r.json();
      report.wake={ms:Date.now()-startWake,text:j.content,free:gpu()};
      console.log(report.asleep,report.wake);
      if(!r.ok||!j.content?.trim().startsWith('5'))throw Error('wake failure');
    }
    fs.writeFileSync(path.join(__dirname,'bench-'+tag+(report.vision?'-vision':'')+'.json'),JSON.stringify(report,null,2));
    console.log(n,readyMs,before,free,report.after,samples.map(s=>s.tps.toFixed(2)));
  }finally{if(p.exitCode===null)p.kill();await done;}
}
(async()=>{for(const n of process.argv.slice(2)){await run(Number(n));await pause(1500)}})().catch(e=>{console.error(e);process.exitCode=1});
