'use strict';
const { crc32 } = require('node:zlib');
const { luma: w, router: r, table } = require('./genesis-weights.json');
const labels = { A:'컷 · 길이 조절', B:'자막 · 글자 편집', C:'오디오 · 음성 편집', D:'저장 · 내보내기' };
const dot = (a,b) => a.reduce((s,v,i) => s + v*b[i],0);
const linear = (x,k) => w[k+'.weight'].map((a,i)=>dot(a,x)+w[k+'.bias'][i]);
const sum = (rows,weights) => rows[0].map((_,i)=>rows.reduce((v,row,j)=>v+row[i]*weights[j],0));
const softmax = x => {
  const max=Math.max(...x), a=x.map(v=>Math.exp(v-max)), total=a.reduce((s,v)=>s+v,0);
  return a.map(v=>v/total);
};
const argmax = x => 'ABCD'[x.indexOf(Math.max(...x))];
function luma(text) {
  const rows=[];
  for(const clause of text.toLowerCase().split(/\s+(?:and|but)\s+|[,.;!?]|(?<=두고)\s+|(?<=말고)\s+|(?<=하고)\s+/u)){
    const words=clause.match(/[a-z0-9가-힣]+/g);
    if(!words) continue;
    const embeddings=words.map(word=>{
      const s='^'+word+'$', parts=[];
      for(const k of [2,3]) for(let i=0;i+k<=s.length && parts.length<20;i++)
        parts.push(w['emb.weight'][1+crc32(Buffer.from(s.slice(i,i+k)))%1024]);
      return sum(parts,parts.map(()=>1/Math.sqrt(parts.length)));
    });
    const mean=sum(embeddings,embeddings.map(()=>1/words.length));
    for(const x of embeddings) rows.push(x.concat(mean));
  }
  if(!rows.length) return null;
  const pooled=sum(rows,softmax(rows.map(x=>linear(x,'gate')[0])));
  return argmax(linear(linear(pooled,'head.0').map(Math.tanh),'head.2'));
}
function local(text){
  const s=text.toLowerCase().replaceAll(' ','');
  const grams=new Set();
  for(const n of [2,3,4]) for(let i=0;i+n<=s.length;i++) grams.add(s.slice(i,i+n));
  const votes=[...grams].filter(g=>Object.hasOwn(table,g)).map(g=>table[g]);
  if(votes.length<2 || new Set(votes).size!==1) return null;
  const x=r.vocab.map(g=>Number(grams.has(g)));
  const norm=Math.max(1,Math.sqrt(dot(x,x)));
  const h=sum(r.a,x.map(v=>v/norm)).map(Math.tanh);
  const p=softmax(sum(r.b,h));
  const code=argmax(p);
  if(code!=='ABCD'[votes[0]]) return null;
  if(Math.max(...p)>=.98) return code;
  const q=softmax(sum(r.v,sum(r.u,h).map(Math.tanh)));
  return Math.max(...q)>=.95 && argmax(q)===code ? code : null;
}
const memo=new Map();
async function classify(id,raw,fallback,incognito=false,verify=false){
  const text=raw.trim();
  if(!/[a-z0-9가-힣]/i.test(text)||text.length>512) throw Error('한국어나 영어로 영상 편집 요청 한 가지를 512자 이내로 입력해 주세요.');
  let code,source;
  if(id==='luma'){code=luma(text);source='Luma 100';}
  else if(!incognito && memo.has(text)){code=memo.get(text);source='Chroma · 이전 분류';}
  else{
    code=verify ? null : local(text);
    source='Chroma · 소형 분류기';
    if(!code){
      source='Chroma · keep256';
      code=await fallback('다음 영상 편집 요청에서 사용자가 원하는 작업을 하나만 분류하세요. A는 영상 길이 조절과 구간 자르기, B는 자막과 글자 편집, C는 음악과 음성 편집, D는 파일 저장 및 내보내기입니다. 설명 없이 해당하는 영어 대문자 한 글자만 출력하세요.\n'+text);
    }
    if(!incognito && Object.hasOwn(labels,code)){
      memo.set(text,code);
      if(memo.size>128) memo.delete(memo.keys().next().value);
    }
  }
  if(!Object.hasOwn(labels,code))throw Error('편집 유형을 분류하지 못했어요. 요청을 한 가지씩 입력해 주세요.');
  return {code,source,text:'**'+labels[code]+'**\n\n'+source+'에서 요청을 분류했습니다. 영상 파일은 변경하지 않았습니다.'};
}
module.exports={classify,local,luma};
function quickRequest(text,p) {
  if(p.headId!=='chroma'||p.folder||p.images?.length||p.pdfPaths?.some(Boolean)||p.compoundStep||p.pet||['high','max'].includes(p.effort))return false;
  const s=text.trim();
  if(s.length>90||/[\n{};]|코드|검색|분석|이유|설명|비교|최근|최신/i.test(s))return false;
  return /^(안녕(하세요|하십니까)?|반가워요?|감사합니다|고마워요?|hello|hi|thanks)[!.?~\s]*$/i.test(s)
    || /^\d{1,3}\s*[+\-]\s*\d{1,3}\s*[=?\s]*$/.test(s);
}
module.exports.quickRequest=quickRequest;
