'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Store = require('./store');
const { handle } = require('./commands');

const NOW = new Date(2026, 11, 8, 10, 0, 0);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'w-'));
function setup(extra = {}) {
  const store = Store.create({ dir: tmp(), now: () => NOW }); const ctx = { docsDir: path.join(tmp(), 'Jade'), ...extra };
  return { store, ctx, say: async (t) => handle(t, { store, now: NOW, ctx }) };
}
function mkfiles(dir, names) { for (const n of names) { const f = path.join(dir, n); fs.writeFileSync(f, 'x' + n); const old = new Date(Date.now() - 3600000); fs.utimesSync(f, old, old); } }

test('폴더 정리: 미리보기 -> 승인 -> 종류별 이동(삭제 없음) -> 취소로 원위치', async () => {
  const dir = tmp(); mkfiles(dir, ['a.jpg', 'b.png', 'c.pdf', 'd.xlsx', 'e.zip', 'f.xyz']);
  fs.mkdirSync(path.join(dir, '기존폴더')); mkfiles(dir, ['.hidden.jpg']);
  const { store, say, ctx } = setup({ dirs: { 다운로드: dir } });
  const pv = (await say('다운로드 폴더 정리해줘')).text; assert.ok(pv.includes('미리보기') && pv.includes('이미지/') && pv.includes('할까요'), pv);
  assert.ok(fs.existsSync(path.join(dir, 'a.jpg'))); // 승인 전에는 그대로
  assert.ok((await say('아니요')).text.includes('않았')); assert.ok(fs.existsSync(path.join(dir, 'a.jpg')));
  await say('다운로드 폴더 정리해줘'); const r = (await say('네')).text; assert.ok(r.includes('5개'), r);
  assert.ok(fs.existsSync(path.join(dir, '이미지', 'a.jpg')) && fs.existsSync(path.join(dir, '문서', 'c.pdf')) && fs.existsSync(path.join(dir, '압축', 'e.zip')));
  assert.ok(fs.existsSync(path.join(dir, 'f.xyz')) && fs.existsSync(path.join(dir, '.hidden.jpg')) && fs.existsSync(path.join(dir, '기존폴더')));
  assert.ok((await say('정리 기록')).text.includes('파일 정리'));
  const u = (await say('방금 거 취소')).text; assert.ok(u.includes('되돌렸어요'), u);
  assert.ok(fs.existsSync(path.join(dir, 'a.jpg')) && fs.existsSync(path.join(dir, 'e.zip')) && !fs.existsSync(path.join(dir, '이미지')));
  assert.ok(!ctx.wpending);
});

test('폴더 정리 안전장치: 방금 받은 파일·이름 겹침·프로젝트·시스템 폴더·질문', async () => {
  const dir = tmp(); mkfiles(dir, ['old.jpg']); fs.writeFileSync(path.join(dir, 'new.png'), 'n'); // new.png 는 방금 만든 파일
  fs.mkdirSync(path.join(dir, '이미지')); fs.writeFileSync(path.join(dir, '이미지', 'old.jpg'), 'other');
  const { say } = setup({ dirs: { 받은파일: dir } });
  assert.ok((await say('받은파일 폴더 정리해줘')).text.includes('정리할 파일이 없어요'));
  const proj = tmp(); mkfiles(proj, ['a.jpg']); fs.writeFileSync(path.join(proj, 'package.json'), '{}');
  assert.ok((await say(proj + ' 폴더 정리해줘')).text.includes('프로젝트'));
  assert.ok((await say('C:\\Windows 폴더 정리해줘')).text.includes('시스템'));
  assert.ok((await say('C:\\ 폴더 정리해줘')).text.includes('시스템'));
  assert.ok((await say('없는폴더 폴더 정리해줘')).text.includes('찾지 못'));
  for (const t of ['폴더 정리하는 법 알려줘', '폴더 정리가 뭐야', '책상 정리 잘하는 법']) assert.strictEqual(await say(t), null, t);
});

test('문서 만들기: "저장"을 말했을 때만, 미리보기 -> 승인 -> 파일 생성 -> 취소(안 고쳤을 때만 삭제)', async () => {
  const { say, ctx } = setup({ draftDoc: async ({ topic, kind }) => `${topic} 내용입니다.` });
  assert.strictEqual(await say('주간 회의 보고서 써 줘'), null); // 저장 말이 없으면 일반 대화
  const pv = (await say('주간 회의 보고서 만들어서 저장해줘')).text; assert.ok(pv.includes('미리보기') && pv.includes('주간 회의 보고서'), pv);
  assert.ok(!fs.existsSync(ctx.docsDir));
  const ok = (await say('네')).text; assert.ok(ok.includes('저장했어요'), ok);
  const f = path.join(ctx.docsDir, '주간 회의 보고서.md'); assert.ok(fs.readFileSync(f, 'utf8').includes('내용입니다'));
  await say('주간 회의 보고서 만들어서 저장해줘'); await say('네'); assert.ok(fs.existsSync(path.join(ctx.docsDir, '주간 회의 보고서 (2).md'))); // 덮어쓰지 않음
  await say('방금 거 취소'); assert.ok(!fs.existsSync(path.join(ctx.docsDir, '주간 회의 보고서 (2).md'))); assert.ok(fs.existsSync(f));
  fs.appendFileSync(f, '\n내가 고침'); await say('방금 거 취소'); // 이전 작업(첫 문서)을 되돌리려 하지만 고쳤으니 지우지 않음
  assert.ok(fs.existsSync(f));
});

test('자료 팩: 글 파일이 있을 때만, 승인 뒤에 만들기', async () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'a.md'), '# a'); fs.writeFileSync(path.join(dir, 'b.txt'), 'b');
  const calls = []; const { say } = setup({ makePack: async (d) => { calls.push(d); return { name: 'my-docs', docs: 2 }; } });
  const q = (await say(dir + ' 폴더를 자료로 만들어줘')).text; assert.ok(q.includes('2개') && q.includes('할까요')); assert.strictEqual(calls.length, 0);
  assert.ok((await say('네')).text.includes('my-docs')); assert.strictEqual(calls[0], dir);
  const empty = tmp(); assert.ok((await say(empty + ' 폴더를 자료로 만들어줘')).text.includes('없어요'));
});
