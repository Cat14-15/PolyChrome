'use strict';
// 12-08 Jade 5단계(계정 연결 없이 되는 부분): 사람 카드(말투·마지막 연락·약속) + .ics 일정 가져오기. 모델 없이 앱이 직접 처리.
// 정확성: 카드에 있는 것만 말하고, 없는 건 "기록에 없습니다". 약속·연락 날짜는 사용자가 말한 것만 저장(출처 포함).
const fs = require('fs');
const K = require('./kdate');
const ICS = require('./ics');

const NAME = '([가-힣A-Za-z0-9]{1,12}?)\\s*(?:님|씨)?';
const QUESTION = /(뭐야|뭔가|뭐예요|뭐지|설명|뜻|의미|방법|하는\s*법|어떻게|왜)/;
const TONES = { 공손: '공손(존댓말)', 존댓말: '공손(존댓말)', 사무적: '사무적', 편하게: '편한 말투', 반말: '편한 말투', 친근: '친근' };
const reD = (d) => d && K.label(d, null, new Date());

function card(p, now) {
  const L = [`${p.name} 카드`];
  L.push(`- 말투: ${p.tone || '기록에 없습니다'}`);
  if (p.lastContact) {
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(p.lastContact + 'T00:00:00')) / 86400000);
    L.push(`- 마지막 연락: ${K.label(p.lastContact, null, now)}${days > 30 ? ` (${days}일 전이라 달라졌을 수 있어요. 다시 확인해 보세요)` : ''}`);
  } else L.push('- 마지막 연락: 기록에 없습니다');
  const open = p.promises.filter((x) => !x.done);
  L.push(open.length ? '- 열린 약속:' : '- 열린 약속: 없음');
  open.forEach((x, i) => L.push(`  ${i + 1}. ${x.text}${x.date ? ' — ' + K.label(x.date, null, now) : ''}`));
  const doneN = p.promises.length - open.length; if (doneN) L.push(`- 지킨 약속 ${doneN}개`);
  if (p.notes.length) L.push('- 메모: ' + p.notes.slice(-3).map((n) => n.text).join(' / '));
  return L.join('\n');
}

function handle(text, { store, now, ctx = {} }, reply) {
  let m;
  const isQ = QUESTION.test(text) || /\?$/.test(text);
  // 목록
  if (/^(사람|연락처|관계)\s*카드\s*(목록|보여\s*줘|보여줘|전부|모두)?[\s.!?]*$/.test(text) || /^카드\s*목록[\s.!?]*$/.test(text)) {
    const l = store.listPeople(); if (!l.length) return reply('people.list', '만든 사람 카드가 없습니다. 예: "민수 카드 만들어 줘"');
    return reply('people.list', `사람 카드 ${l.length}개\n` + l.map((p) => `- ${p.name}${p.lastContact ? ' (마지막 연락 ' + K.label(p.lastContact, null, now) + ')' : ''}${p.promises.some((x) => !x.done) ? ' · 열린 약속 ' + p.promises.filter((x) => !x.done).length + '개' : ''}`).join('\n'));
  }
  // 일정 가져오기(.ics 파일; 읽기 전용, 네트워크 없음)
  m = /^(?:캘린더|일정)\s*(?:파일\s*)?(?:가져오기|불러오기|가져와|불러와)[\s:：]*["']?(.+?\.ics)["']?[\s.!]*$/i.exec(text) || /^["']?(.+?\.ics)["']?\s*(?:파일\s*)?(?:의\s*)?(?:일정\s*)?(?:가져와|불러와|가져오기)[\s.!]*$/i.exec(text);
  if (m) {
    const path = m[1].trim(); let raw;
    try { raw = fs.readFileSync(path, 'utf8'); } catch { return reply('events.import', `파일을 읽지 못했어요: ${path}\n(.ics 파일의 전체 경로를 알려 주세요)`); }
    const { events, skippedRepeat } = ICS.parse(raw); if (!events.length) return reply('events.import', '그 파일에서 일정을 찾지 못했어요.');
    const n = store.importEvents(events, path);
    return reply('events.import', `일정 ${n}건을 가져왔어요 (읽기 전용, 이 컴퓨터 안에서만 읽었고 밖으로 나가지 않았어요).` + (skippedRepeat ? `\n반복 일정 ${skippedRepeat}건은 첫 날짜만 읽었어요(반복은 아직 펼치지 못해요).` : '') + '\n"오늘 일정"이나 "하루의 지도"에서 볼 수 있어요.');
  }
  if (/^(?:내\s*)?(?:일정|캘린더)\s*(?:카드|화면|창|달력)\s*(?:보여\s*줘|열어\s*줘|띄워\s*줘|켜\s*줘|보기)?[\s.!]*$/.test(text) || /^(?:내\s*)?(?:일정|캘린더)\s*(?:보여\s*줘|열어\s*줘|띄워\s*줘)[\s.!]*$/.test(text)) return reply('events.view', '일정 카드 화면을 열었어요. 오늘부터 2주 동안의 일정과 날짜 있는 할 일이 날짜별 카드로 보여요.');
  if (/^(가져온|불러온)\s*일정\s*(전부\s*)?(지워|삭제|비워)/.test(text)) { const n = store.clearEvents(); return reply('events.clear', n ? `가져온 일정 ${n}건을 지웠어요. (할 일에는 영향 없음)` : '가져온 일정이 없습니다.'); }
  if (/^(가져온\s*)?(일정|캘린더)\s*(몇\s*개|개수|상태)[\s.!?]*$/.test(text)) return reply('events.count', `가져온 일정은 ${store.eventCount()}건입니다.`);

  if (isQ) return null;

  // 카드 만들기
  m = new RegExp('^' + NAME + '\\s*카드\\s*(?:를\\s*|좀\\s*)?(?:만들어|만들|추가|등록)').exec(text);
  if (m && text.length < 40) {
    const p = store.addPerson({ name: m[1], source: `사용자 말: "${text}"` });
    return reply('person.add', p.existed ? `${p.name} 카드는 이미 있어요.\n\n${card(p, now)}` : `${p.name} 카드를 만들었어요. 말투·마지막 연락·약속을 말해 주시면 채워 둘게요. (잘못 만들었으면 "방금 거 취소")`);
  }
  // 카드 보기 / 삭제
  m = new RegExp('^' + NAME + '\\s*카드\\s*(?:를\\s*|좀\\s*)?(보여|알려|열어|확인)').exec(text);
  if (m) { const p = store.findPerson(m[1]); return reply('person.show', p ? card(p, now) : `${m[1]} 카드가 없습니다. "${m[1]} 카드 만들어 줘"라고 하면 만들어요.`); }
  m = new RegExp('^' + NAME + '\\s*카드\\s*(?:를\\s*)?(지워|삭제)').exec(text);
  if (m) { const p = store.findPerson(m[1]); if (!p) return reply('person.remove', `${m[1]} 카드가 없습니다.`); store.removePerson(p.id); return reply('person.remove', `${p.name} 카드를 지웠어요. 마음이 바뀌면 "방금 거 취소"라고 하세요.`); }
  // 말투
  m = new RegExp('^' + NAME + '\\s*(?:한테는?|에게는?|랑은|와는)\\s*(공손|존댓말|사무적|편하게|반말|친근)\\S*\\s*(?:쓰|써|하|해|말해|보내|대해)').exec(text);
  if (m && text.length < 40) {
    let p = store.findPerson(m[1]); if (!p) p = store.addPerson({ name: m[1], source: `사용자 말: "${text}"` });
    store.editPerson(p.id, { tone: TONES[m[2]] }); return reply('person.tone', `${p.name}에게는 ${TONES[m[2]]}로 기록했어요. 글 초안을 쓸 때 이 말투를 참고할게요.`);
  }
  // 마지막 연락
  m = new RegExp('^' + NAME + '\\s*(?:한테|에게|랑|와|하고)\\s*(오늘|어제|그저께|엊그제)?\\s*(연락|통화|만났|만났어|통화했|연락했)').exec(text);
  if (m && /(했|만났|함)/.test(text) && text.length < 40) {
    let p = store.findPerson(m[1]); if (!p) p = store.addPerson({ name: m[1], source: `사용자 말: "${text}"` });
    const off = { 오늘: 0, 어제: 1, 그저께: 2, 엊그제: 2 }[m[2] || '오늘']; const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off, 12);
    const ymd = K.ymd(d); store.editPerson(p.id, { lastContact: ymd }); return reply('person.contact', `${p.name} 마지막 연락을 ${K.label(ymd, null, now)}로 기록했어요.`);
  }
  // 약속
  m = new RegExp('^' + NAME + '\\s*(?:한테|에게)\\s*(.+?)\\s*(?:기로\\s*했어|겠다고\\s*했어|약속했어|하기로\\s*함)[\\s.!]*$').exec(text);
  if (m && text.length < 60) {
    let p = store.findPerson(m[1]); if (!p) p = store.addPerson({ name: m[1], source: `사용자 말: "${text}"` });
    const d = K.parse(m[2], now); const what = (d.rest || '').replace(/^\s*(?:까지|에는|에|은|는)\s+/, '').replace(/\s*까지$/, '').trim() || m[2];
    const verb = /기로\s*했어|함/.test(text) ? '기로' : /겠다고/.test(text) ? '겠다고' : '';
    const body = verb === '기로' ? what + '기' : what;
    store.editPerson(p.id, { promise: body, date: d.date, source: `사용자 말: "${text}"` });
    return reply('person.promise', `${p.name}${(() => { const c = p.name.charCodeAt(p.name.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '과' : '와'; })()}의 약속으로 기록했어요: ${body}${d.date ? ' — ' + K.label(d.date, null, now) : ''}\n(할 일에도 넣고 싶으면 "${body} 할 일에 추가해 줘")`);
  }
  m = new RegExp('^' + NAME + '\\s*(?:한테|에게)?\\s*약속\\s*(\\d+)\\s*번?\\s*(?:완료|끝|지켰)').exec(text);
  if (m) { const p = store.findPerson(m[1]); if (!p) return reply('person.promise.done', `${m[1]} 카드가 없습니다.`); const t = store.donePromise(p.id, m[2]); return reply('person.promise.done', t ? `${p.name} 약속을 지켰다고 표시했어요: ${t.text}` : '그 번호의 열린 약속이 없습니다.'); }
  // 메모
  m = new RegExp('^' + NAME + '\\s*(?:에\\s*대해|은|는|이|가)\\s*(.{3,60}?)\\s*(?:라고|이라고)\\s*(?:메모|적어|기억)').exec(text);
  if (m) { const p = store.findPerson(m[1]); if (!p) return null; store.editPerson(p.id, { note: m[2] }); return reply('person.note', `${p.name} 카드에 메모했어요: ${m[2]}`); }
  return null;
}

module.exports = { handle, card };
