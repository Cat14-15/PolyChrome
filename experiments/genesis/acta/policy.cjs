'use strict'
function grams(s,n=3){
 s=' '+s.toLowerCase().replace(/\s+/g,' ').trim()+' '
 const features=new Set()
 for(let k=1;k<=n;k++)for(let i=0;i<=s.length-k;i++)if(s.slice(i,i+k).trim())features.add(s.slice(i,i+k))
 return [...features]
}
const soft=z=>{const a=z.map(x=>Math.exp(x-Math.max(...z))),sum=a.reduce((a,b)=>a+b);return a.map(x=>x/sum)}
const arg=a=>a.indexOf(Math.max(...a))
function infer(model,text){
 const z=model.labels.map(()=>0)
 for(const g of grams(text,2)){
  const w=model.weights[g]
  if(w)for(let j=0;j<w.length;j++)z[j]+=w[j]
 }
 return soft(z)
}
// For the isolated form benchmark only. Require positive evidence for an action.
function guarded(model,text){
 const q=text.trim().toLowerCase()
 if(/하지|않|말아|말고|마세요|취소|중단|\b(no|not|never|without|stop|cancel|don't)\b/.test(q))return 'blocked'
 const action=model.labels[arg(infer(model,q))]
 const allowed={
  type:/^(입력|기입|적어|넣어|채워|(?:type|enter|fill)\b)/,
  toggle:/^(체크|활성화|켜|(?:toggle|check|enable)\b)/,
  click:/^(클릭|눌러|누르|(?:click|press|push)\b)/,
  select:/^(선택|골라|지정|(?:select|choose|pick)\b)/,
  up:/^(위로|올려|위쪽|(?:scroll up|upward)\b)/,
  down:/^(아래로|내려|아래쪽|(?:scroll down|downward)\b)/
 }
 return allowed[action]?.test(q)?action:'blocked'
}
module.exports={grams,soft,arg,infer,guarded}
