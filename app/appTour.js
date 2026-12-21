'use strict';
// 12-15 폴리크롬 소개·시연 영상. 장면과 동작은 모델이 요청을 읽고 정한다(tourDirector.js).
//  - 별도 창(copy): 보이지 않는 창에 앱 복사본을 띄워 예시 데이터로 찍는다. 내 화면·대화가 영상에 나오지 않는다.
//  - 내 화면(real): 지금 쓰는 앱 창을 실제로 조작하며 화면 녹화(오른쪽에 조종 창)로 찍는다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { setTimeout: wait } = require('timers/promises');
const video = require('./videoedit');
const dir = require('./tourDirector');

const FEATURES = '폴리크롬(Celnua)은 내 PC 에서 도는 로컬 AI 비서 앱. 하나의 대화에서 여러 헤드(모델 파트너)를 골라 쓰고, + 메뉴로 파일·사진을 붙이거나 화면 캡처·녹화를 하고, 오른쪽 작업 패널에서 변경 사항·파일·자료를 보고, 대화 검색(Ctrl+K), 시크릿 대화(기록 안 남김), 스페이스(만든 그림·음악·영상 모아 보기), 이미지·음악·영상·문서 만들기와 영상 편집, 권한 모드(승인 요청/나 대신 승인/모두 승인), 생각 깊이 조절을 한다.';
const XF = 0.6, FPS = 24;
const CSS_WAIT = async (wc, signal) => { for (let i = 0; i < 40; i++) { signal.throwIfAborted(); try { if (await wc.executeJavaScript("!!document.querySelector('#desk-more') && !!document.querySelector('#top-title').textContent")) return true; } catch { /* 불러오는 중 */ } await wait(200, undefined, { signal }); } return false; };

async function plan3({ wc, model, question, seconds, status, signal, log, between, real, os }) {
  const { items } = await dir.call(wc, 'scan');
  status('장면을 구상하는 중');
  const scenes = await dir.outline({ model, question, seconds, features: FEATURES, items });
  for (const [i, s] of scenes.entries()) {
    signal.throwIfAborted();
    status((i + 1) + ' / ' + scenes.length + ' · ' + s.title + ' 연습 중');
    await between();
    s.steps = i === 0 ? [] : await dir.explore({ wc, model, scene: s, signal, log, real, os });
    log('tour scene ' + s.title + ' · ' + s.steps.map(dir.describe).join(' / '));
  }
  return scenes;
}

async function makeCopy({ question, plan, signal, outDir, status, log, model }) {
  const { BrowserWindow } = require('electron');
  const ff = video.findFfmpeg(); if (!ff) throw Error('FFmpeg를 찾지 못했어요.');
  const seconds = Math.min(120, Math.max(15, Number(plan.seconds) || 30));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poly-tour-')), clips = [];
  const heads = Object.values(require('./heads').HEADS).filter((h) => !h.hidden).map(({ id, short, role, name }) => ({ id, short, role, name, desc: role, available: true }));
  const w = new BrowserWindow({ show: false, width: 1440, height: 810, useContentSize: true, frame: false,
    webPreferences: { additionalArguments: ['--tour-heads=' + encodeURIComponent(JSON.stringify(heads))], partition: 'tour-' + Date.now(), preload: path.join(__dirname, 'tour-preload.js'), sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  let proc, done, err = '', finalFile = null, success = false;
  const startEnc = (clip) => {
    err = '';
    // 찍힌 순간(시각)대로 24fps 로 맞춘다: 장면 안의 실제 속도가 그대로 영상 속도가 된다
    proc = spawn(ff, ['-hide_banner', '-loglevel', 'error', '-use_wallclock_as_timestamps', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', 'pipe:0', '-vf', 'fps=' + FPS + ',scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-n', clip], { windowsHide: true, signal });
    proc.stderr.on('data', (d) => err = (err + d).slice(-500)); proc.stdin.on('error', () => {});
    const p = proc; done = new Promise((res) => { p.once('error', () => res(false)); p.once('close', (c) => res(c === 0)); });
  };
  try {
    const wc = w.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.session.setPermissionRequestHandler((_a, _b, cb) => cb(false));
    wc.on('console-message', (e) => { if (e.level === 'error') log('tour: ' + String(e.message).slice(0, 180)); });
    const open = async () => { await w.loadFile(path.join(__dirname, 'renderer', 'index.html')); if (!await CSS_WAIT(wc, signal)) throw Error('앱 화면을 준비하지 못했어요'); await dir.install(wc); await wait(400, undefined, { signal }); };
    await open();
    const scenes = await plan3({ wc, model, question, seconds, status, signal, log, between: open });
    const base = dir.baseSeconds(scenes), scale = Math.max(0.5, Math.min(2.2, (seconds + XF * (scenes.length - 1)) / base));
    for (const [i, s] of scenes.entries()) {
      signal.throwIfAborted();
      status((i + 1) + ' / ' + scenes.length + ' · ' + s.title + ' 촬영 중');
      await open();
      const clip = path.join(tmp, 's' + i + '.mp4'); clips.push(clip); startEnc(clip);
      let stop = false, fail = null;
      const cap = (async () => {
        while (!stop) {
          let img; try { img = await wc.capturePage({ x: 0, y: 0, width: 1440, height: 810 }, { stayHidden: true, stayAwake: true }); } catch { img = null; }
          if (!img || img.isEmpty()) { wc.invalidate(); await wait(60); continue; }
          try { await new Promise((res, rej) => proc.stdin.write(img.toJPEG(94), (e) => e ? rej(e) : res())); } catch (e) { fail = e; return; }
        }
      })();
      try { await dir.playScene(wc, s, scale, signal); } finally { stop = true; await cap; }
      if (fail) { await Promise.race([done, wait(1500)]); log('tour encoder stopped: ' + (fail.code || fail.message) + ' ' + err.replace(/\s+/g, ' ').slice(-200)); throw Error('영상 인코더가 중간에 멈췄어요. ' + (err.replace(/\s+/g, ' ').trim().slice(-150) || '원인을 확인하지 못했어요.')); }
      proc.stdin.end(); if (!await done) throw Error('장면 인코딩 실패 ' + err);
    }
    status('장면을 서서히 이어 붙이는 중');
    const joined = await video.concat(clips, { signal, log, transition: XF, max: 12 });
    if (joined.error) throw Error('장면 잇기 실패 ' + joined.error);
    const fin = await video.run(joined.file, [{ op: 'fade', in: 0.5, out: 0.8 }], { outDir: outDir('영상'), prefix: 'Polychrome', signal, log });
    try { fs.unlinkSync(joined.file); } catch { /* 임시 */ }
    if (fin.error) throw Error('마무리 실패 ' + fin.error);
    finalFile = fin.file;
    const info = await video.probe(finalFile);
    if (!info.duration || info.width !== 1920 || info.height !== 1080) throw Error('영상 검증 실패');
    success = true;
    return { text: '폴리크롬 소개 영상을 만들었어요. 별도 창에서 예시 데이터로 촬영한 ' + scenes.length + '개 장면 · ' + info.duration.toFixed(1) + '초 · 1080p · 자막 포함 · 무음\n장면: ' + scenes.map((s) => s.title).join(' → '), video: { file: finalFile, kind: 'video', duration: info.duration, raw: finalFile, scenes: (() => { let a = 0; return (joined.durations || []).map((d, i) => { const t0 = a - (i ? XF : 0); a = t0 + d; return { title: scenes[i] ? scenes[i].title : '장면 ' + (i + 1), t0: Math.max(0, t0), t1: Math.min(info.duration, t0 + d) }; }); })() } };
  } finally {
    if (!w.isDestroyed()) w.destroy();
    if (!success) { try { proc && proc.kill(); await done; } catch { /* 끝남 */ } if (finalFile) { try { fs.unlinkSync(finalFile); } catch { /* 없음 */ } } }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 임시 */ }
  }
}

// 내 화면 그대로: 지금 쓰는 앱 창을 실제로 조작하면서 화면 녹화(조종 창이 오른쪽에 뜬다)로 찍는다.
async function makeReal({ question, plan, signal, status, log, model, rec, appWin }) {
  const win = appWin && appWin();
  if (!win || win.isDestroyed()) throw Error('앱 창을 찾지 못했어요.');
  if (rec.active()) throw Error('이미 화면 녹화 중이에요. 끝낸 뒤 다시 말씀해 주세요.');
  const seconds = Math.min(120, Math.max(15, Number(plan.seconds) || 30));
  if (win.isMinimized()) win.restore(); win.show(); win.focus();
  const wc = win.webContents; wc.focus();
  let started = false, os = null;
  try {
    await dir.install(wc);
    // 진짜 마우스 커서·키보드로 조작한다(Windows). 시작하지 못하면 앱 창 안 입력으로 대신한다.
    try {
      const { screen } = require('electron'), wa = screen.getPrimaryDisplay().workArea;
      const toScreen = (x, y) => { const cb = win.getContentBounds(), z = wc.getZoomFactor(); return screen.dipToScreenPoint({ x: Math.round(cb.x + x * z), y: Math.round(cb.y + y * z) }); };
      // 화면 녹화 조종 창이 뜨는 자리(오른쪽 위)는 누를 수 없으니 거기 있는 단추는 앱 안 입력으로 누른다
      const blocked = (sx, sy) => { const f = screen.getPrimaryDisplay().scaleFactor; const d = screen.screenToDipPoint({ x: sx, y: sy }); return d.x >= wa.x + wa.width - 400 && d.x <= wa.x + wa.width && d.y >= wa.y && d.y <= wa.y + 100; };
      os = await require('./osInput').open({ toScreen, blocked, isReady: () => win.isFocused() && !win.isMinimized(), signal });
    } catch (e) { log('tour os input unavailable: ' + e.message); os = null; }
    const scenes = await plan3({ wc, model, question, seconds, status, signal, log, real: true, os, between: async () => { await dir.call(wc, 'reset'); await wait(700, undefined, { signal }); } });
    const base = dir.baseSeconds(scenes), scale = Math.max(0.5, Math.min(2.2, seconds / base));
    status('화면 녹화를 시작하는 중');
    await dir.call(wc, 'reset'); await wait(600, undefined, { signal });
    const r = await rec.start({ target: 'app', audio: false, quiet: true });
    if (!r.ok) throw Error(r.error || '화면 녹화를 시작하지 못했어요');
    started = true; win.focus(); wc.focus(); const tRec = Date.now(); const marks = [];
    await wait(1500, undefined, { signal });
    for (const [i, s] of scenes.entries()) {
      signal.throwIfAborted();
      status((i + 1) + ' / ' + scenes.length + ' · ' + s.title + ' 녹화 중');
      await dir.call(wc, 'reset'); await wait(700, undefined, { signal });
      const m0 = (Date.now() - tRec) / 1000; await dir.playScene(wc, s, scale, signal, os); marks.push({ title: s.title, t0: m0, t1: (Date.now() - tRec) / 1000 });
    }
    await wait(600, undefined, { signal });
    status('녹화를 저장하는 중');
    const fin = await rec.stopAndWait(); started = false;
    if (!fin || fin.error || !fin.file) throw Error((fin && fin.error) || '녹화를 저장하지 못했어요');
    return { text: '내 화면을 실제로 조작하며 녹화했어요. ' + scenes.length + '개 장면 · ' + (fin.sec || '?') + '초\n장면: ' + scenes.map((s) => s.title).join(' → '), video: { file: fin.file, kind: 'video', duration: fin.sec, raw: fin.file, scenes: marks } };
  } finally {
    if (started) { try { rec.stop(); } catch { /* 이미 끝남 */ } }
    try { os && os.close(); } catch { /* 이미 끝 */ }
    try { await dir.call(wc, 'restore'); await dir.call(wc, 'cleanup'); } catch { /* 창이 닫힘 */ }
  }
}

async function makeTour(ctx) { return ctx.mode === 'real' ? makeReal(ctx) : makeCopy(ctx); }
module.exports = { makeTour };
