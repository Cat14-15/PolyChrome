module.exports=async(rows,ask,cases)=>{
 const f=s=>[/[가-힣]/,/json/i,/python|파이썬/i,/\d/,/\?|수도/].map(r=>+r.test(s))
 const best=i=>rows.filter(r=>r.i===i&&r.ok&&r.stage<=117).sort((a,b)=>a.ms-b.ms)[0]?.m||'p'
 const train=cases.slice(0,8).map(([s],i)=>({x:f(s),m:best(i)}))
 function predict(s){
 if(/그거|이어서|again|that one/i.test(s))return 'p'
 if(/^\d{1,3}[+-]\d{1,3}$/.test(s))return 'calc'
 const x=f(s)
 return train.filter(a=>a.m!=='calc').sort((a,b)=>dist(a)-dist(b))[0].m
 function dist(a){return a.x.reduce((d,v,j)=>d+Math.abs(v-x[j]),0)}
 }
 const val=cases.slice(8,12).map(([s],j)=>({i:j+8,target:best(j+8),pred:predict(s)}))
 require('fs').writeFileSync(__dirname+'/g118.json',JSON.stringify({train,val,follow:['그거 다시','that one again'].map(predict)}))
 const failures=rows.filter(x=>x.m==='q'&&x.i>=8&&!x.ok&&x.stage===117)
 for(const r of failures)await ask(r.i,'p',119)
 if(!failures.length){
 const broken=rows.find(x=>x.i===11&&x.m==='q').text.slice(0,-1)
 try{JSON.parse(broken)}catch{await ask(11,'p','119-injected')}
 }
 for(let i=12;i<20;i++){
 const b=await ask(i,i===12?'calc':'p',120)
 const m=predict(cases[i][0])
 if(m!==b.m){
 const q=await ask(i,m,120)
 if(!q.ok)await ask(i,'p',120)
 }
 }
}

