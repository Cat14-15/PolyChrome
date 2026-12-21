const fs=require('fs');const s=fs.readFileSync('C:/Users/user/Desktop/Data/Project/PolyChrome/app/main.js','utf8');
const i=s.indexOf('async function judgeMake');const seg=s.slice(i,i+9000);
const a=seg.indexOf("content: ")+9;const b=seg.indexOf(".slice(0, 300) }]");
const expr=seg.slice(a,b)+".slice(0, 300)";
const mk=(ctx,lastUser)=>eval(expr);
const T=[ // [msg, expected, ctx]
['잔잔한 게임 음악 만들어줄래','MUSIC',{folder:true}],['칼 휘두르는 효과음 하나 만들어줘','SFX',{folder:true}],['회원가입 순서도 하나 그려줄래?','DIAGRAM',{folder:false}],
['우주 탐사 역사 PPT 5장 만들어줘','DOC',{folder:false}],['월별 가계부 엑셀로 만들어줘','DOC',{folder:true}],['우리 동아리 로고 만들어줘','LOGO',{folder:false}],
['눈 덮인 산 위의 등대 그림 그려줘','IMAGE',{folder:true}],['이게 유니티에 들어가기 좋니? 그리고 남자 캐릭터좀 만들어줘','IMAGE',{folder:true,prev:'유니티에 넣기 좋은 통통한 체리의 귀여운 게임 캐릭터를 그렸습니다.'}],
['M6 볼트용 플랜지 지름 40mm 만들어줘','CAD',{folder:false}],['로그인 화면 디자인 시안 만들어줘','DESIGN',{folder:false}],['3D 모델로 의자 만들어줘','MODEL3D',{folder:false}],
['유니티에서 배경 음악 재생하는 스크립트 짜줘','OTHER',{folder:true}],['너 음악도 만들 수 있어?','OTHER',{folder:false}],['이 오류 왜 나는지 설명해줘','OTHER',{folder:true}],['PlayerController에 점프 추가해줘','OTHER',{folder:true}],
['오늘 날씨 어때?','OTHER',{folder:false}],['파이썬 리스트 정렬하는 법 알려줘','OTHER',{folder:false}],['이 PPT 내용 요약해줘','OTHER',{folder:false}],['가사만 써줘','OTHER',{folder:false}],['도표 만드는 방법 설명해줘','OTHER',{folder:false}],
['고마워','OTHER',{folder:false}],['이 코드 리팩터링해줘','OTHER',{folder:true}],['문서 폴더 정리해줘','OTHER',{folder:false}],['버튼 클릭 소리 재생하는 코드 알려줘','OTHER',{folder:true}]];
(async()=>{let ok=0;for(const [m,e,c] of T){const r=await fetch('http://127.0.0.1:18990/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:mk(c,m)}],max_tokens:8,temperature:0,chat_template_kwargs:{enable_thinking:false,reasoning_effort:'off'}})}).then(r=>r.json()).catch(e=>({err:String(e)}));
const t=String(r.choices?.[0]?.message?.content||r.err||'').toUpperCase();const k=/DIAGRAM/.test(t)?'DIAGRAM':/\bDOC\b/.test(t)?'DOC':/SFX/.test(t)?'SFX':/MUSIC/.test(t)?'MUSIC':/LOGO/.test(t)?'LOGO':/CAD/.test(t)?'CAD':/MODEL3D/.test(t)?'MODEL3D':/DESIGN/.test(t)?'DESIGN':/IMAGE/.test(t)?'IMAGE':'OTHER';
const good=k===e;if(good)ok++;console.log((good?'OK  ':'FAIL')+' '+e.padEnd(8)+' got '+k.padEnd(8)+' '+m);}console.log(ok+'/'+T.length);})();
