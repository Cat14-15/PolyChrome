'use strict';
// 12-08 Jade 비서 명령: 할 일·메모·하루 요약·되돌리기·설정은 모델에게 묻지 않고 앱이 직접 처리한다(빠르고 틀리지 않음).
// handle(text, { store, now, ctx }) -> { text, intent } 또는 null(명령이 아님 -> 모델이 대화로 답)
// ctx: { lastList: [] }  마지막으로 보여 준 목록(번호로 가리킬 때 씀)
const K = require('./kdate');

const END = /\s*(?:좀|제발|꼭|부탁(?:해|드려요|합니다)?|해\s*줘요?|해\s*주세요|해줘요?|해주세요|줘요?|주세요|해\s*봐|해\s*둬|해둬|해\s*놔|해놔)\s*[.!?]*$/;
const trim = (s) => String(s || '').replace(END, '').replace(END, '').replace(/[\s.!?~]+$/g, '').replace(/^[\s:：,.-]+/, '').trim();

// 말투: 설정(사무적/친근/짧게)에 따라 같은 뜻을 다르게 말한다
function voice(persona) {
  const p = persona || '친근';
  return {
    added: (t, when) => p === '짧게' ? `추가: ${t}${when ? ' (' + when + ')' : ''}` : p === '사무적' ? `할 일에 추가했습니다: ${t}${when ? ' — ' + when : ''}` : `할 일에 넣어 뒀어요: ${t}${when ? ' (' + when + ')' : ''}`,
    done: (t) => p === '짧게' ? `완료: ${t}` : p === '사무적' ? `완료 처리했습니다: ${t}` : `끝냈다고 표시했어요: ${t}`,
    removed: (t) => p === '짧게' ? `삭제: ${t} (되돌리기 가능)` : p === '사무적' ? `삭제했습니다: ${t}. "방금 거 취소"로 되돌릴 수 있습니다.` : `지웠어요: ${t}. 마음이 바뀌면 "방금 거 취소"라고 하세요.`,
    memo: (t) => p === '짧게' ? `메모함: ${t}` : p === '사무적' ? `메모를 저장했습니다: ${t}` : `메모해 뒀어요: ${t}`,
    none: p === '짧게' ? '기록에 없음' : p === '사무적' ? '기록에서 찾지 못했습니다.' : '기록에서 못 찾았어요.',
  };
}

const lineOf = (t, now) => { const when = K.label(t.date, t.time, now); return `${t.title}${when ? ' — ' + when : ''}`; };
function renderList(todos, now) { return todos.map((t, i) => `${i + 1}. ${lineOf(t, now)}`).join('\n'); }

function summary(store, now) {
  const today = K.ymd(now); const open = store.listTodos();
  const overdue = open.filter((t) => t.date && t.date < today);
  const dueToday = open.filter((t) => t.date === today);
  const soon = open.filter((t) => t.date && t.date > today && t.date <= K.ymd(new Date(now.getTime() + 3 * 86400000)));
  const undated = open.filter((t) => !t.date);
  const sec = [];
  const evs = store.eventsOn ? store.eventsOn(today) : [];
  if (evs.length) sec.push(`오늘 일정(가져온 캘린더) ${evs.length}개\n${evs.map((e) => `- ${e.time ? e.time + (e.endTime ? '~' + e.endTime : '') + ' ' : ''}${e.title}`).join('\n')}`);
  if (overdue.length) sec.push(`기한이 지난 일 ${overdue.length}개\n${overdue.map((t) => '- ' + lineOf(t, now)).join('\n')}`);
  if (dueToday.length) sec.push(`오늘 할 일 ${dueToday.length}개\n${dueToday.map((t) => '- ' + lineOf(t, now)).join('\n')}`);
  if (soon.length) sec.push(`곧 다가오는 일(3일 안) ${soon.length}개\n${soon.map((t) => '- ' + lineOf(t, now)).join('\n')}`);
  if (undated.length) sec.push(`날짜 없는 할 일 ${undated.length}개\n${undated.slice(0, 8).map((t) => '- ' + t.title).join('\n')}${undated.length > 8 ? `\n외 ${undated.length - 8}개` : ''}`);
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const doneToday = store.all().todos.filter((t) => t.done && !t.deleted && t.doneAt && t.doneAt >= dayStart);
  if (doneToday.length) sec.push(`오늘 끝낸 일 ${doneToday.length}개\n${doneToday.map((t) => '- ' + t.title).join('\n')}`);
  if (!sec.length) return `${K.label(today, null, now)} 기준으로 기록된 할 일이 없습니다.`;
  return `${now.getMonth() + 1}월 ${now.getDate()}일(${K.DAY[now.getDay()]}) 요약\n\n${sec.join('\n\n')}\n\n(기록된 할 일만 보여 드립니다. 빠진 게 있으면 말씀해 주세요.)`;
}

function handle(textIn, { store, now: nowIn, ctx = {} }) {
  const now = nowIn ? new Date(nowIn) : new Date();
  const text = String(textIn || '').trim(); if (!text || text.length > 200) return null;
  const V = voice(store.settings().persona);
  const reply = (intent, t) => ({ intent, text: t });
  const listed = () => ctx.lastList || [];

  // 5단계: 구글 캘린더·Gmail(약속을 돌려줌: 쓰는 쪽은 await). 승인 대기 중이면 네/아니요를 먼저 받는다
  { const gr = require('./gcmds').handle(text, { store, now, ctx }, reply); if (gr) return gr; }

  // 7단계: 회의 녹음 요약·기분 기록
  if (!(ctx && ctx.noMeeting)) { const mr = require('./meeting').handle(text, { store, now, ctx }, reply); if (mr) return mr; }

  // 6단계: 파일 정리·문서 만들기·자료 팩(미리보기 -> 승인 -> 실행 -> 되돌리기)
  { const wr = require('./work').handle(text, { store, now, ctx }, reply); if (wr) return wr; }

  // 4단계 위임 연습: 삭제는 처음에 확인을 받고, 같은 확인이 3번 쌓이면 '다음부터 묻지 않을까요?' 하고 제안한다
  if (ctx.pending) {
    const p = ctx.pending; ctx.pending = null;
    if (p.kind === 'todo.removeAll') {
      if (/^(네|넵|응|예|그래|맞아|삭제해|지워|지워줘|ㅇㅇ|좋아|해줘)[\s.!요]*$/.test(text)) { let n = 0; for (const id of p.ids) if (store.remove(id)) n++; ctx.lastList = null; return reply('todo.removeAll', `할 일 ${n}개를 지웠어요. 되돌리려면 "방금 거 취소"를 하나씩 말해 주세요(한 번에 하나씩 돌아와요).`); }
      if (/^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소)[\s.!요]*$/.test(text)) return reply('todo.removeAll', '지우지 않았어요.');
    } else
    if (p.kind === 'memo.remove') {
      if (/^(네|넵|응|예|그래|맞아|삭제해|지워|지워줘|ㅇㅇ|좋아|해줘)[\s.!요]*$/.test(text)) { const mm = store.removeMemo(p.id); return reply('memo.remove', mm ? `메모를 지웠어요: ${mm.text.slice(0, 40)}. 마음이 바뀌면 "방금 거 취소"라고 하세요.` : '그 메모를 찾지 못했어요.'); }
      if (/^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소)[\s.!요]*$/.test(text)) return reply('memo.remove', '지우지 않았어요.');
    } else
    if (/^(네|넵|응|예|그래|맞아|삭제해|지워|지워줘|ㅇㅇ|좋아|해줘)[\s.!요]*$/.test(text)) {
      const t = store.remove(p.id); if (!t) return reply('todo.remove', V.none);
      const n = (Number(store.settings().deleteConfirms) || 0) + 1; store.setSetting('deleteConfirms', n);
      const tip = n >= 3 && store.settings().confirmDelete !== '바로' ? '\n\n같은 확인을 ' + n + '번 하셨어요. 앞으로 삭제는 묻지 않고 바로 할까요? 그러려면 "삭제는 묻지 마"라고 말해 주세요. (삭제는 언제든 "방금 거 취소"로 되돌릴 수 있어요.)' : '';
      return reply('todo.remove', V.removed(t.title) + tip);
    }
    if (/^(아니|아니요|아뇨|싫어|하지\s*마|안\s*해|취소)[\s.!요]*$/.test(text)) return reply('todo.remove', '삭제하지 않았어요.');
  }


  // 5단계: 사람 카드·일정 가져오기(계정 연결 없이 로컬로)
  { const pr = require('./people').handle(text, { store, now, ctx }, reply); if (pr) return pr; }

  // 되돌리기
  if (/^(방금|아까)?\s*(한\s*)?(거|것|일)?\s*(취소|되돌려|되돌리기|없던\s*걸로)\s*(해\s*줘|해줘|해|해요|해\s*주세요|줘|주세요)?[.!]*$/.test(text) || /^(취소|되돌려)(해\s*줘|해줘|해|해요)?[.!]*$/.test(text)) {
    const r = store.undoLast();
    if (!r) return reply('undo', '되돌릴 최근 기록이 없습니다.');
    return reply('undo', `되돌렸어요: ${r.entry.text}`);
  }

  // 설정: 별명, 말투
  if (/별명/.test(text) && /(뭐|뭔|무엇|뭘|\?|？)/.test(text) && text.length < 30) { const n = store.settings().nickname; return reply('settings.nick', n ? `지금은 "${n}"(이)라고 불러 주시면 대답해요. 바꾸려면 "OO(이)라고 불러줘"라고 말해 주세요.` : '아직 정한 별명이 없어요. "OO(이)라고 불러줘"라고 말해 주시면 앞으로 그 이름에 대답할게요.'); }
  if (/^(?:너의?\s*)?(?:별명|이름)(?:을|은)?\s*(?:지워|없애|해제|초기화|그만)/.test(text) && text.length < 30) { store.setSetting('nickname', ''); return reply('settings.nick', '별명을 지웠어요.'); }
  let m = /^(?:앞으로\s*)?(?:내가\s*)?(?:너(?:를|는)?\s*)?(.{1,12})\s*(?:이라고|라고)\s*불러\s*(?:줘|줘요|주세요)?[.!]*$/.exec(text) || /^(?:너의?\s*)?별명(?:은|을|이)?\s*(.{1,12}?)\s*(?:이야|야|로 (?:해|할래)|으로 (?:해|할래)|(?:이?라고)?\s*(?:해|불러)\s*줘?)?[.!]*$/.exec(text);
  if (m) { const nick = m[1].replace(/^["'“”‘’]|["'“”‘’]$/g, '').trim(); if (nick) { store.setSetting('nickname', nick); return reply('settings.nick', `앞으로 "${nick}"(이)라고 부르면 대답할게요.`); } }
  m = /(?:말투|성격|스타일)(?:는|를|을|은)?\s*(사무적|딱딱하게|공손하게|친근하게?|친근|편하게|짧게|간단하게)/.exec(text);
  if (m && /(해\s*줘|해줘|로|으로|바꿔|해|하자|하세요)/.test(text) && text.length < 40) {
    const w = m[1]; const persona = /사무|딱딱|공손/.test(w) ? '사무적' : /짧|간단/.test(w) ? '짧게' : '친근';
    store.setSetting('persona', persona); return reply('settings.persona', `${persona} 말투로 바꿨어요.`);
  }

  // 기능 이름이 들어 있어도 '뭐야/설명/뜻'을 묻는 말이면 실행하지 않고 설명만 한다
  const ASK = /(뭐야|뭐냐|뭔데|뭐지|뭔가요|뭐예요|무엇|무슨|설명|뜻|의미|이란|란\s*\?|어떤\s*(거|기능))/;
  if (ASK.test(text) && text.length < 40) {
    if (/프라이버시\s*장부/.test(text)) return reply('help', '프라이버시 장부는 Jade 가 무엇을 어디에 저장하고, 밖으로 나간 정보가 있는지 사실만 적어 보여 주는 기능이에요. 보려면 "프라이버시 장부 보여줘"라고 말해 주세요.');
    if (/하루의?\s*지도|오늘\s*지도/.test(text)) return reply('help', '하루의 지도는 오늘 할 일을 시간 순서로 늘어놓고, 일정 사이 넉넉한 시간을 알려 주는 기능이에요. 보려면 "오늘 하루의 지도 보여줘"라고 말해 주세요.');
    if (/방해\s*금지|먼저\s*챙기기/.test(text)) return reply('help', '먼저 챙기기는 곧 시작하는 일과 기한 지난 일을 Jade 가 먼저 조용히 알려 주는 기능이에요. 멈추려면 "방해 금지 켜 줘", 다시 켜려면 "알림 켜 줘"라고 말해 주세요.');
  }

  if (/(설명|뜻|의미|이란|뭔지|무슨\s*기능|어떻게\s*(쓰|써|하는))/.test(text) && /(할\s*일|일정|메모|요약|되돌리|지도|알림)/.test(text) && text.length < 40) return reply('help', 'Jade 가 직접 처리하는 말: 할 일 추가("내일 3시 치과 할 일에 추가해 줘"), 할 일 목록, "1번 끝났어", 삭제, 메모("메모: …"), 오늘 요약, 하루의 지도, "방금 거 취소", "왜 그랬어", 프라이버시 장부, 방해 금지 켜기/끄기, 별명·말투 바꾸기예요. 궁금한 기능 이름을 말해 주세요.');

  // 위임 설정: 삭제를 묻지 않고 바로 / 다시 묻기
  if (/^삭제(는|를)?\s*(묻지\s*(말고|마)|바로|그냥)/.test(text) && text.length < 25) { store.setSetting('confirmDelete', '바로'); return reply('settings.confirm', '알겠어요. 이제 삭제는 묻지 않고 바로 할게요. 되돌리려면 "방금 거 취소"라고 하세요. 다시 묻게 하려면 "삭제는 물어봐"라고 말해 주세요.'); }
  if (/^삭제(는|를)?\s*(물어봐|확인|물어\s*보고)/.test(text) && text.length < 25) { store.setSetting('confirmDelete', '묻기'); store.setSetting('deleteConfirms', 0); return reply('settings.confirm', '앞으로 삭제 전에 먼저 물어볼게요.'); }

  // 되감기: 최근 한 일을 시간 순으로 보고 N번까지 되돌린다
  if (/^(되감기|일(한|하는)?\s*모습\s*(되감기|보여)|방금\s*(한\s*)?일\s*(전부|목록|보여)|타임라인)[\s.!?]*$/.test(text)) {
    const l = [...store.all().log].reverse().filter((e) => e.undo && !e.undone).slice(0, 8);
    if (!l.length) return reply('rewind', '되돌릴 수 있는 최근 기록이 없습니다.');
    return reply('rewind', '최근에 한 일(위가 가장 최근)\n' + l.map((e, i) => (i + 1) + '. ' + new Date(e.at).toTimeString().slice(0, 5) + ' ' + e.text).join('\n') + '\n\n"3번까지 되돌려"처럼 말하면 위에서부터 그만큼 되돌려요.');
  }
  m = /^(\d{1,2})\s*(?:번|개)\s*(?:까지)?\s*(되돌려|취소)[\s.!요]*$/.exec(text);
  if (m) { const n = Math.min(10, Number(m[1])); const done = []; for (let i = 0; i < n; i++) { const r = store.undoLast(); if (!r) break; done.push(r.entry.text); } return reply('rewind.undo', done.length ? '되돌렸어요 (' + done.length + '개)\n' + done.map((x) => '- ' + x).join('\n') : '되돌릴 기록이 없습니다.'); }

  // 먼저 챙기기 켜기/끄기(방해 금지)
  m = /^(방해\s*금지(?:\s*모드)?|알림|먼저\s*챙기기)\s*(?:를|을)?\s*(켜|꺼|끄|켜줘|꺼줘|해제|시작|중지)/.exec(text);
  if (m && text.length < 25) { const isDnd = /방해/.test(m[1]); const on = /켜|시작/.test(m[2]); const quiet = isDnd ? on : !on; store.setSetting('quiet', quiet ? '켬' : '끔'); return reply('settings.quiet', quiet ? '알겠어요. 먼저 알려 드리는 것을 멈출게요. ("알림 켜 줘"로 다시 켜요)' : '먼저 챙겨 드릴게요. 곧 시작하는 일과 기한 지난 일을 조용히 알려 드릴게요.'); }

  // 하루의 지도
  if (/(하루의?\s*지도|오늘\s*(지도|타임라인|일정표))/.test(text) && text.length < 30) return reply('daymap', require('./care').dayMap(store, now));

  // 4단계: 행동 이유(근거) — 방금 한 일이 어떤 말에서 나왔는지 기록에서 읽어 보여 준다
  if (/^(방금\s*(한\s*)?(거|것|일)?|그거|이거)?\s*(왜|어떻게)\s*(그랬어|그렇게\s*했어|했어|한\s*거야|한거야)|(근거|이유|출처)\s*(보여\s*줘|보여줘|알려\s*줘|알려줘|뭐야)\??$/.test(text) && text.length < 30) {
    const db = store.all(); const e = [...db.log].reverse().find((x) => x.undo || x.kind); if (!e) return reply('why', '설명할 최근 기록이 없습니다.');
    const id = e.undo && e.undo.id; const item = id ? (db.todos.find((x) => x.id === id) || db.memos.find((x) => x.id === id)) : null; const hm = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    const lines = [`가장 최근에 한 일: ${e.text} (${hm(e.at)})`];
    if (item && item.source) lines.push(`근거: ${item.source}`); else if (item) lines.push('근거: 기록에 출처가 없습니다.'); else lines.push('근거: 이 기록은 설정·되돌리기라서 원본 말이 따로 없습니다.');
    if (item && item.history && item.history.length) lines.push('고친 내역: ' + item.history.map((h) => `${h.field} ${h.from || '없음'} → ${h.to || '없음'}`).join(', '));
    return reply('why', lines.join('\n'));
  }

  // 4단계: 프라이버시 장부 — 무엇이 어디에 저장되고 밖으로 나가는지 사실만
  if (/(프라이버시|개인\s*정보|밖으로\s*나간|외부로\s*나간|내\s*정보).{0,8}(장부|내역|기록|보여|알려|어디)/.test(text) && text.length < 40) {
    const db = store.all(); const nt = db.todos.filter((x) => !x.deleted).length, nm = db.memos.filter((x) => !x.deleted).length;
    return reply('privacy', ['Jade 프라이버시 장부', `- 저장 위치: 이 컴퓨터 안의 파일 하나 (${store.file || '시크릿 대화는 저장 안 함'})`, `- 저장된 것: 할 일 ${nt}개, 메모 ${nm}개, 한 일 기록 ${db.log.length}개`, `- 사람 카드 ${(store.listPeople ? store.listPeople().length : 0)}개, 가져온 일정 ${(store.eventCount ? store.eventCount() : 0)}건(.ics 파일을 이 컴퓨터에서 읽기만 함)`, (ctx.google && ctx.google.connected() ? `- 구글 연결됨(${ctx.google.status().email || '계정'}): 메일은 제목·보낸 사람·앞부분만 이 컴퓨터에 두고(${store.listMail().length}건), 답장 초안을 쓸 때만 그 메일 본문 1건을 읽어 이 컴퓨터 안 모델에게 줍니다(지금까지 ${store.settings().mailBodiesRead || 0}건). 일정·메일을 쓰거나 보내는 일은 승인 뒤에만 합니다. 밖으로 나가는 것은 구글 API 요청뿐이고 네트워크 기록에 남습니다.` : '- 메일·계정 연결: 안 됨 → 읽은 메일 0건, 밖으로 보낸 개인 정보 0건'), '- 시크릿 대화에서 한 일은 파일에 저장되지 않습니다.', '- 마이크·화면: 부를 때만 씁니다. 회의 녹음은 글로 바꾼 뒤 파일을 지우고, 화면 캡처는 저장하지 않으며 이 컴퓨터 안 모델만 봅니다. 기분 기록은 켜기 전에는 저장하지 않습니다.', '- 코딩·웹 질문을 Cyan/Crimson/Amber 에게 넘길 때 그 질문 글이 전달됩니다(웹 검색이 필요하면 검색어가 검색 사이트로 갑니다).'].join('\n'));
  }

  // 하루 요약 / 브리핑
  if (/^\s*(오늘|하루|오늘\s*하루|아침|저녁|내일)?\s*(요약|브리핑|정리)\s*(해\s*줘|해줘|좀|해|보여\s*줘|알려\s*줘)?[.!?]*$/.test(text) && /(요약|브리핑|오늘\s*정리|하루\s*정리)/.test(text) && text.length < 30) return reply('summary', summary(store, now));

  // 한 일 기록
  if (/(오늘|방금|최근)\s*(내가\s*)?(한|네가\s*한|제가\s*한|한\s*일|한거)/.test(text) && /(일|기록|뭐)/.test(text) && text.length < 30) {
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(); const l = store.recentLog(dayStart);
    if (!l.length) return reply('log', '오늘은 아직 기록된 일이 없습니다.');
    return reply('log', `오늘 기록된 일 ${l.length}개\n` + l.slice(-15).map((e) => `- ${new Date(e.at).toTimeString().slice(0, 5)} ${e.text}${e.undone ? ' (되돌림)' : ''}`).join('\n'));
  }

  // 할 일 목록: "할 일 보여줘", "오늘 할 일", "내일 일정", "일정 뭐 있어"
  if (/(할\s*일|일정|투두|todo)\s*(?:을|를|이|가|은|는)?\s*(보여|뭐|뭘|목록|리스트|알려|있어|있나|있지|확인)/i.test(text) && !/(추가|등록|넣어|적어|삭제|지워|법|방법|추천|어떻게)/.test(text) && text.length < 40) {
    const d = K.parse(text, now); let l, head;
    if (d.date) { l = store.listTodos({ date: d.date }); head = `${K.label(d.date, null, now)} 할 일`; } else { l = store.listTodos(); head = '할 일 목록'; }
    ctx.lastList = l;
    if (!l.length) return reply('todo.list', `${head}: 기록된 게 없습니다.`);
    return reply('todo.list', `${head} ${l.length}개\n${renderList(l, now)}`);
  }

  // 완료: "1번 끝냈어", "치과 완료"
  m = /^(.{1,30}?)\s*(?:번)?\s*(?:끝났어|끝냈어|끝냈다|끝|완료|다\s*했어|했어|마쳤어|처리했어|완료했어)(?:요|해\s*줘|해줘|로 표시|로 해\s*줘)?[.!]*$/.exec(text);
  if (m && !/\?$/.test(text) && (/^\d+\s*번?$/.test(m[1].trim()) || /(완료|끝)/.test(text) || ctx.lastList)) {
    const key = m[1].replace(/번$/, '').trim(); const r = store.findTodo(key, listed());
    if (r.todo) { store.complete(r.todo.id); return reply('todo.done', V.done(r.todo.title)); }
    if (r.ambiguous) { ctx.lastList = r.ambiguous; return reply('todo.done', `비슷한 항목이 여러 개예요. 번호로 알려 주세요.
${renderList(r.ambiguous, now)}`); }
    if (/^\d+$/.test(key) || /(완료|끝)/.test(text)) return reply('todo.done', V.none);
  }

  // 고치기: "치과 4시로 바꿔줘", "1번 금요일로 미뤄줘", "치과 제목을 병원으로 바꿔줘"(되돌리기 가능)
  m = /^(.{1,30}?)\s*(?:을|를|은|는)?\s+(.{1,30}?)\s*(?:으로|로)\s*(?:바꿔|변경|미뤄|옮겨|수정|고쳐|당겨)\s*(?:줘|줘요|주세요|봐)?[.!]*$/.exec(text);
  if (m && !/\?$/.test(text) && !/(알람|말투|별명|폴더|녹음|소리)/.test(text)) {
    const key = m[1].replace(/번$/, '').replace(/(?:할\s*일|일정)(?:에서|을|를|의)?$/, '').trim(); const r = key ? store.findTodo(key, listed()) : { todo: null };
    if (r.todo) {
      const whenText = m[2].replace(/^(?:제목|이름)\s*(?:을|를)?\s*/, ''); const isTitle = /^(?:제목|이름)/.test(m[2]);
      if (isTitle) { const nt = trim(whenText); if (nt) { const t = store.edit(r.todo.id, { title: nt }); ctx.lastList = null; return reply('todo.edit', `제목을 바꿨어요: ${t.title}. (되돌리려면 "방금 거 취소")`); } }
      else { const dt = K.parse(whenText, now); if (dt.date || dt.time) { const patchv = {}; if (dt.date) patchv.date = dt.date; if (dt.time) patchv.time = dt.time; const t = store.edit(r.todo.id, patchv); ctx.lastList = null; return reply('todo.edit', `바꿨어요: ${lineOf(t, now)} (되돌리려면 "방금 거 취소")`); } }
    }
    if (r.ambiguous) { ctx.lastList = r.ambiguous; return reply('todo.edit', `비슷한 항목이 여러 개예요. 번호로 알려 주세요.\n${renderList(r.ambiguous, now)}`); }
  }

  // 전부 지우기: 몇 개인지 알려 주고 확인 뒤에만
  if (/^(?:내\s*)?(?:할\s*일|일정)?\s*(?:전부|모두|다|전체)\s*(?:다\s*)?(?:삭제|지워|지우|없애|비워)|^(?:내\s*)?할\s*일(?:을|들?)?\s*(?:전부\s*|다\s*)?(?:비워|지워|삭제)/.test(text) && !/\?$/.test(text) && !/메모/.test(text)) {
    const all = store.listTodos(); if (!all.length) return reply('todo.removeAll', V.none);
    ctx.pending = { kind: 'todo.removeAll', ids: all.map((t) => t.id) }; return reply('todo.removeAll.ask', `열린 할 일 ${all.length}개를 전부 지울까요? "네"라고 하면 지워요.\n` + renderList(all.slice(0, 8), now) + (all.length > 8 ? `\n… 외 ${all.length - 8}개` : ''));
  }

  // 삭제: "1번 삭제", "치과 지워 줘"
  m = /^(.{1,30}?)\s*(?:번)?\s*(?:삭제|지워|빼|없애|제거)\s*(?:해\s*줘|해줘|줘|해|해요)?[.!]*$/.exec(text);
  if (m && !/\?$/.test(text)) {
    const key = m[1].replace(/번$/, '').replace(/(?:할\s*일|일정)(?:에서|을|를)?$/, '').trim();
    if (/^메모/.test(key)) { /* 메모 삭제는 아래 */ } else {
      const r = store.findTodo(key, listed());
      if (r.todo) {
        if (store.settings().confirmDelete === '바로') { store.remove(r.todo.id); return reply('todo.remove', V.removed(r.todo.title)); }
        ctx.pending = { kind: 'remove', id: r.todo.id }; return reply('todo.remove.ask', '"' + r.todo.title + '"을(를) 삭제할까요? "네"라고 하면 지워요. (지운 뒤에도 "방금 거 취소"로 되돌릴 수 있어요.)');
      }
      if (r.ambiguous) { ctx.lastList = r.ambiguous; return reply('todo.remove', `비슷한 항목이 여러 개예요. 번호로 알려 주세요.\n${renderList(r.ambiguous, now)}`); }
      if (/^\d+$/.test(key) || /(할\s*일|일정)/.test(text)) return reply('todo.remove', V.none);
    }
  }

  // 메모 삭제: "와이파이 메모 지워줘", "메모에서 와이파이 삭제" (확인 뒤 지움, 되돌리기 가능)
  m = /^(?:메모(?:에서|중에서|의)?\s*)?(.{1,20}?)\s*(?:메모\s*)?(?:삭제|지워|지우|없애|제거)\s*(?:해\s*줘|해줘|줘|해|해요)?[.!]*$/.exec(text);
  if (m && /메모/.test(text) && !/\?$/.test(text) && !/할\s*일/.test(text)) {
    if (/^(?:전부|모두|다|전체)$/.test(m[1].replace(/메모/g, '').trim())) return reply('memo.remove', '메모를 한꺼번에 전부 지우는 건 안전하게 막아 뒀어요. 지울 메모의 단어를 말해 주세요. 예: "와이파이 메모 지워줘"');
    const hits = store.searchMemos(m[1].replace(/메모/g, '').trim()); if (hits.length === 1) { ctx.pending = { kind: 'memo.remove', id: hits[0].id }; return reply('memo.remove.ask', `이 메모를 지울까요? "${hits[0].text.slice(0, 50)}" ("네" / "아니요")`); }
    if (hits.length > 1) return reply('memo.remove', `비슷한 메모가 ${hits.length}개예요. 더 구체적으로 말해 주세요.\n` + hits.slice(0, 5).map((x) => '- ' + x.text.slice(0, 40)).join('\n')); return reply('memo.remove', '그런 메모를 찾지 못했어요.');
  }
  // 메모 목록/찾기
  m = /^메모(?:에서|중에서)?\s*(.{0,20}?)\s*(?:찾아|검색|보여|알려|뭐)\s*(?:줘|줘요|주세요|봐)?[.!?]*$/.exec(text) || /^(.{1,20}?)\s*메모\s*(?:찾아|검색|보여|있어)\s*(?:줘|줘요|봐|\?)?[.!?]*$/.exec(text);
  if (m || /^(내\s*)?메모\s*(목록|보여\s*줘|보여줘|전체)[.!?]*$/.test(text)) {
    const q = m ? trim(m[1]) : '';
    const l = q ? store.searchMemos(q) : store.listMemos(10);
    if (!l.length) return reply('memo.list', q ? `"${q}"가 들어간 메모는 기록에 없습니다.` : '저장된 메모가 없습니다.');
    return reply('memo.list', `${q ? `"${q}" 메모` : '최근 메모'} ${l.length}개\n` + l.slice(0, 10).map((x) => `- ${x.text} (${x.created.slice(0, 10)})`).join('\n'));
  }

  // 메모 저장: "메모: …", "… 메모해 줘", "… 기억해 줘"
  m = /^(?:메모|기록|기억)\s*[:：]\s*(.+)$/.exec(text) || /^(.{2,150}?)\s*(?:라고|이라고)?\s*(?:메모|기록|기억)\s*(?:해|해줘|해\s*줘|해\s*둬|해둬|해\s*주세요|해주세요|남겨|남겨줘|남겨\s*줘)[.!]*$/.exec(text);
  if (m) {
    const body = trim(m[1]); if (body) { const x = store.addMemo({ text: body, source: `사용자 말: "${text}"` }); return reply('memo.add', V.memo(x.text)); }
  }

  // 할 일 추가
  let title = null;
  m = /^(?:할\s*일|투두|todo|일정)\s*(?:추가|등록)?\s*[:：]\s*(.+)$/i.exec(text) || /^(?:할\s*일|일정)\s*(?:추가|등록)\s*(?:해\s*줘|해줘)?\s+(.+)$/.exec(text);
  if (m) title = m[1];
  if (!title) { m = /^(.{2,100}?)\s*(?:을|를)?\s*(?:할\s*일|일정|투두)(?:에|로|으로)?\s*(?:추가해?|등록해?|넣어|넣어줘|적어|적어줘|올려)(?:\s*줘|\s*주세요|\s*놔|\s*둬)?[.!]*$/.exec(text); if (m) title = m[1]; }
  if (!title && !/\?/.test(text) && text.length <= 80) {
    m = /^(.{2,70}?(?:야|해야)\s*(?:해|돼|된다|함|해요|합니다))[.!]*$/.exec(text); // "내일 3시에 치과 가야 해" -> 문장 그대로(날짜만 뺌)
    if (m) title = m[1];
    else { m = /^(.{2,70}?)\s*(?:까먹지|잊지|잊어버리지)\s*않게.*$/.exec(text); if (m) title = m[1]; }
  }
  if (title) {
    const body = trim(title); const d = K.parse(body, now);
    const t = trim(d.rest).replace(/^(?:에|에는|은|는|까지)\s+/, '').replace(/\s*(?:에|까지)$/, '').trim();
    if (!t) return reply('todo.add', '무엇을 할 일로 넣을까요? 예: "내일 오후 3시 치과 가기 추가해 줘"');
    const todo = store.addTodo({ title: t, date: d.date, time: d.time, source: `사용자 말: "${text}"` });
    ctx.lastList = null;
    return reply('todo.add', V.added(todo.title, K.label(todo.date, todo.time, now)));
  }
  return null;
}

module.exports = { handle, summary, voice, renderList };
