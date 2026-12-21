'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PA = require('./projectagent');
const P = require('../policy');

function proj() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-'));
  fs.writeFileSync(path.join(d, 'index.html'), '<!doctype html><title>t</title><h1 id="h">Hello</h1><script src="app.js"></script>\n');
  fs.writeFileSync(path.join(d, 'app.js'), "const h = document.getElementById('h');\nh.textContent = 'Hello';\n");
  fs.writeFileSync(path.join(d, '.env'), 'SECRET=1\n');
  fs.mkdirSync(path.join(d, 'node_modules', 'x'), { recursive: true }); fs.writeFileSync(path.join(d, 'node_modules', 'x', 'i.js'), 'x');
  return d;
}
const scripted = (replies) => { let i = 0; const seen = []; const fn = async (msgs) => { seen.push(msgs[msgs.length - 1].content); return { text: replies[Math.min(i++, replies.length - 1)], usage: {} }; }; fn.seen = seen; return fn; };

test('행동 읽기: 도구·수정·새 파일·끝', () => {
  assert.deepStrictEqual(PA.parseAction('{"tool":"read","args":{"path":"a.js"}}'), { kind: 'tool', tool: 'read', args: { path: 'a.js' } });
  assert.strictEqual(PA.parseAction('page.check {"url":"x"}').kind, 'invalid');
  assert.strictEqual(PA.parseAction('{"tool":"page.check","args":{}}').tool, 'check');
  assert.strictEqual(PA.parseAction('FILE: a.js\n<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE').kind, 'patch');
  assert.deepStrictEqual(PA.parseAction('NEWFILE: src/b.js\n<<<<<<< CONTENT\nx\n>>>>>>> END').files, { 'src/b.js': 'x\n' });
  assert.strictEqual(PA.parseAction('{"final":"끝"}').summary, '끝');
});

test('프로젝트 읽기: 비밀 파일·node_modules 는 빼고, 경로 검사', () => {
  const d = proj(); const r = PA.readTextProject(d);
  assert.ok('app.js' in r.files && 'index.html' in r.files);
  assert.ok(!('.env' in r.files)); assert.ok(!r.all.some((f) => f.startsWith('node_modules')));
  assert.ok(PA.okRel('src/a.js')); assert.ok(!PA.okRel('../x.js')); assert.ok(!PA.okRel('.env')); assert.ok(!PA.okRel('node_modules/a.js')); assert.ok(!PA.okRel('C:/x.js'));
  assert.ok(PA.isCodeProject(d));
});

test('읽기 -> 수정 -> 서버 -> 확인 -> 끝 (디스크는 그대로, 미리 보기 덮어쓰기)', async () => {
  const d = proj();
  const model = scripted([
    '{"tool":"read","args":{"path":"app.js"}}',
    "FILE: app.js\n<<<<<<< SEARCH\nh.textContent = 'Hello';\n=======\nh.textContent = '안녕';\n>>>>>>> REPLACE",
    '{"tool":"serve","args":{}}',
    '{"final":"제목을 안녕으로 바꾸고 페이지에서 확인했습니다."}',
    '{"tool":"check","args":{}}',
    '{"final":"제목을 안녕으로 바꾸고 페이지에서 확인했습니다."}',
  ]);
  let ov = null; const events = [];
  const r = await PA.runProjectAgent({ folder: d, request: '제목을 안녕으로 바꿔줘', callModel: model,
    startServer: async ({ overlay }) => { ov = overlay; return { url: 'http://127.0.0.1:1/', how: 'static', root: '.' }; },
    checkPage: async () => ({ status: 200, title: 't', errors: [], text: '안녕' }), onEvent: (e) => events.push(e.type) });
  assert.strictEqual(r.solved, true);
  assert.deepStrictEqual(Object.keys(r.changed), ['app.js']);
  assert.match(r.changed['app.js'], /안녕/);
  assert.match(fs.readFileSync(path.join(d, 'app.js'), 'utf8'), /Hello/); // 디스크는 안 바뀜
  assert.match(ov('app.js'), /안녕/); assert.strictEqual(ov('index.html'), null);
  assert.ok(model.seen.some((s) => /Before finishing, verify/.test(s))); // 확인 없이 끝내려 하면 한 번 막는다
  assert.ok(events.includes('check'));
});

test('명령: 승인 거절·폐쇄망 인터넷 명령 막기, 비밀 파일 쓰기 막기', async () => {
  const d = proj(); let ran = 0;
  const model = scripted(['{"tool":"run","args":{"command":"npm install left-pad"}}', '{"tool":"run","args":{"command":"node -v"}}', 'NEWFILE: .env.local\n<<<<<<< CONTENT\nX=1\n>>>>>>> END', '{"final":"끝"}']);
  const r = await PA.runProjectAgent({ folder: d, request: '고쳐줘', callModel: model, netClosed: true, approve: async () => false, runCommand: async () => { ran++; return { code: 0, out: '' }; } });
  assert.strictEqual(ran, 0);
  assert.ok(model.seen.some((s) => /closed-network/.test(s)));
  assert.ok(model.seen.some((s) => /declined/.test(s)));
  assert.ok(model.seen.some((s) => /Not allowed path/.test(s)));
  assert.deepStrictEqual(r.changed, {});
});

test('적용: 폴더 안에 쓰고 백업, 정책은 비밀 파일 거부', () => {
  const d = proj();
  const w = PA.writeProjectFiles(d, { 'app.js': 'x\n', 'src/new.js': 'y\n' }, { backupDir: path.join(d, '.polychrome_backup', 't') });
  assert.deepStrictEqual(w, ['app.js', 'src/new.js']);
  assert.ok(fs.existsSync(path.join(d, '.polychrome_backup', 't', 'app.js')));
  assert.throws(() => PA.writeProjectFiles(d, { '../out.js': 'x' }));
  assert.strictEqual(P.checkSafe({ 'src/a.js': 'x' }, { project: true }).ok, true);
  assert.strictEqual(P.checkSafe({ '.env': 'x' }, { project: true }).ok, false);
  assert.strictEqual(P.checkSafe({ 'src/a.js': 'x' }).ok, false); // Unity 쪽은 그대로 Assets/ 만
});

test('MCP 도구: 목록이 첫 프롬프트에 들어가고, 승인 받은 뒤 부른다', async () => {
  const d = proj(); const calls = []; const asks = [];
  const model = scripted(['{"tool":"mcp","args":{"server":"t","name":"add","args":{"a":2,"b":3}}}', '{"final":"더했습니다"}']);
  const r = await PA.runProjectAgent({ folder: d, request: '2+3', callModel: model, approve: async (q) => { asks.push(q.op); return true; },
    mcp: { tools: [{ server: 't', serverName: '시험', name: 'add', description: '더하기', inputSchema: { properties: { a: {}, b: {} } } }], call: async (s, n, a) => { calls.push([s, n, a]); return { text: '5' }; } } });
  assert.deepStrictEqual(asks, ['mcp.call']);
  assert.deepStrictEqual(calls, [['t', 'add', { a: 2, b: 3 }]]);
  assert.ok(model.seen[1].includes('Tool result:\n5'));
  assert.strictEqual(r.final, '더했습니다');
});

test('화면 보기: vision 이면 check 뒤 화면 1장을 다음 메시지에 붙이고 이전 화면은 지운다', async () => {
  const d = proj(); const seenMsgs = [];
  const replies = ['{"tool":"serve","args":{}}', '{"tool":"check","args":{}}', '{"tool":"check","args":{}}', '{"final":"확인했습니다"}']; let i = 0;
  const callModel = async (msgs) => { seenMsgs.push(JSON.parse(JSON.stringify(msgs))); return { text: replies[Math.min(i++, replies.length - 1)], usage: { prompt_tokens: 1, completion_tokens: 1 } }; };
  const shots = []; let n = 0;
  await PA.runProjectAgent({ folder: d, request: '화면 확인', callModel, vision: true,
    startServer: async () => ({ url: 'http://127.0.0.1:1/', how: 'static', root: '.' }),
    checkPage: async (u, o) => { shots.push(!!o.shot); return { status: 200, title: 't', errors: [], text: 'x', shot: 'data:image/jpeg;base64,AAA' + (++n) }; } });
  assert.deepStrictEqual(shots, [true, true]);
  const last = seenMsgs[seenMsgs.length - 1];
  const imgs = last.filter((m) => Array.isArray(m.content)).flatMap((m) => m.content.filter((c) => c.type === 'image_url'));
  assert.strictEqual(imgs.length, 1); assert.match(imgs[0].image_url.url, /AAA2$/); // 최근 1장만
  assert.ok(last.some((m) => typeof m.content === 'string' && /older screenshot removed/.test(m.content)));
});

test('화면 보기: vision 이 꺼져 있으면 화면을 요청하지도 붙이지도 않는다', async () => {
  const d = proj(); let asked = null; const replies = ['{"tool":"serve","args":{}}', '{"tool":"check","args":{}}', '{"final":"끝"}']; let i = 0;
  const callModel = async (msgs) => { assert.ok(msgs.every((m) => typeof m.content === 'string')); return { text: replies[Math.min(i++, replies.length - 1)], usage: {} }; };
  await PA.runProjectAgent({ folder: d, request: 'x', callModel, startServer: async () => ({ url: 'http://127.0.0.1:1/', how: 'static', root: '.' }), checkPage: async (u, o) => { asked = o.shot; return { status: 200, title: 't', errors: [], text: 'x', shot: 'data:image/jpeg;base64,ZZZ' }; } });
  assert.strictEqual(asked, false);
});

test('확인 결과에 측정한 겹침 목록을 넣는다', () => {
  const t = PA.fmtCheck({ status: 200, title: 't', errors: [], text: 'x', overlaps: ['button.buy("구매하기") 와 h1.title("오늘의 특가") 가 겹침 (가로 80px, 세로 2px)'] });
  assert.match(t, /layout overlaps measured/); assert.match(t, /가 겹침/);
  assert.doesNotMatch(PA.fmtCheck({ status: 200, title: 't', errors: [], text: 'x', overlaps: [] }), /layout overlaps/);
});
