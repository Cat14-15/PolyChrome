'use strict';
// 12-15 릴스처럼 빠르고 짧게 다시 편집한다. 화면 녹화(원본)와 장면 구간(scenes)을 받아 모델이 구간별 편집(자를 곳·배속·확대·글자·효과·장면 넘김)을 정하고,
// 구간마다 잘라 고친 뒤 장면 넘김을 다르게 해 이어 붙인다. 고정된 순서나 효과 목록을 쓰지 않는다: 매번 모델이 요청과 장면에 맞춰 새로 정한다.
const fs = require('fs');
const path = require('path');
const ve = require('./videoedit');

const num = (v, a, b, d) => { v = Number(v); return Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };
const EFFECTS = ['none', 'shake', 'glitch', 'flash', 'pulse', 'leak', 'rgbsplit', 'strobe'];
// 기본 스타일 템플릿(앱에 들어 있어 인터넷 없이 쓴다). 사용자가 만든 템플릿도 같은 모양으로 더해진다.
const STYLES = {
  '임팩트': { desc: '굵은 글씨, 영화 같은 청록·주황 색감, 강한 효과', contrast: 1.1, saturation: 1.1, grade: 'tealorange', font: '임팩트', vignette: true, grain: 0 },
  '귀여움': { desc: '둥근 글씨체, 따뜻하고 밝은 색', contrast: 1.04, saturation: 1.2, grade: 'warm', font: '귀여움', vignette: false, grain: 0 },
  '테크': { desc: '또렷한 글씨체, 차가운 색감, 네온 느낌', contrast: 1.1, saturation: 1.1, grade: 'cool', font: '또렷', vignette: true, grain: 0 },
  '흑백': { desc: '흑백 필름, 그레인', contrast: 1.1, saturation: 1, grade: 'bw', font: '기본', vignette: true, grain: 10 },
  '기본': { desc: '선명하고 깔끔한 숏폼', contrast: 1.06, saturation: 1.12, vignette: false, grain: 0 },
  '시네마틱': { desc: '차분하고 영화 같은 색감, 비네팅과 필름 그레인, 느린 전환', contrast: 1.12, saturation: 0.95, vignette: true, grain: 7 },
  '펀치': { desc: '강하고 빠른 느낌, 진한 색, 박에 맞춘 펄스와 번쩍임', contrast: 1.14, saturation: 1.28, vignette: false, grain: 0 },
  '미니멀': { desc: '깨끗하고 밝은 느낌, 효과 최소', contrast: 1.03, saturation: 1.02, vignette: false, grain: 0 },
  '레트로': { desc: '따뜻한 빛 번짐과 그레인, 옛 필름 느낌', contrast: 1.08, saturation: 1.05, vignette: true, grain: 14 },
};
const styleBook = (custom) => { const b = { ...STYLES }; for (const t of Array.isArray(custom) ? custom : []) if (t && t.name && !b[t.name]) b[t.name] = { desc: String(t.desc || '내가 만든 스타일').slice(0, 60), contrast: num(t.contrast, 0.8, 1.4, 1.06), saturation: num(t.saturation, 0.5, 1.6, 1.1), vignette: !!t.vignette, grain: num(t.grain, 0, 30, 0), grade: t.grade || '', font: t.font || '기본', custom: true }; return b; };
const SYS = '너는 숏폼(릴스·쇼츠) 영상 편집자다. 화면 녹화 원본의 장면 구간 목록을 보고, 빠르고 눈길을 끄는 짧은 영상으로 다시 편집할 계획을 짠다. ' +
  '규칙: 첫 구간은 가장 눈에 띄는 장면으로 시작한다(훅). 구간은 1.2~3.5초로 짧게(길이에 리듬을 준다: 짧은 것 사이에 조금 긴 것을 섞는다), 멈춰 있는 부분·기다리는 부분은 버린다. 같은 장면에서 여러 구간을 뽑아도 된다. ' +
  '구간마다 배속(1~3, 지루한 동작은 빠르게)·확대 zoom(1~1.5, 보여 줄 곳에 focus x,y 0~1)·화면에 들어갈 짧은 문구 text(14자 이내, 그 구간에 실제로 보이는 장면의 기능을 설명하는 말. 장면 제목과 맞아야 한다)·효과 effect(none|shake|glitch|flash|pulse|leak|rgbsplit|strobe; flash 는 구간 시작에 번쩍, pulse 는 박자에 맞춰 두근거리듯 확대, leak 은 따뜻한 빛 번짐)·다음 구간으로 넘어가는 방식 transition 을 정한다. ' +
  'transition 은 fade, fadeblack, fadewhite, wipeleft, wiperight, slideleft, slideright, slideup, circleopen, radial, pixelize, zoomin, smoothleft 중에서 구간마다 다르게 섞는다(같은 것만 반복하지 않는다). 효과 effect 는 세 구간에 한 번 이상 쓰고 종류도 섞는다. 내용이 바뀌는 곳마다 전환을 다르게 하고, 단조롭지 않게 한다. ' +
  'frames 사진은 원본 화면 녹화의 실제 모습이다(시각 표시). 문구와 확대 위치(focus)는 사진에 실제로 보이는 것에 맞춘다: 보이지 않는 기능을 지어내지 말고, focus 는 보여 줄 요소가 사진 속 어디 있는지(왼쪽 위 0,0 ~ 오른쪽 아래 1,1)로 적는다. ' +
  'say: 구간마다 목소리로 읽어 줄 한 문장 내레이션(22자 이내, 그 구간에 실제로 보이는 것을 쉽고 생생하게 설명, 문구 text 와 겹치지 말고 text 는 핵심 단어만). layout: 구간을 보여 주는 장면 종류. window(제목 아래에 화면이 창처럼 떠오름), split(왼쪽 큰 글자+오른쪽 화면), focus(한 곳을 확대하고 주변을 어둡게 해 짚어 줌), full(화면을 꽉 채우고 큰 글자), words(화면 없이 큰 글자 한 줄), list(화면 없이 항목 2~4개: items 배열, 항목마다 16자 이내), number(화면 없이 큰 숫자: value, unit). 같은 종류를 연달아 쓰지 않고, 화면이 나오는 종류를 전체의 3분의 2 이상으로 한다. number 는 사용자 요청에 그 숫자가 실제로 있을 때만 쓴다(숫자를 지어내지 않는다). ramp: true 면 그 구간 속도가 1배에서 speed 배까지 점점 빨라진다(전환 직전의 쉭 하는 느낌에 쓴다). style: 입력 styles 중 요청과 영상 분위기에 맞는 이름 하나. hook: 첫 구간에 크게 띄울 한 줄 제목(12자 이내, 영상이 무엇인지 바로 알려 주는 말). end: 영상 끝 카드 {title:앱·서비스 이름이나 한 줄 요약, sub:행동을 부르는 짧은 말(20자 이내)}. aspect: 요청이 릴스·쇼츠·세로 영상이면 "9:16", 아니면 "16:9". 전체 길이는 target 초에 가깝게. 매번 같은 구성이 되지 않게 요청 분위기에 맞춰 새로 짠다. 출력은 JSON 하나: {"style":"스타일 이름","aspect":"9:16","hook":"제목","end":{"title":"이름","sub":"한 줄"},"segments":[{"from":초,"to":초,"speed":1.5,"zoom":1.2,"focus":[0.5,0.5],"text":"문구","effect":"none","transition":"fade","say":"내레이션","ramp":false,"layout":"window","items":[],"value":null,"unit":""}]}';

// 모델이 못 돌려줬을 때 쓰는 최소 계획(장면마다 앞부분을 빠르게). 효과는 돌려 가며 다르게.
function fallbackPlan(scenes, target) {
  const tr = ['slideleft', 'fade', 'zoomin', 'wiperight', 'circleopen', 'smoothleft', 'fadewhite']; const per = Math.max(1.5, Math.min(4, target / Math.max(1, scenes.length)));
  return scenes.map((s, i) => ({ from: s.t0 + 0.4, to: Math.min(s.t1, s.t0 + 0.4 + per * 1.6), speed: 1.6, zoom: i % 2 ? 1.25 : 1, focus: [0.5, 0.5], text: String(s.title || '').slice(0, 14), effect: 'none', transition: tr[i % tr.length] }));
}
// 모델이 같은 것만 반복해 돌려줘도 단조롭지 않게: 전환·효과가 겹치면 바꾸고, 길이에 리듬을 준다
function diversify(segs) {
  const TR = ['slideleft', 'zoomin', 'wiperight', 'circleopen', 'fadewhite', 'smoothleft', 'pixelize', 'slideup', 'radial', 'wipeleft'], FX = ['pulse', 'flash', 'rgbsplit', 'shake', 'leak', 'glitch', 'strobe'];
  const seen = new Set(); let fxn = 0;
  return segs.map((g, i) => { const o = { ...g };
    if (seen.has(o.transition) && seen.size < TR.length) o.transition = TR.find((t) => !seen.has(t)) || o.transition; seen.add(o.transition);
    if (o.effect === 'none' && i > 0 && i % 3 === 1) o.effect = FX[fxn++ % FX.length];
    if (i % 2 === 1 && !o.ramp && o.speed >= 1.8) o.ramp = true;
    return o; });
}
// 장면 종류(motion.js 의 장면 엔진이 쓴다): 화면을 보여 주는 window·split·focus·full, 글자만 나오는 words·list·number
function layoutOf(g) {
  const l = String(g.layout || ''); if (!['window', 'split', 'focus', 'full', 'words', 'list', 'number'].includes(l)) return {}; const o = { layout: l };
  if (l === 'list') { o.items = (Array.isArray(g.items) ? g.items : []).map((x) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, 22)).filter(Boolean).slice(0, 5); if (o.items.length < 2) return {}; }
  if (l === 'number') { const v = Number(String(g.value == null ? '' : g.value).replace(/,/g, '')); if (g.value == null || g.value === '' || !Number.isFinite(v)) return {}; o.value = v; o.unit = String(g.unit || '').slice(0, 6); }
  return o;
}
function clean(segs, total) {
  const out = [];
  for (const g of (Array.isArray(segs) ? segs : []).slice(0, 14)) {
    let from = num(g && g.from, 0, total, NaN), to = num(g && g.to, 0, total, NaN); if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    if (to - from < 0.8) to = Math.min(total, from + 1.2); if (to - from < 0.6) continue;
    const f = Array.isArray(g.focus) ? g.focus : [];
    out.push({ ...(typeof g.src === 'string' && g.src ? { src: g.src, credit: String(g.credit || '').slice(0, 80) } : {}), from, to, speed: num(g.speed, 1, 3, 1.4), zoom: num(g.zoom, 1, 1.6, 1), focus: [num(f[0], 0, 1, 0.5), num(f[1], 0, 1, 0.5)], text: String(g.text || '').replace(/\s+/g, ' ').trim().slice(0, 24),
      say: String(g.say || '').replace(/\s+/g, ' ').trim().slice(0, 40), ramp: g.ramp === true, effect: EFFECTS.includes(g.effect) ? g.effect : 'none', transition: ve.XFADES.includes(g.transition) ? g.transition : 'fade', ...layoutOf(g) });
  }
  return out;
}
async function makePlan({ model, scenes, total, target, request, frames, templates }) {
  let segs = [], aspect = '16:9', hook = '', end = null, style = '기본'; const book = styleBook(templates);
  try { const j = await model(SYS, { request: String(request || '').slice(0, 600), styles: Object.entries(book).map(([n, v]) => n + ': ' + v.desc), target, total: Math.round(total), scenes: scenes.map((s, i) => ({ i, title: s.title, from: Math.round(s.t0 * 10) / 10, to: Math.round(s.t1 * 10) / 10 })) }, { max_tokens: 1600, temperature: 0.7, images: frames }); segs = clean(j && j.segments, total); if (j && /^9\s*:\s*16$/.test(String(j.aspect || '').trim())) aspect = '9:16'; hook = String(j && j.hook || '').trim().slice(0, 16); if (j && book[String(j.style || '').trim()]) style = String(j.style).trim(); if (j && j.end && (j.end.title || j.end.sub)) end = { title: String(j.end.title || '').trim().slice(0, 20), sub: String(j.end.sub || '').trim().slice(0, 28) }; } catch { /* 아래 기본 계획 */ }
  if (segs.length < 3) segs = clean(fallbackPlan(scenes, target), total);
  segs = diversify(segs).map((g) => { if (g.layout !== 'number' || String(request || '').replace(/,/g, '').includes(String(g.value))) return g; const { layout, value, unit, ...r } = g; return r; }); // 요청에 없는 숫자는 쓰지 않는다
  return { segs, aspect, hook, end, style };
}
// 원본에서 구간을 뽑아 고친 뒤 이어 붙인다. 반환: { file, segments, seconds }
async function render({ file, segs, tmpDir, signal, log = () => {}, onProgress, aspect = '16:9', bpm = 0, hook = '', end = null, style = '기본', templates }) {
  const sty = styleBook(templates)[style] || STYLES['기본'];
  const xd = 0.28, srcDur = (await ve.probe(file)).duration; segs = bpm ? snapToBeats(segs, bpm, srcDur, xd) : fitVoice(segs, srcDur);
  fs.mkdirSync(tmpDir, { recursive: true }); const clips = [];
  try {
    for (const [i, g] of segs.entries()) {
      signal && signal.throwIfAborted();
      const ops = [{ op: 'trim', start: g.from, end: g.to }, { op: 'mute' }];
      if (aspect === '9:16' && !g.src) ops.push({ op: 'focuscrop', frac: Math.max(0.3, Math.min(0.5, 0.44 / Math.max(1, g.zoom * 0.9))), x: g.focus[0] });
      if (g.ramp && g.speed > 1.2) ops.push({ op: 'ramp', to: g.speed }); else if (g.speed > 1.05) ops.push({ op: 'speed', factor: g.speed });
      ops.push({ op: 'pushin', factor: aspect === '9:16' && !g.src ? 1.08 : Math.max(1.07, g.zoom), x: aspect === '9:16' && !g.src ? 0.5 : g.focus[0], y: g.focus[1] });
      if (g.effect === 'shake') ops.push({ op: 'shake' }); else if (g.effect === 'glitch') ops.push({ op: 'glitch' }); else if (g.effect === 'flash') ops.push({ op: 'flash' }); else if (g.effect === 'leak') ops.push({ op: 'leak' }); else if (g.effect === 'rgbsplit') ops.push({ op: 'rgbsplit' }); else if (g.effect === 'strobe') ops.push({ op: 'strobe' }); else if (g.effect === 'pulse' && bpm) ops.push({ op: 'pulse', bpm });
      ops.push({ op: 'color', contrast: sty.contrast, saturation: sty.saturation }, { op: 'sharpen' }); if (sty.grade) ops.push({ op: 'grade', preset: sty.grade }); if (sty.vignette) ops.push({ op: 'vignette' }); if (sty.grain) ops.push({ op: 'grain', amount: sty.grain });
      if (aspect === '9:16') ops.push({ op: 'scale', width: 1080 }, { op: 'blurfit', aspect: '9:16' });
      const portrait = aspect === '9:16';
      if (i === 0 && hook) ops.push({ op: 'caption', font: sty.font, text: hook, pos: 'center', start: 0.05, end: 1.6, size: portrait ? 120 : 84 });
      if (g.voice) ops.push({ op: 'caption', font: sty.font, text: g.say, pos: i % 2 ? 'top' : 'bottom', start: i === 0 && hook ? 1.7 : 0.25, end: 0.25 + g.voice.dur + 0.12, size: portrait ? 70 : 48 });
      else if (g.text) ops.push({ op: 'caption', font: sty.font, text: g.text, pos: i % 2 ? 'top' : 'bottom', start: i === 0 && hook ? 1.0 : 0.1, size: portrait ? 78 : 54 });
      const r = await ve.run(g.src && fs.existsSync(g.src) ? g.src : file, ops, { outDir: tmpDir, prefix: 'seg' + String(i).padStart(2, '0'), signal, log });
      if (r.error) throw new Error('구간 ' + (i + 1) + ': ' + r.error);
      clips.push(r.file); onProgress && onProgress(Math.round(((i + 1) / segs.length) * 70));
    }
    if (end && (end.title || end.sub)) { const ec = await endCard({ file: clips[0], end, tmpDir, signal }); if (ec) { clips.push(ec); segs = [...segs, { transition: 'fadeblack' }]; } }
    const c = await ve.concat(clips, { signal, log, transition: xd, style: segs.slice(0, -1).map((g) => g.transition), max: 16, onProgress: (p) => onProgress && onProgress(70 + Math.round(p * 0.3)) });
    if (c.error) throw new Error(c.error);
    const cuts = [], starts = []; let acc = 0; (c.durations || []).forEach((d, i, arr) => { starts.push(acc - (i ? xd : 0)); acc += d - (i ? xd : 0); if (i < arr.length - 1) cuts.push(acc - xd / 2); });
    return { file: c.file, seconds: c.total, segs: clips.length, cuts, starts, planned: segs };
  } finally { fs.rm(tmpDir, { recursive: true, force: true }, () => {}); }
}
module.exports = { makePlan, render, clean, fallbackPlan, SYS, STYLES, styleBook };

// ---- 박자 맞추기 ----
const { execFile } = require('child_process');
// 음악 파일에서 BPM·첫 박을 찾는다. 파이썬(numpy)이 없으면 null(박자 맞추기 없이 진행).
function analyzeBeats(file, { py, ffmpeg }) {
  return new Promise((resolve) => {
    try {
      if (!py || !fs.existsSync(py) || !ffmpeg) return resolve(null);
      const tmp = path.join(require('os').tmpdir(), 'poly-beat-' + Date.now() + '.wav');
      execFile(ffmpeg, ['-y', '-i', file, '-ac', '1', '-ar', '22050', tmp], { windowsHide: true, timeout: 60000 }, (e) => {
        if (e || !fs.existsSync(tmp)) return resolve(null);
        execFile(py, [path.join(__dirname, 'reels_beats.py'), tmp], { windowsHide: true, timeout: 60000, maxBuffer: 4e6 }, (e2, out) => {
          fs.rm(tmp, { force: true }, () => {});
          try { const j = JSON.parse(String(out).trim().split('\n').pop()); resolve(j && j.bpm ? j : null); } catch { resolve(null); }
        });
      });
    } catch { resolve(null); }
  });
}
// 구간 길이를 박 단위(2박 이상)로 맞춘다: 출력 길이 = k박 + 전환 겹침. 그래서 컷이 박에 떨어진다.
function snapToBeats(segs, bpm, total, xd = 0.28) {
  const beat = 60 / bpm; return segs.map((g, i) => {
    const outLen = Math.max((g.to - g.from) / g.speed, g.voice ? g.voice.dur + 0.55 : 0); const k = Math.max(2, Math.round(outLen / beat) + (g.voice && Math.round(outLen / beat) * beat < outLen ? 1 : 0));
    const want = k * beat + (i < segs.length - 1 ? xd : 0); let to = g.from + want * g.speed, speed = g.speed;
    if (to > total) { to = total; speed = Math.max(0.8, (to - g.from) / want); } return { ...g, to, speed, beats: k };
  });
}
// 박자가 없을 때도 목소리가 잘리지 않게 구간 길이를 늘린다
function fitVoice(segs, total) { return segs.map((g) => { if (!g.voice) return g; const need = g.voice.dur + 0.55, out = (g.to - g.from) / g.speed; if (out >= need) return g; let to = g.from + need * g.speed, speed = g.speed; if (to > total) { to = total; speed = Math.max(0.8, (to - g.from) / need); } return { ...g, to, speed }; }); }
module.exports.analyzeBeats = analyzeBeats; module.exports.snapToBeats = snapToBeats;

const ffrun = (ff, args, signal) => new Promise((res) => { const p = require('child_process').spawn(ff, args, { windowsHide: true }); const ab = () => { try { p.kill(); } catch { /* 끝남 */ } }; if (signal) signal.addEventListener('abort', ab, { once: true }); p.on('error', () => res(false)); p.on('close', (c) => res(c === 0)); });
// 끝 카드: 어두운 배경에 이름과 한 줄 문구가 서서히 나타난다
async function endCard({ file, end, tmpDir, signal }) {
  const ff = ve.findFfmpeg(); const info = await ve.probe(file); if (info.error) return null;
  const W = Math.round(info.width / 2) * 2, H = Math.round(info.height / 2) * 2, out = path.join(tmpDir, 'end.mp4'); const fp = (ve.FONT_BOLD || 'C:/Windows/Fonts/malgunbd.ttf').replace(/\\/g, '/').replace(/:/g, '\\:');
  const esc = (t) => String(t || '').replace(/\\/g, '').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/%/g, '\\%');
  const big = Math.round(Math.min(W, H) / (W < H ? 9 : 10)), small = Math.round(big * 0.42);
  const vf = [`drawtext=fontfile='${fp}':text='${esc(end.title)}':fontsize=${big}:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2-${Math.round(big * 0.5)}:alpha='min(1,t/0.4)'`];
  if (end.sub) vf.push(`drawtext=fontfile='${fp}':text='${esc(end.sub)}':fontsize=${small}:fontcolor=0xC9C9D6:x=(w-text_w)/2:y=(h-text_h)/2+${Math.round(big * 0.7)}:alpha='min(1,max(0,(t-0.3)/0.4))'`);
  const ok = await ffrun(ff, ['-y', '-f', 'lavfi', '-i', `color=c=0x0B0B12:s=${W}x${H}:r=30:d=2.2`, '-vf', vf.join(',') + ',format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', out], signal);
  return ok && fs.existsSync(out) ? out : null;
}
// 장면 전환마다 쉭 하는 소리(whoosh)와 쿵 하는 소리를 직접 합성해(내려받은 효과음 없이) 음악 위에 얹는다. 음악은 음량을 맞춰(loudnorm) 섞는다.
async function audioMix({ music, cuts, total, tmpDir, ffmpeg, signal, voices = [], sfxFiles = null }) {
  const ff = ffmpeg || ve.findFfmpeg(); fs.mkdirSync(tmpDir, { recursive: true });
  const sfx = path.join(tmpDir, 'sfx.wav'), vox = path.join(tmpDir, 'vox.wav'), out = path.join(tmpDir, 'mix.m4a');
  // 효과음 재료: 받아 둔 CC0 소리가 여럿 있으면 돌려 가며 쓰고, 없으면 높낮이가 다른 합성 소리 여러 개
  const lists = (x) => (Array.isArray(x) ? x : x ? [x] : []).filter((f) => f && fs.existsSync(f));
  const W = lists(sfxFiles && sfxFiles.whoosh), H = lists(sfxFiles && sfxFiles.hit); const whs = [], hits = [];
  for (const [i, f] of W.entries()) { const o = path.join(tmpDir, 'w' + i + '.wav'); await ffrun(ff, ['-y', '-i', f, '-af', 'aresample=44100,atrim=0:1.4,loudnorm=I=-22:TP=-4:LRA=7', o], signal); if (fs.existsSync(o)) whs.push(o); }
  for (const [i, f] of H.entries()) { const o = path.join(tmpDir, 'h' + i + '.wav'); await ffrun(ff, ['-y', '-i', f, '-af', 'aresample=44100,atrim=0:1.2,loudnorm=I=-22:TP=-4:LRA=7', o], signal); if (fs.existsSync(o)) hits.push(o); }
  if (!whs.length) for (const [i, fc] of [1500, 2300, 3200].entries()) { const o = path.join(tmpDir, 'sw' + i + '.wav'); await ffrun(ff, ['-y', '-f', 'lavfi', '-i', 'anoisesrc=d=0.7:c=' + ['pink', 'white', 'brown'][i] + ':a=0.8:r=44100', '-af', `bandpass=f=${fc}:w=1.6,afade=t=in:d=${0.25 + i * 0.07},afade=t=out:st=0.35:d=0.35,volume=1.4`, o], signal); if (fs.existsSync(o)) whs.push(o); }
  if (!hits.length) for (const [i, fq] of [58, 72, 46].entries()) { const o = path.join(tmpDir, 'sh' + i + '.wav'); await ffrun(ff, ['-y', '-f', 'lavfi', '-i', 'sine=f=' + fq + ':d=0.35', '-af', 'afade=t=out:st=0.02:d=0.33,volume=2.0', o], signal); if (fs.existsSync(o)) hits.push(o); }
  const ev = (cuts || []).filter((t) => t > 0.2 && t < total - 0.2); let sfxOk = false, voxOk = false; const T = total.toFixed(2);
  if (ev.length && whs.length) { // 컷마다 소리 종류·높낮이·크기를 바꾸고, 쿵 소리는 몇 컷에만 넣는다
    const args = ['-y']; const f = []; const outs = []; let k = 0; const PITCH = [1, 0.9, 1.12, 0.82, 1.2], VOL = [0.55, 0.4, 0.5, 0.35, 0.6];
    ev.forEach((t, i) => {
      const wf = whs[(i * 2 + (i % 3)) % whs.length], p = PITCH[i % PITCH.length], v = VOL[(i * 3) % VOL.length], d = Math.max(0, Math.round((t - 0.3 * (1 / p)) * 1000));
      args.push('-i', wf); f.push(`[${k}:a]asetrate=${Math.round(44100 * p)},aresample=44100,volume=${v},adelay=${d}|${d}[e${k}]`); outs.push(`[e${k}]`); k++;
      if (hits.length && i % 3 === 0) { const hf = hits[i % hits.length], dh = Math.max(0, Math.round(t * 1000)); args.push('-i', hf); f.push(`[${k}:a]volume=0.4,adelay=${dh}|${dh}[e${k}]`); outs.push(`[e${k}]`); k++; }
    });
    f.push(`${outs.join('')}amix=inputs=${outs.length}:normalize=0,apad,atrim=0:${T}[s]`);
    sfxOk = await ffrun(ff, [...args, '-filter_complex', f.join(';'), '-map', '[s]', sfx], signal) && fs.existsSync(sfx);
  }
  const vs = (voices || []).filter((v) => v && v.file && fs.existsSync(v.file));
  if (vs.length) { // 내레이션: 구간이 시작하는 시각에 맞춰 한 줄로 이어 붙인다
    const args = ['-y']; vs.forEach((v) => args.push('-i', v.file)); const f = []; const outs = [];
    vs.forEach((v, i) => { const d = Math.max(0, Math.round(v.t * 1000)); f.push(`[${i}:a]aresample=44100,aformat=channel_layouts=mono,highpass=f=90,equalizer=f=3200:t=q:w=1.1:g=2.5,acompressor=threshold=-20dB:ratio=3:attack=5:release=90:makeup=3,aecho=0.85:0.5:28:0.10,loudnorm=I=-16:TP=-1.5:LRA=7,adelay=${d}|${d}[v${i}]`); outs.push(`[v${i}]`); });
    f.push(`${outs.join('')}amix=inputs=${outs.length}:normalize=0,apad,atrim=0:${T},volume=1.4[vx]`);
    voxOk = await ffrun(ff, [...args, '-filter_complex', f.join(';'), '-map', '[vx]', vox], signal) && fs.existsSync(vox);
  }
  if (!music && !voxOk) return null;
  const args = ['-y']; const f = []; const parts = []; let idx = 0;
  if (music) { args.push('-stream_loop', '-1', '-i', music); f.push(`[${idx}:a]loudnorm=I=-16:TP=-1.5:LRA=9,atrim=0:${T},asetpts=PTS-STARTPTS[m]`); idx++; }
  if (sfxOk) { args.push('-i', sfx); f.push(`[${idx}:a]volume=0.8[s]`); parts.push('[s]'); idx++; }
  if (voxOk) { args.push('-i', vox); f.push(music ? `[${idx}:a]asplit=2[vk][vm]` : `[${idx}:a]anull[vm]`); parts.push('[vm]'); idx++; }
  if (music && voxOk) f.push(`[m][vk]sidechaincompress=threshold=0.03:ratio=9:attack=8:release=400:makeup=1[md]`, `[md]volume=0.8[mm]`), parts.unshift('[mm]'); else if (music) parts.unshift('[m]');
  f.push(`${parts.join('')}amix=inputs=${parts.length}:normalize=0,alimiter=limit=0.95[o]`);
  const ok = await ffrun(ff, [...args, '-filter_complex', f.join(';'), '-map', '[o]', '-t', T, '-c:a', 'aac', '-b:a', '192k', out], signal);
  return ok && fs.existsSync(out) ? out : null;
}
module.exports.endCard = endCard; module.exports.audioMix = audioMix;

// 목소리 샘플(Float32)을 16비트 WAV 파일로 저장한다
function writeWav(file, samples, sr) {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2); fs.writeFileSync(file, buf);
}
// 구간마다 내레이션을 만든다(목소리 모델이 있을 때). 길이를 구간 계획에 넣어 문구·컷이 목소리와 맞게 한다.
async function makeVoices({ tts, segs, tmpDir, signal }) {
  fs.mkdirSync(tmpDir, { recursive: true }); const out = [];
  for (const [i, g] of segs.entries()) {
    signal && signal.throwIfAborted(); if (!g.say) { out.push(g); continue; }
    try { const a = await tts.speak(g.say, { sid: 2, speed: 1.08 }); if (!a || a.cancelled || !a.samples) { out.push(g); continue; } const f = path.join(tmpDir, 'v' + i + '.wav'); writeWav(f, a.samples, a.sampleRate); out.push({ ...g, voice: { file: f, dur: a.samples.length / a.sampleRate } }); }
    catch { out.push(g); }
  }
  return out;
}
module.exports.makeVoices = makeVoices; module.exports.writeWav = writeWav; module.exports.fitVoice = fitVoice;

// 계획을 실제 화면과 맞춰 본다: 구간마다 그 시각의 사진을 보여 주고, 문구·내레이션·확대 위치가 사진에 보이는 것과 다르면 고치게 한다.
async function verifyPlan({ model, segs, frames, total, plan }) {
  if (!frames || !frames.length || !segs.length) return segs;
  const sys = '너는 영상 편집 검수자다. 입력의 segments 는 화면 녹화에서 뽑은 구간들이다(from~to 초). 첨부된 사진은 같은 녹화의 시각별 실제 화면이다. 구간마다 그 시간대 사진에 실제로 보이는 것과 text(문구)·say(내레이션)·focus(보여 줄 위치 x,y 0~1)를 비교해, 사진에 없는 기능을 말하거나 위치가 어긋난 것만 고쳐라. 맞는 것은 그대로 둔다. 같은 개수·같은 순서로 {"segments":[{"text":"","say":"","focus":[x,y]}],"hook":"","endTitle":""} 만 JSON 으로 답한다. 제품·앱·사람 이름은 사진 속 글자를 한 글자씩 다시 읽어 정확히 옮기고, 또렷이 읽히지 않으면 이름을 빼고 일반적인 말로 바꿔라(hook, endTitle 도 마찬가지). 화면 제목과 다른 기능 이름을 붙이지 마라.';
  try {
    const j = await model(sys, { segments: segs.map((g, i) => ({ i, from: Math.round(g.from * 10) / 10, to: Math.round(g.to * 10) / 10, text: g.text, say: g.say, focus: g.focus })), hook: plan && plan.hook || '', endTitle: plan && plan.end && plan.end.title || '' }, { max_tokens: 1200, temperature: 0.2, images: frames });
    if (plan && j) { const t1 = String(j.hook || '').trim().slice(0, 24), t2 = String(j.endTitle || '').trim().slice(0, 20); if (plan.hook && t1) plan.hook = t1; if (plan.end && plan.end.title && t2) plan.end.title = t2; }
    const fx = j && Array.isArray(j.segments) ? j.segments : []; if (fx.length !== segs.length) return segs;
    return segs.map((g, i) => { const f = fx[i] || {}; const fo = Array.isArray(f.focus) ? f.focus : g.focus; return { ...g, text: String(f.text != null ? f.text : g.text).replace(/\s+/g, ' ').trim().slice(0, 16), say: String(f.say != null ? f.say : g.say).replace(/\s+/g, ' ').trim().slice(0, 40), focus: [num(fo[0], 0, 1, g.focus[0]), num(fo[1], 0, 1, g.focus[1])] }; });
  } catch { return segs; }
}
module.exports.verifyPlan = verifyPlan;
