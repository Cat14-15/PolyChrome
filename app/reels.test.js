'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const audioDur = (f) => { const r = spawnSync(require('./videoedit').findFfmpeg(), ['-hide_banner', '-i', f], { windowsHide: true, encoding: 'utf8' }); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr || ''); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; };
const ve = require('./videoedit');
const reels = require('./reels');

test('릴스 편집: 구간 계획을 검증하고, 구간별로 고쳐 다른 장면 넘김으로 이어 붙인다', async (t) => {
  const ff = ve.findFfmpeg(); if (!ff) return t.skip('ffmpeg 없음');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-')); const src = path.join(dir, 'src.mp4');
  const r = spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=12', '-f', 'lavfi', '-i', 'sine=f=300:d=12', '-shortest', '-pix_fmt', 'yuv420p', src], { windowsHide: true }); assert.strictEqual(r.status, 0);
  const scenes = [{ title: '첫 화면', t0: 0, t1: 4 }, { title: '메뉴', t0: 4, t1: 8 }, { title: '검색', t0: 8, t1: 12 }];
  // 모델이 이상한 값을 줘도 범위 안으로 고친다
  const bad = reels.clean([{ from: -5, to: 99, speed: 9, zoom: 7, text: '가'.repeat(40), effect: 'boom', transition: 'nope' }, { from: 1, to: 1.1 }], 12);
  assert.strictEqual(bad.length, 2); assert.ok(bad[0].to <= 12 && bad[0].speed <= 3 && bad[0].zoom <= 1.6 && bad[0].text.length <= 24 && bad[0].effect === 'none' && bad[0].transition === 'fade');
  // 모델이 돌려준 계획대로 만든다(모델이 틀려도 기본 계획으로 만들어진다)
  const model = async () => ({ segments: [{ from: 0.5, to: 2.5, speed: 1.5, zoom: 1.3, focus: [0.2, 0.3], text: '첫 화면', effect: 'none', transition: 'slideleft' }, { from: 4.5, to: 6.5, speed: 2, zoom: 1, text: '메뉴', effect: 'glitch', transition: 'zoomin' }, { from: 8.5, to: 10.5, speed: 1.2, zoom: 1.2, text: '검색', effect: 'shake', transition: 'fade' }] });
  const pl = await reels.makePlan({ model, scenes, total: 12, target: 20, request: '릴스처럼' }); const segs = pl.segs; assert.strictEqual(segs.length, 3); assert.strictEqual(segs[1].transition, 'zoomin');
  const out = await reels.render({ file: src, segs, tmpDir: path.join(dir, 't'), aspect: '9:16', bpm: 120, hook: '폴리크롬', end: { title: 'Polychrome', sub: '지금 써 보세요' } }); const vi = await ve.probe(out.file); assert.ok(vi.height > vi.width, 'portrait ' + vi.width + 'x' + vi.height); assert.ok(out.file && fs.existsSync(out.file));
  const info = await ve.probe(out.file); assert.ok(info.duration > 3 && info.duration < 12, 'duration ' + info.duration); assert.ok(out.cuts.length >= 3);
  const mix = await reels.audioMix({ music: src, cuts: out.cuts, total: out.seconds, tmpDir: path.join(dir, 'm') }); assert.ok(mix && fs.existsSync(mix)); assert.ok(audioDur(mix) > 3);
  const fb = await reels.makePlan({ model: async () => { throw new Error('x'); }, scenes, total: 12, target: 20, request: '' }); assert.ok(fb.segs.length >= 3);
  const sn = reels.snapToBeats([{ from: 0, to: 2.1, speed: 1.5 }, { from: 3, to: 7, speed: 2 }], 120, 12); assert.ok(Math.abs((sn[0].to - sn[0].from) / 1.5 - (sn[0].beats * 0.5 + 0.28)) < 1e-6);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('릴스 편집: 구간별 내레이션 길이에 맞춰 컷·자막을 정하고, 속도 램프와 음악·효과음·목소리를 섞는다', async (t) => {
  const ff = ve.findFfmpeg(); if (!ff) return t.skip('ffmpeg 없음');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels2-')); const src = path.join(dir, 'src.mp4');
  assert.strictEqual(spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=14', '-f', 'lavfi', '-i', 'sine=f=300:d=14', '-shortest', '-pix_fmt', 'yuv420p', src], { windowsHide: true }).status, 0);
  const scenes = [{ title: 'a', t0: 0, t1: 5 }, { title: 'b', t0: 5, t1: 10 }, { title: 'c', t0: 10, t1: 14 }];
  const model = async () => ({ aspect: '16:9', hook: '제목', end: { title: 'X', sub: 'Y' }, segments: [{ from: 0.5, to: 2, speed: 2, ramp: true, say: '첫 번째 장면을 보여 드려요', text: '하나', transition: 'fade' }, { from: 5, to: 7, speed: 1.5, say: '두 번째 장면이에요', transition: 'wipeleft' }, { from: 10, to: 12, speed: 1.2, say: '마지막 장면이에요', transition: 'slideleft' }] });
  const pl = await reels.makePlan({ model, scenes, total: 14, target: 20, request: '' }); assert.strictEqual(pl.segs[0].ramp, true); assert.ok(pl.segs[0].say);
  const tts = { speak: async () => ({ samples: Float32Array.from({ length: 24000 * 2 }, (_, i) => Math.sin(i / 20) * 0.3), sampleRate: 24000 }) }; // 가짜 목소리 2초
  const segs = await reels.makeVoices({ tts, segs: pl.segs, tmpDir: path.join(dir, 'v') }); assert.ok(segs.every((g) => g.voice && Math.abs(g.voice.dur - 2) < 0.01));
  const out = await reels.render({ file: src, segs, tmpDir: path.join(dir, 't'), bpm: 100, hook: '제목', end: { title: 'X', sub: 'Y' } });
  // 목소리(2초)+여유가 들어가도록 구간이 늘어났는지
  out.planned.slice(0, 3).forEach((g, i) => assert.ok((g.to - g.from) / g.speed >= 2.5 - 0.01, 'seg ' + i + ' ' + ((g.to - g.from) / g.speed)));
  const voices = out.planned.map((g, i) => g.voice ? { file: g.voice.file, t: out.starts[i] + 0.25 } : null).filter(Boolean); assert.strictEqual(voices.length, 3);
  const mix = await reels.audioMix({ music: src, cuts: out.cuts, total: out.seconds, tmpDir: path.join(dir, 'm'), voices }); assert.ok(mix && fs.existsSync(mix)); assert.ok(audioDur(mix) > out.seconds - 0.6, 'mix ' + audioDur(mix) + ' vs ' + out.seconds);
  const solo = await reels.audioMix({ music: null, cuts: out.cuts, total: out.seconds, tmpDir: path.join(dir, 'm2'), voices }); assert.ok(solo && fs.existsSync(solo)); // 음악 없이 목소리만도 된다
  fs.rmSync(dir, { recursive: true, force: true });
});

test('릴스 편집: 스타일 템플릿·새 효과가 적용되고, 검수 단계가 화면과 다른 문구를 고친다', async (t) => {
  const ff = ve.findFfmpeg(); if (!ff) return t.skip('ffmpeg 없음');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels3-')); const src = path.join(dir, 'src.mp4');
  assert.strictEqual(spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=10', '-pix_fmt', 'yuv420p', src], { windowsHide: true }).status, 0);
  const book = reels.styleBook([{ name: '내것', desc: 'x', vignette: true, grain: 5 }]); assert.ok(book['시네마틱'] && book['내것'].custom);
  const model = async () => ({ style: '내것', segments: [{ from: 0, to: 2, effect: 'flash', text: 'a', transition: 'fade' }, { from: 3, to: 5, effect: 'pulse', text: 'b', transition: 'fade' }, { from: 6, to: 8, effect: 'leak', text: 'c', transition: 'fade' }] });
  const pl = await reels.makePlan({ model, scenes: [{ title: 't', t0: 0, t1: 10 }], total: 10, target: 8, request: '', templates: [{ name: '내것', desc: 'x' }] }); assert.strictEqual(pl.style, '내것'); assert.deepStrictEqual(pl.segs.map((g) => g.effect), ['flash', 'pulse', 'leak']);
  // 검수: 모델이 2번째 구간 문구를 고쳐 돌려주면 반영, 개수가 다르면 원래대로
  const fixed = await reels.verifyPlan({ model: async () => ({ segments: [{ text: 'a', say: '', focus: [0.5, 0.5] }, { text: '고침', say: '새 설명', focus: [0.2, 0.9] }, { text: 'c', say: '', focus: [0.5, 0.5] }] }), segs: pl.segs, frames: [{ t0: 0, t1: 1, url: 'data:image/png;base64,AAAA' }], total: 10 });
  assert.strictEqual(fixed[1].text, '고침'); assert.deepStrictEqual(fixed[1].focus, [0.2, 0.9]);
  const same = await reels.verifyPlan({ model: async () => ({ segments: [] }), segs: pl.segs, frames: [{ t0: 0, t1: 1, url: 'x' }], total: 10 }); assert.strictEqual(same[1].text, 'b');
  const out = await reels.render({ file: src, segs: pl.segs, tmpDir: path.join(dir, 't'), bpm: 120, style: '내것', templates: [{ name: '내것', vignette: true, grain: 5 }] });
  assert.ok(!out.error && fs.existsSync(out.file) && out.seconds > 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('릴스 편집: 글씨체·색감 프리셋·새 효과가 들어간 스타일로 끝까지 만든다', async (t) => {
  const ff = ve.findFfmpeg(); if (!ff) return t.skip('ffmpeg 없음');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels4-')); const src = path.join(dir, 'src.mp4');
  assert.strictEqual(spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=8', '-pix_fmt', 'yuv420p', src], { windowsHide: true }).status, 0);
  assert.ok(ve.FONTS['임팩트'] && ve.FONTS['귀여움']);
  let n = 0; for (const style of ['임팩트', '귀여움', '테크', '흑백']) for (const effect of ['rgbsplit', 'strobe']) {
    const segs = reels.clean([{ from: 0, to: 2, effect, text: '글씨', transition: 'fade' }, { from: 3, to: 5, effect: 'none', text: '둘', transition: 'fade' }], 8);
    const out = await reels.render({ file: src, segs, tmpDir: path.join(dir, 'o' + n++), style }); assert.ok(!out.error && fs.existsSync(out.file), style + effect);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('릴스 편집: CC0 사진 소재를 구간으로 넣어 끝까지 만든다(검색은 가짜로 대신)', async (t) => {
  const ff = ve.findFfmpeg(); if (!ff) return t.skip('ffmpeg 없음');
  const st = require('./stock'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels5-')); const src = path.join(dir, 'src.mp4'), img = path.join(dir, 'a.png'), clip = path.join(dir, 'c.mp4');
  assert.strictEqual(spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=8', '-pix_fmt', 'yuv420p', src], { windowsHide: true }).status, 0);
  assert.strictEqual(spawnSync(ff, ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=300x500', '-frames:v', '1', img], { windowsHide: true }).status, 0);
  assert.ok(await st.stillToClip(ff, img, clip, { w: 640, h: 360, sec: 3 })); assert.ok((await ve.probe(clip)).duration > 2.5);
  const segs = reels.clean([{ from: 0, to: 2, text: '가', transition: 'fade' }, { src: clip, credit: 'CC0 · x', from: 0, to: 3, text: '사진', transition: 'fade' }, { from: 4, to: 6, text: '나', transition: 'fade' }], 8); assert.strictEqual(segs[1].src, clip);
  const out = await reels.render({ file: src, segs, tmpDir: path.join(dir, 't') }); assert.ok(!out.error && out.seconds > 4);
  fs.rmSync(dir, { recursive: true, force: true });
});
