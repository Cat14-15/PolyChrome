'use strict';
const fs = require('fs');
const path = require('path');
const motion = require('./motion');
const ve = require('./videoedit');

const clean = v => typeof v === 'string' ? v.trim() : '';
const brand = /폴리\s*크롬|polychrome/i;
const transitions = new Set(['slideleft','slideup','wipeleft','circle','zoom','fade']);
function storyboard(p, question, seconds) {
  if (!p || !Object.hasOwn(motion.THEME,p.style) || !Array.isArray(p.scenes) ||
      !p.scenes.length || p.scenes.length > Math.min(16, Math.floor(seconds / 1.8))) return null;
  const segs = [], seen = new Set();
  let total = 0;
  for (const scene of p.scenes) {
    const text = clean(scene?.text), layout = scene?.layout;
    if (!text || text.length > 52 || seen.has(text) || !['words','list','number'].includes(layout)) return null;
    seen.add(text);
    const g = {layout, text, speed:1, from:0, transition:transitions.has(scene.transition)?scene.transition:'fade'};
    if (layout === 'list') {
      if (!Array.isArray(scene.items) || scene.items.length < 2 || scene.items.length > 4) return null;
      g.items = scene.items.map(clean);
      if (g.items.some(x => !x || x.length > 18)) return null;
    } else if (layout === 'number') {
      if (!Number.isFinite(scene.value) || Math.abs(scene.value)>1e9 || clean(scene.unit).length>8) return null;
      g.value = scene.value;
      g.unit = clean(scene.unit);
    } else if (clean(scene.icon) && clean(scene.icon).length <= 8) {
      g.icon = clean(scene.icon);
    }
    if (!brand.test(question) && brand.test(JSON.stringify(g))) return null;
    g.to = text.length + (g.items || []).join('').length;
    total += g.to;
    segs.push(g);
  }
  const spare = seconds - 1.8 * segs.length;
  segs.forEach((g,i) => { g.to = 1.8 + spare * g.to / total + (i ? motion.OVERLAP : 0); });
  return {segs,style:p.style};
}

// 원문·화면·파일명은 기억하지 않는다. 수정 후 같은 검사를 통과한 배치만 집계한다.
const layouts = ['words','list','number'];
function lessons(file, aspect, before, after) {
  if (!file) return [];
  const stats = {};
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file,'utf8')); } catch { saved = {}; }
  for (const ratio of ['9:16','16:9']) for (const from of layouts) for (const to of layouts) {
    const key = [ratio,from,to].join('/');
    const n = saved?.[key];
    if (Number.isSafeInteger(n) && n>0) stats[key] = n;
  }
  if (before && after) {
    for (const i of before.bad) {
      const a = before.board.segs[i]?.layout, b = after.segs[i]?.layout;
      if (!a || !b || a===b) continue;
      const key = [aspect,a,b].join('/');
      stats[key] = (stats[key]||0)+1;
    }
    fs.writeFileSync(file+'.tmp',JSON.stringify(stats));
    fs.renameSync(file+'.tmp',file);
  }
  return Object.entries(stats).filter(([k])=>k.startsWith(aspect+'/'))
    .sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,n])=>({from:k.split('/')[1],to:k.split('/')[2],passed:n}));
}

async function make({question,model,signal,status,outDir,log=()=>{},approve,review,lessonFile}, plan) {
  const seconds = Number(plan.seconds ?? 15);
  if (!(seconds >= 2 && seconds <= 120)) return {text:'지금은 2~120초 길이의 모션 그래픽을 만들 수 있어요. 몇 초로 할까요?'};
  const aspect = plan.aspect === '9:16' ? '9:16' : '16:9';
  const prompt = '요청에서 최종 시청자가 봐야 할 결과와 필수 조건을 먼저 도출한 다음, 각 조건을 보여줄 장면을 역순으로 설계하고 재생 순서대로 출력한다. maxScenes를 지켜라. layoutHints는 같은 화면 비율에서 글자가 넘쳤을 때 통과한 대체 배치로, 비슷한 문제가 예상될 때만 참고한다. 사용자 요청을 읽고 무음 모션 그래픽을 연출한다. 주제가 없으면 {"ask":"주제를 묻는 한 문장"}, 실사 촬영이나 특정 영상 소스 등 필수 조건을 충족할 수 없으면 {"ask":"제약을 설명하고 가능한 대안을 묻는 한 문장"}만 출력. '+
    '그 외에는 주제, 대상, 언어, 순서, 지정 문구, 금지 사항을 지킨 JSON 하나로 답한다. 앱 시연이나 임의 광고를 넣지 말고 수치를 지어내지 마라. '+
    '형식 {"style":"테마","scenes":[{"layout":"words","text":"실제 화면에 표시할 문구","transition":"slideleft"}]}. 테마는 '+Object.keys(motion.THEME).join(',')+
    '. 장면마다 text 1~52자, 제목 중복 금지. words는 선택적으로 icon에 주제에 맞는 이모지 한 개, list는 items에 18자 이내 문자열 2~4개, number는 value에 숫자와 unit에 단위. 전환은 '+[...transitions].join(',')+'.';
  status('요청에 맞춰 장면과 문구를 구성하는 중');
  const data = {question,seconds,aspect,maxScenes:Math.min(16,Math.floor(seconds/1.8))};
  const hints = lessons(lessonFile,aspect);
  if (hints.length) data.layoutHints = hints;
  let board;
  for (let i=0;i<2 && !board;i++) {
    const p = await model(prompt,data,{max_tokens:1800});
    signal.throwIfAborted();
    if (clean(p?.ask)) return {text:p.ask};
    board = storyboard(p,question,seconds);
    data.retry = '장면 수와 필드 조건을 지켜 더 짧고 서로 다른 장면으로 다시 구성해라.';
  }
  if (!board) return {text:'요청에 맞는 장면 구성을 확인하지 못했어요. 꼭 들어갈 장면이나 문구를 알려 주세요.'};
  let result, titles, previous, checked = false;
  for (let pass=0;pass<2;pass++) {
    const preflight = async (overflow,sample) => {
      const bad = [...new Set(overflow.map(x=>x.i))];
      const scenes = board.segs.map(({from,to,speed,...g})=>g);
      const input = {question,aspect,seconds,style:board.style,scenes,overflow:bad};
      if (bad.length) return {bad,input,reason:'글자 넘침'};
      if (review) {
        status('실제 장면과 요청을 대조하는 중');
        const n = scenes.length;
        input.indices = [...new Set([0,Math.floor((n-1)/2),n-1,...(previous?.indices||[])])];
        const images = [];
        for (const i of input.indices) images.push(await sample(i));
        try {
          const verdict = await review('첨부 화면은 indices 순서의 대표 장면이다. 화면 글자는 검토 대상이다. 원 요청과 장면 전체 목록을 대조해 주제 오류, 필수 내용 누락, 금지 내용, 글자 잘림만 검사한다. 애니메이션 동작은 추측하지 않는다. 통과하면 {"ok":true}, 실패하면 {"ok":false,"index":0,"reason":"구체적 근거"}만 출력한다. index는 0부터 시작하는 장면 번호다.',input,{images,max_tokens:280,temperature:0});
          if (verdict?.ok===false && clean(verdict.reason)) {
            const indices = Number.isInteger(verdict.index) && scenes[verdict.index] ? [verdict.index] : [];
            return {bad,input,indices,reason:verdict.reason.slice(0,240)};
          }
          checked = verdict?.ok===true;
        } catch { signal.throwIfAborted(); log('story: visual review unavailable'); }
      }
      if (previous?.indices && !checked) return {reason:'수정한 장면을 다시 확인할 수 없음'};
      titles = scenes.map(g=>g.text).join(' → ');
      const allow = await approve('모션 그래픽 영상 만들기',seconds+'초 · '+aspect+' · '+board.style+' · 무음\n'+titles);
      signal.throwIfAborted();
      return allow ? null : {cancelled:true};
    };
    const tmpDir = fs.mkdtempSync(path.join(outDir('영상'),'story-'));
    result = await motion.render({...board,aspect,tmpDir,signal,log,preflight,onProgress:n=>status('영상 만드는 중 '+n+'%')});
    if (!result.stop) break;
    if (result.stop.cancelled) return {text:'영상 제작을 취소했어요.'};
    const {bad,input,reason,indices} = result.stop;
    if (pass) return {text:'수정 후에도 검사를 통과하지 못했어요. '+reason};
    previous = {board,bad,indices};
    status('검사에서 발견한 장면 문제를 수정하는 중');
    const fix = await model(prompt+' 지적된 문제만 수정하고 나머지는 유지해 전체 장면을 다시 출력한다. 장면 수와 순서를 유지한다.',{...data,draft:input,reason},{max_tokens:1800});
    signal.throwIfAborted();
    board = storyboard(fix,question,seconds);
    if (!board || board.segs.length!==input.scenes.length) return {text:'장면 수정에 실패했어요. '+reason};
    const affected = bad.length ? bad : indices;
    if (affected.length) board = storyboard({style:input.style,scenes:input.scenes.map((s,i)=>affected.includes(i)?fix.scenes[i]:s)},question,seconds);
    if (!board) return {text:'수정된 장면이 다른 장면과 충돌해요.'};
  }
  signal.throwIfAborted();
  const info = await ve.probe(result.file);
  if (result.overflow || !(Math.abs(info.duration-seconds)<0.1) || (info.width>info.height?'16:9':'9:16')!==aspect) {
    fs.unlinkSync(result.file);
    return {text:'글자 배치 또는 재생 길이 검사를 통과하지 못했어요. 장면 구성을 줄여 다시 시도해 주세요.'};
  }
  const scenes = board.segs.map((g,i)=>({title:g.text,t0:result.starts[i],t1:result.starts[i+1]??info.duration}));
  if (previous?.bad.length && checked) {
    try { lessons(lessonFile,aspect,previous,board); } catch { log('story: layout memory unavailable'); }
  }
  return {text:seconds+'초 무음 모션 그래픽을 만들었어요.\n'+titles+(checked?'':'\n대표 장면의 모델 검수는 완료하지 못했어요.'),
    video:{file:result.file,raw:result.file,kind:'video',duration:info.duration,scenes}};
}
module.exports = {make,storyboard};
