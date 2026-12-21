const {create}=require('C:/Users/user/Desktop/Data/Project/PolyChrome/app/kb/store');
const s=create({dir:process.env.APPDATA+'/Polychrome/kb',trash:async()=>{}});
for(const [q,c] of JSON.parse(process.argv[2])){const h=s.search(q,{categories:[c],limit:2});console.log('##',q);for(const x of h){const r=s.read(x.pack,x.id);console.log('  -',x.heading.slice(0,70),'|',String(r.text).slice(0,260).replace(/\n/g,' '))}}
