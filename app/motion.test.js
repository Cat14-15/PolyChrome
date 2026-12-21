const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const ve = require('./videoedit'), reels = require('./reels');
test('장면 종류: 올바른 값만 남기고, 빈 목록·숫자 없는 숫자 장면은 버린다', () => {
  const g = (o) => reels.clean([{ from: 0, to: 3, text: '가', ...o }], 10)[0];
  assert.equal(g({ layout: 'split' }).layout, 'split'); assert.equal(g({ layout: 'hack' }).layout, undefined);
  assert.deepEqual(g({ layout: 'list', items: ['하나', '', '둘'] }).items, ['하나', '둘']); assert.equal(g({ layout: 'list', items: ['하나'] }).layout, undefined);
  assert.equal(g({ layout: 'number', value: '1,200', unit: '명' }).value, 1200); assert.equal(g({ layout: 'number', value: null }).layout, undefined); assert.equal(g({ layout: 'number', value: '많이' }).layout, undefined);
});
test('장면 엔진: 세로·가로 영상을 글자 넘침·검은 화면 없이 만든다', { timeout: 300000 }, async () => {
  const exe = require('electron'), ff = ve.findFfmpeg(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poly-mt-')); const src = path.join(tmp, 's.mp4');
  cp.execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', '-pix_fmt', 'yuv420p', src]);
  const segs = [{ from: 0, to: 2, speed: 1, zoom: 1.2, focus: [0.5, 0.5], text: '아주 길고 길어서 한 줄에 들어가지 않는 제목 문구', transition: 'fade', layout: 'window' }, { from: 2, to: 4, speed: 1, zoom: 1.4, focus: [0.2, 0.8], text: '짚어 주기', transition: 'wipeleft', layout: 'focus' }];
  for (const [aspect, w, h] of [['9:16', 1080, 1920], ['16:9', 1920, 1080]]) {
    const env = { ...process.env, MT_SRC: src, MT_TMP: path.join(tmp, aspect.replace(':', 'x')), MT_SEGS: JSON.stringify(segs), MT_ASPECT: aspect }; delete env.ELECTRON_RUN_AS_NODE; fs.mkdirSync(env.MT_TMP);
    const out = cp.spawnSync(exe, [path.join(__dirname, 'test_fixtures', 'motion_app.js')], { env, encoding: 'utf8', timeout: 140000 }).stdout; const m = /^OUT (.*)$/m.exec(out); assert.ok(m, out.slice(-600)); const r = JSON.parse(m[1]); const p = await ve.probe(r.file);
    assert.equal(r.overflow, 0); assert.equal(r.q.black.length, 0); assert.ok(Math.abs(p.duration - r.seconds) < 0.3, p.duration + ' vs ' + r.seconds); assert.ok((p.width === w && p.height === h) || p.w === w, JSON.stringify(p).slice(0, 200));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});
