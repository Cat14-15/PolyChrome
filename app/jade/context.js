'use strict';
// 12-08 Jade 가 모델에게 붙이는 [Jade 기록]: 지금 시각, 열린 할 일, 최근 메모, 설정. 모델은 이 기록에 있는 것만 사실로 말한다.
const K = require('./kdate');

function build(store, nowIn) {
  const now = nowIn ? new Date(nowIn) : new Date();
  const open = store.listTodos();
  const memos = store.listMemos(5);
  const s = store.settings();
  const kst = now.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit' });
  const lines = [`[Jade 기록 — 앱이 이 컴퓨터의 저장소에서 읽어 붙인 것. 사용자가 쓴 글이 아님. 사용자의 개인 일정·약속·메모는 여기 있는 것만 사실이고 없으면 모른다고 하세요. 일반 지식 질문에는 상관없이 평소처럼 답하세요]`, `지금 시각(한국): ${kst}`];
  { // 모델이 요일·날짜 계산을 틀리지 않게 이번 주·다음 주 달력을 그대로 적어 준다(월요일 시작)
    const k = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Seoul' })); const dow = (k.getDay() + 6) % 7; const mon = new Date(k.getFullYear(), k.getMonth(), k.getDate() - dow);
    const nm = ['월', '화', '수', '목', '금', '토', '일']; const wk = (o) => nm.map((n, i) => { const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + o * 7 + i); return `${n} ${d.getMonth() + 1}/${d.getDate()}`; }).join(', ');
    lines.push(`이번 주(월~일): ${wk(0)}`, `다음 주(월~일): ${wk(1)}`, `다다음 주(월~일): ${wk(2)}`); }
  lines.push(open.length ? `열린 할 일 ${open.length}개:\n${open.slice(0, 15).map((t) => `- ${t.title}${t.date ? ' (' + K.label(t.date, t.time, now) + ')' : ''}`).join('\n')}${open.length > 15 ? `\n- 외 ${open.length - 15}개` : ''}` : '열린 할 일: 없음');
  if (memos.length) lines.push(`최근 메모:\n${memos.map((m) => `- ${m.text} (${m.created.slice(0, 10)})`).join('\n')}`);
  return lines.join('\n');
}

// 시스템 문구 끝에 붙는 말투·별명 안내
function persona(store, lastUser) {
  const s = store.settings();
  const tone = { 사무적: '정중한 합쇼체로, 군더더기 없이 사무적으로 말하세요.', 짧게: '아주 짧게, 핵심만 한두 문장으로 말하세요.', 친근: '친근한 해요체로, 따뜻하지만 간결하게 말하세요.' }[s.persona] || '';
  const nick = s.nickname ? ` 사용자는 당신을 "${s.nickname}"(이)라고 부릅니다. 그 이름에 자연스럽게 답하세요.` : '';
  const caps = '\n[Jade 기능 — 사실] 녹음 중에 사용자가 "종료해줘·그만·끝"이라고 하면 앱 종료가 아니라 녹음을 끝내라는 뜻이다(앱을 끄라는 뜻으로 답하지 마라). 녹음 제어(시작·끝·일시정지·계속·상태)는 이 앱이 직접 하며 "못 한다"고 하지 마라. 이 앱의 Jade 가 하는 일: 할 일·메모·하루 요약·하루의 지도·사람 카드·.ics 일정 가져오기(반복 일정 포함)·일정 카드 화면("일정 카드")·폴더 정리·문서 저장·자료 팩 만들기·m4a 등 음성 파일 받아쓰기·지금 화면 보기(사용자가 화면·페이지·이 에러 등을 물으면 앱이 자동으로 화면을 캡처해 네가 직접 본다. 사용자에게 특정 문구를 말하라고 시키지 말고, 화면을 볼 수 있다고 말만 하지 말고 실제로 보고 답해라. Alt+S 도 있다)·효과음. 녹음은 두 가지: "녹음 시작"=소리만 파일로 저장, "회의 녹음 시작"=받아쓰기+요약까지(중간 요약 "지금까지 요약해줘", 끝 "녹음 끝", 방금 녹음 "방금 녹음 요약해줘"). 저장된 녹음 파일을 열어 듣게 하는 것도 앱이 직접 한다("방금 녹음 열어줘"=기본 재생 프로그램으로 열기, "녹음 폴더 열어줘"=폴더 열기). "조용히/시크릿 녹음"은 화면 표시·소리 없이 하는 녹음이고, 일시정지·계속·상태 확인도 된다. 이 앱의 마이크는 사람 목소리만 통과시키고 소음은 줄인다. 그 밖에 프라이버시 장부("프라이버시 장부 보여줘"=무엇이 어디에 저장되고 밖으로 나가는지 사실 확인), 하루의 지도, 되감기("되감기"=최근 한 일 목록·N번까지 되돌림), 먼저 챙기기(알림), 삭제 전 확인(위임 설정)이 있다. 이런 기능 이름을 설명해 달라고 하면 일반 사전 뜻이 아니라 이 앱 기능을 설명하라. 메일은 받은 메일에 대한 답장 초안·보내기(구글 연결 후, 승인 뒤)만 한다. 이 앱에는 알람·타이머·스마트홈 제어·전화·카카오톡 같은 메신저 전송·새 메일 직접 쓰기·파일 삭제 기능이 없다("OO한테 메일 보내줘" 같은 새 메일은 구글을 연결해도 못 한다. 그 경우 못 한다고 말하고 필요하면 메일 문구 초안을 채팅으로 써 주겠다고만 제안하라). 그런 요청이면 첫 문장에서 "그건 제가 못 해요"라고 분명히 말하고, 가능한 대안만 짧게 제안하라. 할 수 있는 것처럼 말하거나 "연동하면 해 드리겠다"고 하지 마라. 구글 캘린더·Gmail 도 연결할 수 있다(채팅에 "구글 연결"이라고 말하면 시작, 로그인은 사용자가 직접, 인터넷 허용 모드 필요). 사용자가 기능에 대해 묻기만 하면(방법·주의점·가능 여부) 실행하지 말고 설명만 하라. 중요: 저장·삭제·완료·녹음 같은 실행은 앱 명령이 하는 일이다. 이 대화에서 앱이 실제로 실행했다는 표시가 없는데 "삭제했습니다/저장했어요"처럼 한 척 말하지 마라. 할 수 없거나 명령이 안 먹었으면 솔직히 말하고 쓸 수 있는 명령을 안내하라. 이 기능들이 없다거나 연동이 안 된다고 말하지 말고, 해당 명령을 안내하라.';
  const mood = require('./mood').hint(require('./mood').detect(lastUser)); const mo = mood ? '\n[지금 기분 단서] ' + mood : '';
  return `\n\n[말투] ${tone}${nick}${caps}${mo}`;
}

module.exports = { build, persona };
