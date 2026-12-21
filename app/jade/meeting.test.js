'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Store = require('./store');
const { handle } = require('./commands');
const mood = require('./mood');
const ctxP = require('./context');
const { actionItems } = require('./meeting');

const NOW = new Date(2026, 11, 8, 10, 0, 0);
const SUM = '## 요약\n- 다음 주 출시 일정을 논의함\n\n## 결정\n- 출시일은 금요일\n\n## 할 일\n- 김대리: 금요일까지 배포 점검\n- 보고서 초안 작성 [확인 필요]\n\n## 확인 필요\n- 예산 금액';
function setup(over = {}) {
  const store = Store.create({ dir: '', memory: true, now: () => NOW }); const log = [];
  const meeting = { start: async () => { log.push('start'); return { ok: true }; }, stop: async () => { log.push('stop'); return { file: 'C:\\tmp\\m1.wav' }; }, latest: () => 'C:\\tmp\\m1.wav', cleanup: (f) => log.push('cleanup:' + f),
    transcribe: async (f) => { log.push('transcribe:' + f); return { text: '오늘 회의에서는 다음 주 출시 일정을 논의했고 출시일은 금요일로 정했습니다. 김대리가 배포 점검을 하기로 했습니다.' }; }, summarize: async () => SUM, ...over };
  const ctx = { meeting };
  return { store, log, ctx, say: async (t) => handle(t, { store, now: NOW, ctx }) };
}

test('회의 요약: 파일 경로 -> 요약 + 승인 -> 메모·할 일 저장, 녹음 원본은 그대로', async () => {
  const { store, log, say, ctx } = setup();
  const r = (await say('녹음 요약 C:\\회의\\mtg.mp3')).text; assert.ok(r.includes('출시일은 금요일') && r.includes('할 일 2개') && r.includes('녹음 파일: C:\\회의\\mtg.mp3'), r);
  assert.ok(!log.some((x) => x.startsWith('cleanup'))); assert.strictEqual(store.listTodos().length, 0); assert.strictEqual(store.listMemos().length, 0);
  assert.ok((await say('네')).text.includes('할 일 2개'));
  assert.strictEqual(store.listTodos().length, 2); assert.ok(store.listTodos()[0].source.includes('mtg.mp3')); assert.ok(store.listMemos()[0].text.includes('회의 요약'));
  assert.ok(!ctx.mpending);
});

test('녹음 시작 -> 끝: 요약 뒤 임시 녹음 파일 삭제, 아니요면 저장 안 함', async () => {
  const { store, log, say } = setup();
  assert.ok((await say('회의 녹음 시작')).text.includes('시작했어요'));
  const r = (await say('녹음 끝')).text; assert.ok(r.includes('녹음이 끝났어요') && r.includes('저장 위치') && !r.includes('출시일'), r); // 끝나도 요약부터 하지 않는다
  assert.ok(!log.includes('cleanup:C:\\tmp\\m1.wav')); // 파일은 그대로 둔다
  const s = (await say('방금 녹음 요약해줘')).text; assert.ok(s.includes('요약') && s.includes('넣을까요'), s);
  assert.ok((await say('아니요')).text.includes('저장하지 않았어요')); assert.strictEqual(store.listTodos().length, 0);
});

test('너무 짧은 받아쓰기·오류는 지어내지 않는다', async () => {
  const a = setup({ transcribe: async () => ({ text: '네 네' }) }); assert.ok((await a.say('녹음 요약 D:\\a.wav')).text.includes('거의 알아듣지'));
  const b = setup({ transcribe: async () => ({ error: '받아쓰기 모델이 없습니다' }) }); assert.ok((await b.say('녹음 요약 D:\\a.wav')).text.includes('모델이 없습니다'));
  const c = setup({ summarize: async () => '' }); assert.ok((await c.say('녹음 요약 D:\\a.wav')).text.includes('만들지 못했어요'));
});

test('질문·일반 대화는 녹음 명령이 아니다. 시크릿(ctx.meeting 없음)에서는 녹음 안 함', async () => {
  const { say, log } = setup();
  for (const t of ['회의 녹음 요약이 뭐야', '녹음 잘하는 법 알려줘', '회의 요약 잘하는 법', '녹음기 추천해줘']) assert.strictEqual(await say(t), null, t);
  assert.strictEqual(log.length, 0);
  const store = Store.create({ dir: '', memory: true, now: () => NOW });
  assert.strictEqual(await handle('회의 녹음 시작', { store, now: NOW, ctx: {} }), null);
});

test('actionItems: 할 일 구역만, 없음은 제외', () => {
  assert.deepStrictEqual(actionItems('## 요약\n- a\n## 할 일\n- 없음\n'), []);
  assert.strictEqual(actionItems(SUM).length, 2);
});

test('기분: 글자 단서만, 단어를 묻는 말은 제외, 기록은 켰을 때 횟수만', async () => {
  assert.strictEqual(mood.detect('오늘 너무 피곤해'), 'tired'); assert.strictEqual(mood.detect('일이 많아서 스트레스 받아'), 'stressed');
  assert.strictEqual(mood.detect('합격했어!'), 'happy'); assert.strictEqual(mood.detect('피곤하다 영어로 뭐야'), null); assert.strictEqual(mood.detect('스트레스 푸는 법 추천해줘'), null); assert.strictEqual(mood.detect('안녕'), null);
  const { store, say } = setup();
  await say('오늘 너무 피곤해'); assert.strictEqual((store.all().moods || []).length, 0); // 기본은 저장 안 함
  assert.ok((await say('기분 기록 보여줘')).text.includes('꺼져 있어요'));
  await say('기분 기록 켜줘'); await say('오늘 너무 피곤해'); await say('스트레스 받아');
  const rec = store.all().moods; assert.strictEqual(rec.length, 2); assert.ok(!JSON.stringify(rec).includes('피곤해')); // 말 내용은 저장 안 함
  assert.ok((await say('기분 기록 보여줘')).text.includes('피곤 1회'));
  assert.ok((await say('기분 기록 지워줘')).text.includes('2건')); assert.strictEqual(store.all().moods.length, 0);
  assert.ok(ctxP.persona(store, '오늘 너무 피곤해').includes('[지금 기분 단서]')); assert.ok(!ctxP.persona(store, '안녕').includes('기분 단서'));
});

test('녹음 제어: 시작 옵션(먼 소리·파일 저장)·일시정지·계속·소리 크기·파일 저장', async () => {
  const calls = []; const { say } = setup({ start: async (o) => { calls.push(['start', o]); return { ok: true, level: o.level || '크게' }; }, pause: async () => { calls.push('pause'); return { ok: true }; }, resume: async () => { calls.push('resume'); return { ok: true }; },
    setLevel: async (l) => { calls.push(['level', l]); return { ok: true }; }, setKeep: async (k) => { calls.push(['keep', k]); return { ok: true }; } });
  assert.ok((await say('회의 녹음 시작 먼 소리도 잘 잡게')).text.includes('회의 녹음 시작했어요')); assert.deepStrictEqual(calls[0], ['start', { secret: false, audio: false, keep: false, level: '아주 크게' }]);
  await say('녹음 시작 파일도 저장'); assert.deepStrictEqual(calls[1], ['start', { secret: false, audio: true, keep: true, level: undefined }]);
  assert.ok((await say('녹음 일시정지')).text.includes('멈췄어요')); assert.ok((await say('녹음 계속')).text.includes('이어서'));
  assert.ok((await say('소리 아주 크게')).text.includes('아주 크게')); assert.deepStrictEqual(calls.at(-1), ['level', '아주 크게']);
  await say('소리 크게 해줘'); assert.deepStrictEqual(calls.at(-1), ['level', '크게']);
  assert.ok((await say('녹음 파일 저장해줘')).text.includes('저장해요')); assert.deepStrictEqual(calls.at(-1), ['keep', true]);
  await say('녹음 파일 저장 안 해'); assert.deepStrictEqual(calls.at(-1), ['keep', false]);
});

test('중간(실시간) 요약: 저장을 묻지 않고 녹음은 계속, 끝낼 때는 새 방식 결과({text,file})로 요약', async () => {
  const { say, ctx } = setup({ partial: async () => ({ text: '지금까지 회의에서는 출시 일정과 예산 이야기를 하고 있습니다. 출시일은 금요일로 말했습니다.' }),
    stop: async () => ({ text: '오늘 회의에서는 다음 주 출시 일정을 논의했고 출시일은 금요일로 정했습니다. 김대리가 배포 점검을 하기로 했습니다.', file: 'C:/Users/u/Documents/Jade/meeting/회의-20261208-1000.wav' }) });
  const p = (await say('지금까지 요약해줘')).text; assert.ok(p.includes('중간 요약') && p.includes('계속 되고') && !p.includes('할까요'), p); assert.ok(!ctx.mpending);
  const f = (await say('녹음 끝')).text; assert.ok(f.includes('녹음이 끝났어요') && f.includes('회의-20261208-1000.wav') && !f.includes('넣을까요'), f);
  const b = setup({ partial: async () => ({ text: '네' }) }); assert.ok((await b.say('중간 요약')).text.includes('거의 없어요'));
  const c = setup({ stop: async () => ({ text: '오늘 회의에서는 다음 주 출시 일정을 논의했고 출시일은 금요일로 정했습니다. 김대리가 배포 점검을 하기로 했습니다.', file: null }) }); assert.ok((await c.say('녹음 끝')).text.includes('따로 저장하지 않았어요'));
});

test('조용한 녹음·녹음 모드·상태·표시줄', async () => {
  const calls = []; const { say } = setup({ start: async (o) => { calls.push(['start', o]); return { ok: true, level: '크게' }; }, stop: async () => ({ text: '' }),
    status: async () => ({ on: true, paused: false, secret: true, time: '1:05' }), setSecret: async (h) => { calls.push(['secret', h]); return { ok: true }; } });
  const a = (await say('조용히 녹음 시작')).text; assert.strictEqual(calls[0][1].secret, true); assert.ok(a.includes('조용히 녹음 시작') && a.includes('몰래') && a.includes('불법') && a.length < 140, a);
  await say('비밀 녹음 모드 켜줘'); assert.strictEqual(calls[1][1].secret, true);
  await say('녹음 모드 켜줘'); assert.strictEqual(calls[2][1].secret, false);
  const s = (await say('녹음 중이야?')).text; assert.ok(s.includes('녹음 중이에요') && s.includes('조용한 모드') && s.includes('1:05'), s);
  await say('녹음 표시 켜줘'); assert.deepStrictEqual(calls[3], ['secret', false]); await say('녹음 표시 꺼줘'); assert.deepStrictEqual(calls[4], ['secret', true]);
});

test('말투 변형(해줘·해 줘·해주세요)과 녹음 모드(소리만) vs 회의 녹음(받아쓰기+요약) 구분', async () => {
  const calls = []; const { say } = setup({ start: async (o) => { calls.push(o); return { ok: true, level: '크게' }; }, stop: async () => ({ text: '', file: 'C:\tmp\a.wav', audioOnly: true }) });
  for (const t of ['조용히 녹음 시작해줘', '조용히 녹음 시작해 줘', '조용히 녹음 시작해주세요', '몰래 녹음해줘']) { calls.length = 0; const r = await say(t); assert.ok(r && calls.length === 1 && calls[0].secret === true, t); }
  for (const t of ['녹음 모드 켜줘', '녹음 모드 켜 줘', '녹음 시작해줘', '녹음해줘']) { calls.length = 0; const r = await say(t); assert.ok(calls.length === 1 && calls[0].audio === true && calls[0].keep === true, t); assert.ok(r.text.includes('소리만 파일로') && r.text.length < 80, r.text); }
  for (const t of ['회의 녹음 시작해줘', '회의 녹음해줘', '강의 녹음 시작']) { calls.length = 0; await say(t); assert.ok(calls.length === 1 && calls[0].audio === false, t); }
  const e = (await say('녹음 끝')).text; assert.ok(e.includes('a.wav') && e.includes('녹음 끝'), e);
  function ctx0() { return false; }
});

test('느슨한 말: 녹음 종료해달라고·좀 꺼봐·잠깐 멈춰, 녹음 중이면 종료해줘/그만만 해도 끝, 질문·녹음기 추천은 건드리지 않음', async () => {
  let on = true; const calls = []; const { say } = setup({ stop: async () => { calls.push('stop'); return { text: '', file: 'C:\\tmp\\a.wav', audioOnly: true }; }, pause: async () => { calls.push('pause'); return { ok: true }; }, resume: async () => { calls.push('resume'); return { ok: true }; }, start: async (o) => { calls.push('start'); return { ok: true }; }, status: async () => ({ on, time: '0:10' }) });
  for (const [t, want] of [['녹음 종료해달라고', 'stop'], ['녹음 좀 꺼봐', 'stop'], ['녹음 그만해줘', 'stop'], ['종료해줘', 'stop'], ['그만', 'stop'], ['녹음 잠깐 멈춰줘', 'pause'], ['녹음 다시 계속해줘', 'resume'], ['녹음 좀 시작해줘', 'start']]) { calls.length = 0; const r = await say(t); assert.ok(r && calls[0] === want, t + ' -> ' + calls[0]); }
  for (const t of ['녹음 끝나면 알려줘', '녹음 어떻게 해?', '녹음기 추천해줘']) { calls.length = 0; const r = await say(t); assert.ok(!r && !calls.length, t); }
  on = false; calls.length = 0; const r = await say('종료해줘'); assert.ok(!r && !calls.length, '녹음 중이 아니면 종료해줘는 넘긴다');
});

test('녹음 파일 삭제: 확인 뒤 휴지통, 아니요면 그대로', async () => {
  const trashed = []; const { say } = setup({ trash: async (f) => { trashed.push(f); return { ok: true }; } });
  const a = (await say('방금 녹음 삭제해줘')).text; assert.ok(a.includes('m1.wav') && a.includes('휴지통'), a); assert.ok(!trashed.length);
  assert.ok((await say('아니요')).text.includes('그대로')); assert.ok(!trashed.length);
  await say('녹음 파일 지워줘'); const d = (await say('네')).text; assert.ok(d.includes('휴지통으로 보냈'), d); assert.strictEqual(trashed.length, 1);
  assert.ok(!(await say('녹음 파일 어떻게 지워?')));
});

test('녹음 파일 열기·폴더 열기', async () => {
  const opened = []; const { say } = setup({ open: async (f) => { opened.push(f); return { ok: true }; }, openFolder: async () => { opened.push('DIR'); return { ok: true }; } });
  assert.ok((await say('녹음 파일 열어서 내가 들을 수 있게 해줘')).text.includes('열었어요')); assert.ok((await say('녹음 폴더 열어줘')).text.includes('폴더')); assert.strictEqual(opened.length, 2);
  assert.ok(!(await say('녹음 파일 어떻게 열어?')));
});
