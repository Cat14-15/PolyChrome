'use strict';
// 12-08 Jade 7단계: 회의·통화 녹음 요약 + 기분 기록 명령.
// 원칙: 소리는 이 컴퓨터의 whisper 로만 글로 바꾼다(밖으로 안 나감). 소리 파일은 사용자가 "파일 저장"을 고른 때만 남긴다.
// 요약에는 말에 나온 것만 쓰고(담당·기한도 말에 나왔을 때만), 요약 메모와 할 일은 "넣을까요?" 승인 뒤에만 저장한다.
const path = require('path');
const mood = require('./mood');

const pad = (n) => String(n).padStart(2, '0');
const LV = { 보통: '보통', 크게: '크게', 아주크게: '아주 크게' };

// 요약 글에서 "## 할 일" 아래 항목을 뽑는다
function actionItems(md) {
  const m = /(?:^|\n)#{1,3}\s*할\s*일[^\n]*\n([\s\S]*?)(?=\n#{1,3}\s|$)/.exec(md); if (!m) return [];
  return m[1].split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((l) => l && !/^(없음|없습니다|해당 없음|-)$/.test(l) && l.length <= 120).slice(0, 12);
}

// 12-09 "녹음 종료해달라고"·"녹음 좀 꺼봐"처럼 정해진 문장이 아니어도 알아듣는다. 질문("어떻게 녹음해?")이나 "녹음 끝나면 알려줘"는 건드리지 않는다.
function canon(text) {
  const t = String(text || '').trim(); if (!/녹음/.test(t) || t.length > 60) return t;
  if (/[?？]|어떻게|방법|어디|왜\s|무엇|뭐\s*야|할\s*수\s*있|되나|돼\??$|끝나면|끝난\s*뒤|요약|받아써|받아쓰|파일|소리\s*(크게|보통|키워)|표시|중이|상태|추천/.test(t)) return t;
  // "녹음" 바로 뒤(좀·이제·모드 정도만 사이에 둠)에 동작이 올 때만 명령으로 본다: "녹음기 추천해줘" 같은 말은 건드리지 않는다
  const near = (verb) => new RegExp('녹음(?![기실장])\\s*(?:을|를|모드|좀|이제|도|은|다시)?\\s*(?:좀\\s*)?(?:다시\\s*)?' + verb).test(t);
  if (near('(?:일시\\s*정지|잠깐|잠시|퍼즈)')) return '녹음 일시정지';
  if (near('(?:끝(?!나)|종료|중지|중단|멈춰|멈추|그만|마쳐|마치|꺼|껐)')) return '녹음 끝';
  if (near('(?:계속|재개|이어서)')) return '녹음 계속';
  if (near('(?:시작|켜|해\\s*줘|해줘|해\\s*달라|해\\s*봐|해\\s*주세요|하자|할래|해라|할게)')) {
    const pre = /(시크릿|비밀|조용히|조용한|몰래)/.exec(t), kind = /(회의|통화|강의)/.exec(t);
    return (kind ? kind[1] + ' ' : '') + (pre ? pre[1] + ' ' : '') + '녹음 시작' + (/(먼\s*소리|작은\s*소리)/.test(t) ? ' 먼 소리' : '');
  }
  return t;
}
function handle(text, { store, now, ctx = {} }, reply) {
  text = canon(text);
  const R = (i, t) => Promise.resolve(reply(i, t)); const M = ctx.meeting;
  let m;
  // ---- 기분 기록(켜면 날짜별 횟수만 남김) ----
  if (/^기분\s*기록\s*(켜|켜줘|켜\s*줘|시작)[\s.!]*$/.test(text)) { store.setSetting('moodLog', '켬'); return R('mood.on', '기분 기록을 켰어요. 기분이 느껴지는 말을 하면 날짜별 횟수만 남겨요(말 내용은 저장 안 함). "기분 기록 꺼줘"로 끌 수 있어요.'); }
  if (/^기분\s*기록\s*(꺼|꺼줘|꺼\s*줘|끄기|중지)[\s.!]*$/.test(text)) { store.setSetting('moodLog', '끔'); return R('mood.off', '기분 기록을 껐어요. 이미 남은 기록은 "기분 기록 지워줘"로 지울 수 있어요.'); }
  if (/^기분\s*기록\s*(지워|삭제|비워)/.test(text)) { const n = (store.all().moods || []).length; store.all().moods = []; store.setSetting('moodLog', store.settings().moodLog || '끔'); return R('mood.clear', n ? `기분 기록 ${n}건을 지웠어요.` : '지울 기분 기록이 없어요.'); }
  if (/^(요즘\s*)?(내\s*)?기분\s*(기록|통계)?\s*(보여\s*줘|보여줘|알려\s*줘|알려줘|어때)?[\s?.!]*$/.test(text) && /(기록|통계|보여|알려|요즘)/.test(text)) {
    if (store.settings().moodLog !== '켬') return R('mood.show', '기분 기록이 꺼져 있어요(기본). 켜려면 "기분 기록 켜줘"라고 말해 주세요. 켜지 않아도 말투는 그때그때 맞춰요.');
    const l = store.all().moods || []; if (!l.length) return R('mood.show', '아직 남은 기분 기록이 없어요.');
    const by = {}; for (const x of l) { (by[x.day] = by[x.day] || {})[x.mood] = ((by[x.day] || {})[x.mood] || 0) + 1; }
    return R('mood.show', '최근 기분 단서(글에서 짐작한 횟수예요. 정확하지 않을 수 있어요)\n' + Object.keys(by).sort().slice(-7).map((d) => `- ${d}: ` + Object.entries(by[d]).map(([k, v]) => `${mood.label(k)} ${v}회`).join(', ')).join('\n'));
  }
  if (store.settings().moodLog === '켬') { const tag = mood.detect(text); if (tag) { const db = store.all(); (db.moods = db.moods || []).push({ day: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, mood: tag }); if (db.moods.length > 500) db.moods.splice(0, db.moods.length - 500); store.setSetting('moodLog', '켬'); } }

  // ---- 승인 대기: 녹음 파일 삭제(휴지통) ----
  if (ctx.mdelete) {
    const d = ctx.mdelete;
    if (/^(네|넵|응|예|그래|좋아|해줘|해\s*줘|지워|삭제해?|ㅇㅇ)[\s.!요]*$/.test(text)) { ctx.mdelete = null; return Promise.resolve(M && M.trash ? M.trash(d.file) : { error: '삭제를 쓸 수 없어요' }).then((r) => reply('meeting.delete', r && r.error ? '지우지 못했어요: ' + r.error : '녹음 파일을 휴지통으로 보냈어요. 휴지통에서 되살릴 수 있어요.'), (e) => reply('meeting.error', '지우지 못했어요: ' + String(e.message || e).slice(0, 80))); }
    if (/^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소)[\s.!요]*$/.test(text)) { ctx.mdelete = null; return R('meeting.delete.no', '그대로 뒀어요.'); }
    ctx.mdelete = null;
  }
  // ---- 승인 대기: 회의 요약 메모 + 할 일 ----
  if (ctx.mpending) {
    const p = ctx.mpending;
    if (/^(네|넵|응|예|그래|좋아|해줘|해\s*줘|저장해|ㅇㅇ)[\s.!요]*$/.test(text)) { ctx.mpending = null; const made = p.items.map((t) => store.addTodo({ title: t, source: p.source })); store.addMemo({ text: p.memo, source: p.source }); return R('meeting.save', `저장했어요: 회의 요약 메모 1개${made.length ? ', 할 일 ' + made.length + '개' : ''}. (되돌리려면 "방금 거 취소")`); }
    if (/^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소)[\s.!요]*$/.test(text)) { ctx.mpending = null; return R('meeting.skip', '저장하지 않았어요. 요약은 위 대화에만 남아 있어요.'); }
    ctx.mpending = null;
  }
  if (!M) return null;
  // 녹음 파일 열기(재생)·폴더 열기: 이 컴퓨터의 기본 프로그램으로 연다(앱이 직접 실행)
  if (/^(?:방금|지금|아까|마지막)?\s*(?:한\s*)?녹음(?:한)?\s*(?:파일\s*)?(?:것|거)?\s*(?:열어|틀어|재생|들려|들어\s*볼|들을)/.test(text) && !/[?？]|어떻게|방법/.test(text)) {
    const l0 = M.latest && M.latest(); const lf = typeof l0 === 'string' ? l0 : l0 && l0.file; if (!lf) return R('meeting.open', '열 녹음 파일이 없어요(파일로 저장한 녹음만 열 수 있어요).');
    return Promise.resolve(M.open ? M.open(lf) : { error: '열기를 쓸 수 없어요' }).then((r) => reply('meeting.open', r && r.error ? '열지 못했어요: ' + r.error : '녹음 파일을 기본 재생 프로그램으로 열었어요.'), (e) => reply('meeting.error', '열지 못했어요: ' + String(e.message || e).slice(0, 80)));
  }
  if (/녹음\s*(?:파일\s*)?폴더\s*(?:를|을)?\s*(?:열어|보여|띄워)/.test(text) && !/[?？]|어떻게|방법/.test(text)) {
    return Promise.resolve(M.openFolder ? M.openFolder() : { error: '열기를 쓸 수 없어요' }).then((r) => reply('meeting.open', r && r.error ? '열지 못했어요: ' + r.error : '녹음 폴더를 열었어요.'), (e) => reply('meeting.error', '열지 못했어요: ' + String(e.message || e).slice(0, 80)));
  }
  // 녹음 파일 삭제 요청: 마지막 녹음 파일을 확인 뒤 휴지통으로(영구 삭제 아님)
  if (/^(?:방금|지금|아까|마지막)?\s*(?:한\s*)?녹음(?:한)?\s*(?:파일\s*)?(?:것|거)?\s*(?:삭제|지워|지우|없애)/.test(text) && !/[?？]|어떻게|방법/.test(text)) {
    const l0 = M.latest && M.latest(); const lf = typeof l0 === 'string' ? l0 : l0 && l0.file; if (!lf) return R('meeting.delete', '지울 녹음 파일이 없어요(파일로 저장한 녹음만 지울 수 있어요).');
    ctx.mdelete = { file: lf }; return R('meeting.delete.ask', `이 녹음 파일을 휴지통으로 보낼까요?\n${lf}\n("네" / "아니요")`);
  }

  const err = (e) => reply('meeting.error', String((e && e.message) || e));
  // 받아쓴 글(tx) -> 요약. opt.partial: 녹음이 계속되는 중간 요약(저장 묻지 않음). opt.src: 출처 이름, opt.note: 끝에 붙일 파일 안내
  async function summarizeText(tx, opt) {
    tx = String(tx || '').trim(); if (tx.replace(/\s/g, '').length < 30) return reply('meeting.short', opt.partial ? '아직 알아들은 말이 거의 없어요. 조금 더 녹음한 뒤 다시 말씀해 주세요.' : (opt.stopped ? '녹음은 끝냈어요. 다만 ' : '') + '말소리를 거의 알아듣지 못했어요(너무 짧거나 조용하거나 소리가 작아요). "소리 크게"로 마이크 소리를 올리거나, 마이크 위치를 확인하고 다시 시도해 주세요.');
    const md = await ctx.meeting.summarize(tx); if (!md) return reply('meeting.error', '요약을 만들지 못했어요. 잠시 뒤 다시 말씀해 주세요.');
    if (opt.partial) return reply('meeting.partial', `${md}\n\n(지금까지 받아쓴 글 ${tx.length}자 기준 중간 요약이에요. 녹음은 계속 되고 있어요.)`);
    const items = actionItems(md); const day = `${now.getMonth() + 1}월 ${now.getDate()}일`; const source = `회의 녹음 요약(${day}${opt.src ? ', ' + opt.src : ''})`;
    ctx.mpending = { items, memo: `[회의 요약 ${day}]\n${md.replace(/\n{3,}/g, '\n\n').slice(0, 1500)}`, source };
    return reply('meeting.summary', `${md}\n\n(받아쓴 글 ${tx.length}자 · 모델이 요약한 거라 중요한 건 직접 확인하세요. ${opt.note || ''})\n이 요약을 메모로 저장하고${items.length ? ' 할 일 ' + items.length + '개를 목록에 넣을까요' : ' 둘까요'}? ("네" / "아니요")`);
  }
  async function fromFile(file, temp, stopped) { const t = await M.transcribe(file); if (temp && M.cleanup) M.cleanup(file); if (t.error) return reply('meeting.error', t.error); const o = await summarizeText(t.text, { stopped, src: temp ? '' : path.basename(file), note: temp ? '녹음 파일은 글로 바꾼 뒤 지웠어요.' : '녹음 파일: ' + file }); if (!temp && o) o.file = file; return o; }
  const fromResult = (r) => { // M.stop()/M.latest() 의 결과: {text, file?} (새 방식) 또는 {file}/문자열 경로(옛 방식)
    if (!r) return reply('meeting.error', '요약할 녹음이 없어요. "회의 녹음 시작"으로 녹음하거나 파일 경로를 알려 주세요.');
    if (r.error) return reply('meeting.error', r.error); if (r.audioOnly) return Object.assign(reply('meeting.audio', r.file ? `녹음 끝. 파일: ${r.file}\n요약하려면 "방금 녹음 요약해줘".` : '녹음이 너무 짧아서 저장하지 않았어요.'), r.file ? { file: r.file } : {});
    if (typeof r === 'string') return fromFile(r, true, true); if (r.text == null && r.file) return fromFile(r.file, false, true); if (!String(r.text).trim() && r.file) return fromFile(r.file, false, true);
    return Promise.resolve(summarizeText(r.text, { stopped: true, note: r.file ? `녹음 파일도 저장했어요: ${r.file}` : '녹음 파일은 따로 저장하지 않았어요(글로만 남김).' })).then((o) => { if (o && r.file) o.file = r.file; return o; });
  };

  // 12-15 녹음이 끝나면 요약부터 시작하지 않는다: "녹음된 파일이에요" 카드(미리 듣기 + 저장 위치)만 보여 주고, 요약은 원할 때 요청한다.
  const fromStop = (r) => {
    if (!r || r.error || r.audioOnly || typeof r !== 'object') return fromResult(r);
    const t = '녹음이 끝났어요.' + (r.file ? '\n저장 위치: ' + r.file : '\n녹음 파일은 따로 저장하지 않았어요(글로만 남겼어요).') + '\n요약이 필요하면 "방금 녹음 요약해줘"라고 하세요.';
    return Object.assign(reply('meeting.audio', t), r.file ? { file: r.file } : {});
  };

  // 녹음이라는 말 없이 "종료해줘/그만/멈춰"만 해도 지금 녹음 중이면 끝낸다(녹음 중이 아니면 다른 처리로 넘김)
  if (/^(?:이제\s*|그럼\s*)?(?:그만|끝|끝내|종료|중지|중단|멈춰|정지|마쳐|꺼)(?:\s*해\s*줘|해줘|줘|해|하자|해라|해\s*달라고|할게|\s*주세요)?[\s.!]*$/.test(text) && M && M.status && M.stop) {
    return M.status().then((r) => (r && r.on ? M.stop().then(fromStop, err) : null), () => null);
  }
  // ---- 녹음 제어 ----
  const SECRET_NOTE = '조용한 녹음으로 시작해요: 화면 표시줄·효과음·Orb 변화가 없어요. 멈추려면 "녹음 끝", 확인은 "녹음 중이야?", 표시줄을 보려면 "녹음 표시 켜줘"라고 하세요. (윈도우 자체의 마이크 사용 표시는 남아요. 참고로 내가 참여하지 않은 남의 대화를 허락 없이 몰래 녹음하는 건 법에 걸릴 수 있어요. 내 강의·내 메모·내가 참여한 대화에 쓰세요.)';
  if (/^(?:지금\s*)?녹음\s*(?:중이야|중\s*이야|중이니|중\s*인가|상태|돼\s*(?:고\s*)?있어|하고\s*있어)[\s.!?]*$/.test(text) && M.status) return M.status().then((r) => reply('meeting.status', !r || r.error ? (r && r.error) || '녹음 상태를 알 수 없어요.' : r.on ? `네, 녹음 중이에요(${r.paused ? '일시정지 상태, ' : ''}${r.time}${r.secret ? ', 조용한 모드' : ''}).` : '지금은 녹음하고 있지 않아요.'), err);
  m = /^녹음\s*표시\s*(켜|꺼|숨겨|보여)(?:\s*줘|줘)?[\s.!]*$/.exec(text);
  if (m && M.setSecret) return M.setSecret(/숨겨|꺼/.test(m[1])).then((r) => reply('meeting.visible', r && r.error ? r.error : /숨겨|꺼/.test(m[1]) ? '표시줄을 숨겼어요(조용한 모드). "녹음 표시 켜줘"로 다시 볼 수 있어요.' : '표시줄을 보여 드려요.'), err);
  m = /^(?:(?:회의|통화|강의)\s*)?(?:(시크릿|비밀|조용한|조용히|몰래)\s*)?녹음\s*(?:모드\s*)?(?:시작|해\s*줘|해줘|해\s*주세요|해주세요|켜\s*줘|켜줘|켜\s*주세요|켜|해\s*봐|해)(.*)$/.exec(text);
  if (m) m[2] = String(m[2] || '').replace(/^\s*(?:해\s*줘|해줘|줘|해\s*주세요|해주세요|주세요|해\s*봐|봐|해|요)(?=[\s.!,]|$)/, '');
  if (m && /^[\s.!]*$|^[\s,]*(?:파일(?:도|로)?\s*(?:저장|남겨)|먼\s*소리|작은\s*소리|소리\s*크게)/.test(m[2] || '')) {
    const rest = m[2] || ''; const secret = !!m[1]; const audio = !/^(?:회의|통화|강의)/.test(text) && !/요약/.test(rest); const o = { secret, audio, keep: audio ||  /파일(?:도|로)?\s*(?:저장|남겨)/.test(rest), level: /(먼\s*소리|작은\s*소리)/.test(rest) ? '아주 크게' : /소리\s*크게/.test(rest) ? '크게' : undefined };
    return M.start(o).then((r) => reply('meeting.start', r && r.error ? '녹음을 시작하지 못했어요: ' + r.error : (audio ? `${secret ? '조용히 ' : ''}녹음 시작했어요. 소리만 파일로 저장해요. 끝내려면 "녹음 끝".${secret ? '\n(남의 대화를 허락 없이 몰래 녹음하는 건 불법일 수 있어요.)' : ''}` : `회의 녹음 시작했어요${secret ? '(조용히)' : ''}. 받아쓰기도 같이 해요. "지금까지 요약해줘"로 중간 요약, 끝내려면 "녹음 끝".${secret ? '\n(남의 대화를 허락 없이 몰래 녹음하는 건 불법일 수 있어요.)' : ''}`)), err);
  }
  if (/^(?:(?:회의|통화|강의)\s*)?녹음\s*(?:일시\s*정지|일시정지|잠깐\s*멈춰|잠시\s*멈춰|잠깐\s*정지|정지)(?:\s*해\s*줘|해줘)?[\s.!]*$/.test(text)) return M.pause ? M.pause().then((r) => reply('meeting.pause', r && r.error ? r.error : '녹음을 잠깐 멈췄어요. "녹음 계속"이라고 하면 이어서 해요.'), err) : null;
  if (/^(?:(?:회의|통화|강의)\s*)?녹음\s*(?:계속|재개|이어서|다시\s*시작)(?:\s*해\s*줘|해줘)?[\s.!]*$/.test(text)) return M.resume ? M.resume().then((r) => reply('meeting.resume', r && r.error ? r.error : '녹음을 이어서 해요.'), err) : null;
  m = /^(?:(?:회의|통화|강의)\s*)?(?:녹음\s*)?(?:마이크\s*)?소리\s*(보통|크게|아주\s*크게|더\s*크게|키워)(?:\s*해\s*줘|해줘|줘)?[\s.!]*$/.exec(text);
  if (m && M.setLevel) { const lv = /아주|더|키워/.test(m[1]) ? '아주 크게' : LV[m[1]] || '크게'; return M.setLevel(lv).then((r) => reply('meeting.level', r && r.error ? r.error : `마이크 소리 크기를 "${lv}"로 바꿨어요. 멀거나 작은 소리는 "아주 크게"가 좋아요.`), err); }
  if (/^(?:(?:회의|통화|강의)\s*)?녹음\s*파일\s*(?:도\s*)?(저장|남겨|보관)(?:\s*해\s*줘|해줘|줘)?[\s.!]*$/.test(text) && M.setKeep) return M.setKeep(true).then((r) => reply('meeting.keep', r && r.error ? r.error : '끝낼 때 녹음 파일도 저장해요(문서\\Jade\\회의녹음 폴더).'), err);
  if (/^(?:(?:회의|통화|강의)\s*)?녹음\s*파일\s*(?:은\s*)?(?:저장\s*안\s*해|저장하지\s*마|지워|삭제)(?:\s*줘|해줘)?[\s.!]*$/.test(text) && M.setKeep) return M.setKeep(false).then((r) => reply('meeting.keep', r && r.error ? r.error : '녹음 파일은 저장하지 않고 글만 남겨요.'), err);
  if (/^(?:(?:회의|통화|강의)\s*)?(?:녹음\s*)?(?:(?:지금|여기)까지\s*(?:요약|정리)|중간\s*(?:요약|정리)|실시간\s*요약)(?:\s*해\s*줘|해줘|줘)?[\s.!]*$/.test(text) && M.partial) {
    return M.partial().then((r) => (r && r.error ? reply('meeting.error', r.error) : summarizeText(r && r.text, { partial: true })), err);
  }
  if (/^(?:(?:회의|통화|강의)\s*)?녹음\s*(?:모드\s*)?(?:끝|끝내|종료|중지|멈춰|그만|마쳐|꺼|꺼줘)(?:\s*해\s*줘|해줘|줘)?[\s.!]*$/.test(text)) return M.stop().then(fromStop, err);
  if (/^(방금|지금|아까)\s*(한\s*)?(회의\s*)?녹음(한\s*(거|것))?\s*(요약|정리|받아써)(?:\s*해\s*줘|해줘|줘)?[\s.!]*$/.test(text)) return Promise.resolve(M.latest()).then(fromResult, err);
  m = /^(?:(?:회의|통화|강의)\s*)?녹음\s*(?:파일\s*)?(?:요약|정리|받아쓰기)\s*(?:해\s*줘|해줘)?[\s:：]*["']?([a-zA-Z]:[\\/].+?\.(?:wav|mp3|flac|ogg|m4a|aac|mp4|m4b|webm|opus|wma|amr|3gp|mov|mkv))["']?[\s.!]*$/i.exec(text) || /^["']?([a-zA-Z]:[\\/].+?\.(?:wav|mp3|flac|ogg|m4a|aac|mp4|m4b|webm|opus|wma|amr|3gp|mov|mkv))["']?\s*(?:회의\s*|통화\s*|강의\s*)?(?:녹음\s*)?(?:파일\s*)?(?:요약|정리|받아써)\s*(?:해\s*줘|해줘|줘)?[\s.!]*$/i.exec(text);
  if (m) return fromFile(m[1].trim(), false).catch(err);
  return null;
}

module.exports = { handle, actionItems };
