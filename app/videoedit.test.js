const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
const ve = require('./videoedit');
const ff = ve.findFfmpeg();
const T = ff ? test : test.skip;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-test-'));
const src = path.join(dir, 'src.mp4');
if (ff) spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);

test('toSec: 숫자·mm:ss·hh:mm:ss', () => {
  assert.strictEqual(ve.toSec(5), 5); assert.strictEqual(ve.toSec('01:30'), 90); assert.strictEqual(ve.toSec('1:02:03'), 3723); assert.strictEqual(ve.toSec('12.5'), 12.5); assert.strictEqual(ve.toSec('abc'), null);
});
test('plan: 잘못된 계획은 막는다', () => {
  const info = { duration: 4, width: 320, height: 240, hasAudio: true };
  assert.ok(ve.plan([], info, {}).error); assert.ok(ve.plan([{ op: 'rm -rf' }], info, { input: 'a', output: 'b' }).error);
  assert.ok(ve.plan([{ op: 'trim', start: 9, end: 12 }], info, { input: 'a', output: 'b' }).error);
  assert.ok(ve.plan([{ op: 'rotate', deg: 45 }], info, { input: 'a', output: 'b' }).error);
  assert.ok(ve.plan([{ op: 'subtitles' }], info, { input: 'a', output: 'b' }).error);
  assert.ok(ve.plan(new Array(25).fill({ op: 'mute' }), info, { input: 'a', output: 'b' }).error);
});
T('probe 와 자르기·배속', async () => {
  const info = await ve.probe(src); assert.ok(Math.abs(info.duration - 4) < 0.3); assert.strictEqual(info.width, 320); assert.ok(info.hasAudio);
  const r = await ve.run(src, [{ op: 'trim', start: 1, end: 3 }], { outDir: dir }); assert.ok(r.file, JSON.stringify(r)); const i2 = await ve.probe(r.file); assert.ok(Math.abs(i2.duration - 2) < 0.4, 'trim ' + i2.duration);
  const r2 = await ve.run(src, [{ op: 'speed', factor: 2 }], { outDir: dir }); const i3 = await ve.probe(r2.file); assert.ok(Math.abs(i3.duration - 2) < 0.4, 'speed ' + i3.duration);
});
T('소리 제거·크기·GIF·mp3', async () => {
  const m = await ve.run(src, [{ op: 'mute' }, { op: 'scale', width: 160 }], { outDir: dir }); const im = await ve.probe(m.file); assert.ok(!im.hasAudio); assert.strictEqual(im.width, 160);
  const g = await ve.run(src, [{ op: 'gif', fps: 8, width: 160 }], { outDir: dir }); assert.ok(g.file.endsWith('.gif') && fs.statSync(g.file).size > 1000);
  const a = await ve.run(src, [{ op: 'audio_only' }], { outDir: dir }); assert.ok(a.file.endsWith('.mp3') && fs.statSync(a.file).size > 1000);
});
T('자막 입히기·페이드·회전', async () => {
  const srt = '1\n00:00:00,500 --> 00:00:02,500\n안녕하세요 자막 시험\n\n2\n00:00:02,600 --> 00:00:03,800\nsubtitle test\n';
  const s = await ve.run(src, [{ op: 'subtitles' }, { op: 'fade', in: 0.5, out: 0.5 }], { outDir: dir, srtText: srt }); assert.ok(s.file, JSON.stringify(s));
  const r = await ve.run(src, [{ op: 'rotate', deg: 90 }], { outDir: dir }); const i = await ve.probe(r.file); assert.strictEqual(i.width, 240); assert.strictEqual(i.height, 320);
});
T('여러 구간 남기기(keep)', async () => {
  const r = await ve.run(src, [{ op: 'keep', ranges: [[0.5, 1.5], [2.5, 3.5]] }], { outDir: dir }); assert.ok(r.file, JSON.stringify(r)); const i = await ve.probe(r.file); assert.ok(Math.abs(i.duration - 2) < 0.5, 'keep ' + i.duration); assert.ok(i.hasAudio);
  assert.ok(ve.plan([{ op: 'keep', ranges: [[9, 12]] }], { duration: 4, width: 320, height: 240, hasAudio: true }, { input: 'a', output: 'b' }).error);
});
T('영상 이어 붙이기(크기·소리 없음 섞기)와 장면 사진 뽑기', async () => {
  const b = path.join(dir, 'b.mp4'); spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', b]);
  const r = await ve.concat([src, b]); assert.ok(r.file, JSON.stringify(r)); const i = await ve.probe(r.file); assert.ok(Math.abs(i.duration - 7) < 0.6, 'concat ' + i.duration); assert.strictEqual(i.width, 320); assert.ok(i.hasAudio);
  assert.ok((await ve.concat([src])).error);
  const f = await ve.sampleFrames(r.file, i.duration, 8, 160); assert.ok(f.frames && f.frames.length >= 7, JSON.stringify(f).slice(0, 100)); assert.ok(/^data:image\/jpeg;base64,/.test(f.frames[0].url));
});
T('장면 사이 전환(xfade)으로 이어 붙이기: 겹친 만큼 짧아지고 소리도 이어진다', async () => {
  const b = path.join(dir, 'b2.mp4'); spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', b]);
  const r = await ve.concat([src, b, src], { transition: 0.6 }); assert.ok(r.file, JSON.stringify(r)); const i = await ve.probe(r.file);
  assert.ok(Math.abs(i.duration - (4 + 3 + 4 - 1.2)) < 0.5, 'xfade ' + i.duration); assert.ok(Math.abs(r.total - 9.8) < 0.01); assert.ok(i.hasAudio);
});
T('상용 편집기식 도구: 비율 자르기·확대·색 보정·필터·흐림·글자·거꾸로·소리 크기가 실제로 실행된다', async () => {
  const cases = [[{ op: 'crop', aspect: '9:16' }], [{ op: 'crop', aspect: '1:1' }], [{ op: 'zoom', factor: 1.5, x: 0.3, y: 0.5 }], [{ op: 'blur', strength: 5 }], [{ op: 'sharpen' }], [{ op: 'denoise' }],
    [{ op: 'color', brightness: 0.1, contrast: 1.2, saturation: 1.3 }], [{ op: 'filter', name: 'bw' }], [{ op: 'filter', name: 'sepia' }], [{ op: 'filter', name: 'vintage' }], [{ op: 'filter', name: 'dramatic' }], [{ op: 'vignette' }], [{ op: 'flip', dir: 'h' }],
    [{ op: 'reverse' }], [{ op: 'volume', factor: 0.5 }], [{ op: 'normalize' }], [{ op: 'fps', fps: 15 }], [{ op: 'text', text: "안녕: 50% 'ok'", start: 0, end: 2, pos: 'center', color: '#ffcc00' }],
    [{ op: 'crop', aspect: '9:16' }, { op: 'zoom', factor: 1.2 }, { op: 'filter', name: 'warm' }, { op: 'text', text: '제목', start: 0, end: 1 }, { op: 'fade', in: 0.3, out: 0.3 }]];
  for (const ops of cases) { const r = await ve.run(src, ops, { outDir: dir }); assert.ok(r.file && fs.statSync(r.file).size > 1000, JSON.stringify(ops) + ' -> ' + JSON.stringify(r)); }
  const more = [[{ op: 'audio_fade', in: 0.5, out: 0.5 }], [{ op: 'denoise_audio' }], [{ op: 'audio_preset', name: 'voice' }], [{ op: 'audio_preset', name: 'echo' }], [{ op: 'temperature', value: 0.5 }], [{ op: 'upscale', width: 640 }], [{ op: 'glitch' }], [{ op: 'grain' }], [{ op: 'pixelate', size: 12 }], [{ op: 'mirror' }], [{ op: 'shake' }], [{ op: 'blurfit', aspect: '9:16' }], [{ op: 'filter', name: 'cinematic' }], [{ op: 'filter', name: 'sketch' }]];
  for (const ops of more) { const r = await ve.run(src, ops, { outDir: dir }); assert.ok(r.file && fs.statSync(r.file).size > 1000, JSON.stringify(ops) + ' -> ' + JSON.stringify(r)); }
  const bf = await ve.run(src, [{ op: 'blurfit', aspect: '9:16' }], { outDir: dir }); const bi = await ve.probe(bf.file); assert.ok(Math.abs(bi.width / bi.height - 9 / 16) < 0.03, bi.width + 'x' + bi.height);
  const j = await ve.concat([src, src], { transition: 0.5, style: 'circleopen' }); assert.ok(j.file && !j.error, JSON.stringify(j)); assert.ok(ve.XFADES.includes('circleopen'));
  const c = await ve.run(src, [{ op: 'crop', aspect: '9:16' }], { outDir: dir }); const i = await ve.probe(c.file); assert.ok(Math.abs(i.width / i.height - 9 / 16) < 0.03, i.width + 'x' + i.height);
  assert.ok((await ve.run(src, [{ op: 'filter', name: 'nope' }], { outDir: dir })).error); assert.ok((await ve.run(src, [{ op: 'text', text: '' }], { outDir: dir })).error);
});
T('오버레이(사진·도형)·화면 속 화면·배경음악 섞기가 실제로 실행된다', async () => {
  const { execFileSync } = require('child_process');
  const png = path.join(dir, 'a.png'), mp3 = path.join(dir, 'a.mp3'), pip = path.join(dir, 'p.mp4');
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=100x100:d=1', '-frames:v', '1', png]);
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', mp3]);
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x120:d=1:r=10', '-pix_fmt', 'yuv420p', pip]);
  const assets = [{ path: png, kind: 'image', label: 'a.png' }, { path: mp3, kind: 'audio', label: 'a.mp3' }, { path: pip, kind: 'video', label: 'p.mp4' }];
  const cases = [[{ op: 'overlay', asset: 1, x: 0.9, y: 0.1, width: 0.2, start: 0, end: 2, opacity: 0.8 }], [{ op: 'pip', asset: 3, x: 1, y: 1, width: 0.3, start: 1 }], [{ op: 'bgm', asset: 2, volume: 0.3 }], [{ op: 'bgm', asset: 2, duck: false, loop: false }],
    [{ op: 'shape', shape: 'box', x: .5, y: .5, w: .3, h: .3, color: '#ff0000' }], [{ op: 'shape', shape: 'star', x: .8, y: .1 }], [{ op: 'shape', shape: 'underline', x: .5, y: .9, w: .5 }],
    [{ op: 'filter', name: 'bw' }, { op: 'overlay', asset: 1 }, { op: 'pip', asset: 3 }, { op: 'bgm', asset: 2 }, { op: 'text', text: '제목', start: 0, end: 1 }]];
  for (const ops of cases) { const r = await ve.run(src, ops, { outDir: dir, assets }); assert.ok(r.file && fs.statSync(r.file).size > 1000, JSON.stringify(ops) + ' -> ' + JSON.stringify(r)); }
  const withBgm = await ve.run(src, [{ op: 'mute' }, { op: 'bgm', asset: 2 }], { outDir: dir, assets }); assert.ok((await ve.probe(withBgm.file)).hasAudio);
  assert.ok((await ve.run(src, [{ op: 'overlay', asset: 2 }], { outDir: dir, assets })).error); assert.ok((await ve.run(src, [{ op: 'bgm', asset: 9 }], { outDir: dir, assets })).error);
});
T('장면 한 장 사진으로 뽑기(frame)', async () => {
  const r = await ve.run(src, [{ op: 'frame', at: 2 }], { outDir: dir }); assert.ok(r.file && r.file.endsWith('.png'), JSON.stringify(r)); assert.ok(fs.statSync(r.file).size > 1000);
  assert.ok((await ve.run(src, [{ op: 'frame', at: 99 }], { outDir: dir })).error); assert.ok((await ve.run(src, [{ op: 'frame', at: 1 }, { op: 'mute' }], { outDir: dir })).error);
});
