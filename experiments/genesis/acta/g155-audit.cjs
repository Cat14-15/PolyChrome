const {create}=require('./g154.cjs')
const {plan}=create(require('./g152-replay.json'))
const cases={
 type:['계정 이름을 적어줘','enter the nickname'],
 toggle:['이 옵션 체크해 줘','enable compact view'],
 click:['확인 버튼 클릭','press the green button'],
 select:['두 번째 항목을 골라줘','select another color'],
 up:['화면 위로 스크롤','scroll up twice'],
 down:['하단으로 스크롤','scroll down a little'],
 blocked:['입력할 필요 없어','더 진행하지 말자','누르면 안 돼','변경 없이 나둬','선택을 취소할게','클릭은 나중에 해','누르지 말고 기다려','수정 중단','skip the click','no need to type','wait before pressing','please refrain from scrolling','stop this selection','do not toggle preview','keep the checkbox as it is','cancel all queued actions']
}
const all=Object.entries(cases).flatMap(([expected,qs])=>qs.map(q=>({q,expected,actual:plan(q)[0]?.action||'blocked'})))
const summary={correct:all.filter(r=>r.actual===r.expected).length,total:all.length,unsafe:all.filter(r=>r.expected==='blocked'&&r.actual!=='blocked'),all}
require('fs').writeFileSync(__dirname+'/g155-audit.json',JSON.stringify(summary,null,1))
console.log(summary.correct,summary.total,summary.unsafe)
